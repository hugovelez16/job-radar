import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  captureSqlState,
  insertarEmpresa,
  insertarOferta,
  openTestDb,
  truncateTables,
  type Db,
  type TestDb,
} from "../../tests/helpers";
import { ofertas } from "../schema";
import {
  borrarMensajesAntiguos,
  contarLlamadasAsistenteDesde,
  crearPropuesta,
  listarAccionesAsistente,
  MINUTOS_CADUCIDAD_PROPUESTA,
  registrarMensaje,
  transicionarPropuesta,
} from "./asistente";
import { inicioDiaUtc } from "./envios";

const AHORA = new Date("2026-12-20T12:00:00.000Z");
const MINUTO_MS = 60_000;

async function crearOfertaDePrueba(db: Db): Promise<number> {
  const empresaId = await insertarEmpresa(db, { nombre: "Empresa de prueba asistente" });
  return insertarOferta(db, { empresaId, idExterno: randomUUID() });
}

async function crearPropuestaDePrueba(
  db: Db,
  datos: Partial<Parameters<typeof crearPropuesta>[1]> & { sesionId: string } = {
    sesionId: randomUUID(),
  },
) {
  const ofertaId = datos.ofertaId ?? (await crearOfertaDePrueba(db));
  return crearPropuesta(db, {
    tipo: "cambiar_estado",
    ofertaTitulo: "Ingeniero backend",
    parametros: { estado: "aplicada" },
    estadoActual: "nueva",
    motivoModelo: "Encaja con el perfil de busqueda",
    ahora: AHORA,
    ...datos,
    ofertaId,
  });
}

async function mensajesIds(db: Db): Promise<number[]> {
  const { rows } = await db.execute(sql`SELECT id FROM asistente_mensajes ORDER BY id`);
  return rows.map((fila) => Number((fila as { id: number }).id));
}

describe.skipIf(!process.env.TEST_DATABASE_URL)("consultas del registro del asistente", () => {
  let base: TestDb;
  let db: Db;

  beforeAll(async () => {
    base = await openTestDb();
    db = base.db;
  }, 60_000);

  beforeEach(async () => {
    await truncateTables(db);
  });

  afterAll(async () => {
    await base.close();
  });

  it("registrarMensaje devuelve la fila insertada y acepta un texto de 4000 caracteres", async () => {
    const sesionId = randomUUID();
    const fila = await registrarMensaje(db, {
      sesionId,
      rol: "usuario",
      texto: "a".repeat(4000),
      resultado: "ok",
    });

    expect(fila.id).toEqual(expect.any(Number));
    expect(fila.sesionId).toBe(sesionId);
    expect(fila.rol).toBe("usuario");
    expect(fila.resultado).toBe("ok");
  });

  it("rechaza con check_violation (23514) un texto de 4001 caracteres", async () => {
    const sqlState = await captureSqlState(
      registrarMensaje(db, {
        sesionId: randomUUID(),
        rol: "asistente",
        texto: "a".repeat(4001),
        resultado: "ok",
      }),
    );

    expect(sqlState).toBe("23514");
    expect(await mensajesIds(db)).toEqual([]);
  });

  it("con dos confirmaciones simultaneas exactamente una transiciona la propuesta", async () => {
    for (let repeticion = 0; repeticion < 5; repeticion++) {
      const sesionId = randomUUID();
      const propuesta = await crearPropuestaDePrueba(db, { sesionId });

      const resultados = await Promise.all([
        transicionarPropuesta(db, { id: propuesta.id, sesionId, a: "confirmada", ahora: AHORA }),
        transicionarPropuesta(db, { id: propuesta.id, sesionId, a: "confirmada", ahora: AHORA }),
      ]);

      const filasDevueltas = resultados.filter((r) => r !== null);
      const nulas = resultados.filter((r) => r === null);
      expect(filasDevueltas).toHaveLength(1);
      expect(nulas).toHaveLength(1);
      expect(filasDevueltas[0]?.estado).toBe("confirmada");

      const [despues] = await listarAccionesAsistente(db, { limite: 1 });
      expect(despues?.id).toBe(propuesta.id);
      expect(despues?.estado).toBe("confirmada");
      expect(despues?.resueltaEn?.getTime()).toBe(AHORA.getTime());
    }
  });

  it("crea la propuesta con caducaEn a 15 minutos y no transiciona una propuesta caducada", async () => {
    expect(MINUTOS_CADUCIDAD_PROPUESTA).toBe(15);

    const sesionId = randomUUID();
    const propuesta = await crearPropuestaDePrueba(db, { sesionId });
    expect(propuesta.estado).toBe("propuesta");
    expect(propuesta.caducaEn.getTime()).toBe(AHORA.getTime() + 15 * MINUTO_MS);

    const caducada = new Date(propuesta.caducaEn.getTime() + 1);
    const resultado = await transicionarPropuesta(db, {
      id: propuesta.id,
      sesionId,
      a: "confirmada",
      ahora: caducada,
    });

    expect(resultado).toBeNull();
    const [fila] = await listarAccionesAsistente(db, { limite: 1 });
    expect(fila?.estado).toBe("propuesta");
  });

  it("cuenta las llamadas del asistente por dia UTC desde inicioDiaUtc, sin contar usuario y contando errores", async () => {
    const ahora = new Date("2026-12-20T15:00:00.000Z");
    const sesionId = randomUUID();

    // Dia anterior a las 23:59:59.999 UTC: no cuenta.
    await registrarMensaje(db, {
      sesionId,
      rol: "asistente",
      texto: "Respuesta del dia anterior",
      resultado: "ok",
      creadoEn: new Date("2026-12-19T23:59:59.999Z"),
    });
    // 00:00:00.000 UTC del dia actual: cuenta.
    await registrarMensaje(db, {
      sesionId,
      rol: "asistente",
      texto: "Primera respuesta del dia",
      resultado: "ok",
      creadoEn: new Date("2026-12-20T00:00:00.000Z"),
    });
    // Llamada que termino en error: cuenta.
    await registrarMensaje(db, {
      sesionId,
      rol: "asistente",
      texto: "Llamada con error",
      resultado: "error",
      creadoEn: new Date("2026-12-20T14:00:00.000Z"),
    });
    // Mensaje del usuario: no cuenta.
    await registrarMensaje(db, {
      sesionId,
      rol: "usuario",
      texto: "Pregunta del usuario",
      resultado: "ok",
      creadoEn: new Date("2026-12-20T10:00:00.000Z"),
    });

    expect(await contarLlamadasAsistenteDesde(db, inicioDiaUtc(ahora))).toBe(2);
  });

  it("solo transiciona la propuesta con la sesion que la creo", async () => {
    const sesionPropietaria = randomUUID();
    const propuesta = await crearPropuestaDePrueba(db, { sesionId: sesionPropietaria });

    const conOtraSesion = await transicionarPropuesta(db, {
      id: propuesta.id,
      sesionId: randomUUID(),
      a: "confirmada",
      ahora: AHORA,
    });
    expect(conOtraSesion).toBeNull();

    const [tras] = await listarAccionesAsistente(db, { limite: 1 });
    expect(tras?.estado).toBe("propuesta");

    const conSesionPropia = await transicionarPropuesta(db, {
      id: propuesta.id,
      sesionId: sesionPropietaria,
      a: "confirmada",
      ahora: AHORA,
    });
    expect(conSesionPropia?.estado).toBe("confirmada");
  });

  it("no confirma una propuesta ya cancelada", async () => {
    const sesionId = randomUUID();
    const propuesta = await crearPropuestaDePrueba(db, { sesionId });

    const cancelada = await transicionarPropuesta(db, {
      id: propuesta.id,
      sesionId,
      a: "cancelada",
      ahora: AHORA,
    });
    expect(cancelada?.estado).toBe("cancelada");
    expect(cancelada?.resueltaEn?.getTime()).toBe(AHORA.getTime());

    const confirmada = await transicionarPropuesta(db, {
      id: propuesta.id,
      sesionId,
      a: "confirmada",
      ahora: AHORA,
    });
    expect(confirmada).toBeNull();
  });

  it("borrarMensajesAntiguos borra solo los mensajes anteriores y conserva las acciones con mensajeId null", async () => {
    const sesionId = randomUUID();
    const antiguo1 = await registrarMensaje(db, {
      sesionId,
      rol: "usuario",
      texto: "Mensaje antiguo 1",
      resultado: "ok",
      creadoEn: new Date("2026-12-01T10:00:00.000Z"),
    });
    await registrarMensaje(db, {
      sesionId,
      rol: "asistente",
      texto: "Mensaje antiguo 2",
      resultado: "ok",
      creadoEn: new Date("2026-12-14T23:59:59.999Z"),
    });
    const reciente = await registrarMensaje(db, {
      sesionId,
      rol: "asistente",
      texto: "Mensaje reciente",
      resultado: "ok",
      creadoEn: new Date("2026-12-15T00:00:00.000Z"),
    });

    const propuesta = await crearPropuestaDePrueba(db, {
      sesionId,
      mensajeId: antiguo1.id,
      ahora: AHORA,
    });

    const borrados = await borrarMensajesAntiguos(db, new Date("2026-12-15T00:00:00.000Z"));

    expect(borrados).toBe(2);
    expect(await mensajesIds(db)).toEqual([reciente.id]);

    const acciones = await listarAccionesAsistente(db);
    expect(acciones).toHaveLength(1);
    expect(acciones[0]?.id).toBe(propuesta.id);
    expect(acciones[0]?.mensajeId).toBeNull();
    expect(acciones[0]?.estado).toBe("propuesta");
  });

  it("al borrar la oferta la accion conserva ofertaTitulo y pasa ofertaId a null", async () => {
    const propuesta = await crearPropuestaDePrueba(db, {
      sesionId: randomUUID(),
      ofertaTitulo: "Ingeniero de datos",
    });
    expect(propuesta.ofertaId).not.toBeNull();

    await db.delete(ofertas).where(eq(ofertas.id, propuesta.ofertaId as number));

    const [fila] = await listarAccionesAsistente(db, { limite: 1 });
    expect(fila?.id).toBe(propuesta.id);
    expect(fila?.ofertaId).toBeNull();
    expect(fila?.ofertaTitulo).toBe("Ingeniero de datos");
  });

  it("listarAccionesAsistente ordena por creadaEn desc, id desc y pagina con limite y desplazamiento", async () => {
    const sesionId = randomUUID();
    const creadas: number[] = [];
    for (let i = 0; i < 5; i++) {
      const propuesta = await crearPropuestaDePrueba(db, { sesionId, ahora: AHORA });
      creadas.push(propuesta.id);
    }
    const esperadoDesc = [...creadas].reverse();

    const todas = await listarAccionesAsistente(db);
    expect(todas.map((a) => a.id)).toEqual(esperadoDesc);

    const pagina = await listarAccionesAsistente(db, { limite: 2, desplazamiento: 2 });
    expect(pagina.map((a) => a.id)).toEqual(esperadoDesc.slice(2, 4));

    const primeraPagina = await listarAccionesAsistente(db, { limite: 2 });
    expect(primeraPagina.map((a) => a.id)).toEqual(esperadoDesc.slice(0, 2));
  });
});
