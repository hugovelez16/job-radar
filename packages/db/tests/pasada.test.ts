import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  cerrarEjecucionesHuerfanas,
  contarEjecucionesDesde,
  crearRepositorioPasada,
  crearRepositorioPuntuarPendientes,
  ERROR_EJECUCION_INTERRUMPIDA,
  MARCA_PUNTUAR_PENDIENTES,
} from "../src/queries/pasada";
import {
  ejecuciones,
  estadosOferta,
  ofertas,
  puntuaciones,
  type DesglosePuntuacion,
} from "../src/schema";
import {
  insertarEmpresa,
  insertarOferta,
  openTestDb,
  truncateTables,
  type Db,
  type TestDb,
} from "./helpers";

// Instantes distintos y explicitos para no depender del reloj ni dormir.
const PRIMERA_PASADA = new Date("2026-01-10T09:00:00Z");
const SEGUNDA_PASADA = new Date("2026-02-15T09:00:00Z");
const TERCERA_PASADA = new Date("2026-03-15T09:00:00Z");

const METADATOS = { modelo: "modelo-prueba", version: 1 };

const MOTIVO_PREVIO = "ubicacion: presencial fuera de Europa";
const MOTIVO_POST = "titulo: el perfil descarta este puesto";

describe.skipIf(!process.env.TEST_DATABASE_URL)("repositorio de pasada", () => {
  let base: TestDb;
  let db: Db;
  let repo: ReturnType<typeof crearRepositorioPasada>;
  let empresaId: number;

  beforeAll(async () => {
    base = await openTestDb();
    db = base.db;
  }, 60_000);

  beforeEach(async () => {
    await truncateTables(db);
    repo = crearRepositorioPasada(db);
    empresaId = await insertarEmpresa(db, {
      nombre: "Acme",
      estado: "aprobada",
      ats: "greenhouse",
      atsSlug: "acme",
    });
  });

  afterAll(async () => {
    await base.close();
  });

  function oferta(idExterno = "4455") {
    return {
      ats: "greenhouse",
      atsSlug: "acme",
      idExterno,
      titulo: "Ingeniero backend",
      texto: "Node.js y PostgreSQL",
      ubicacion: "Madrid",
      sueldo: null,
      url: `https://example.com/ofertas/${idExterno}`,
    };
  }

  async function leerOferta(idExterno: string) {
    const [fila] = await db
      .select()
      .from(ofertas)
      .where(and(eq(ofertas.ats, "greenhouse"), eq(ofertas.atsSlug, "acme"), eq(ofertas.idExterno, idExterno)));
    if (!fila) {
      throw new Error(`[ERROR] no existe la oferta ${idExterno}`);
    }
    return fila;
  }

  async function leerEstados(ofertaId: number) {
    return db.select().from(estadosOferta).where(eq(estadosOferta.ofertaId, ofertaId));
  }

  describe("listarEmpresasAprobadas", () => {
    it("devuelve solo las empresas en estado aprobada, ordenadas por id", async () => {
      const segunda = await insertarEmpresa(db, { nombre: "Beta", estado: "aprobada", ats: "lever", atsSlug: "beta" });
      await insertarEmpresa(db, { nombre: "Gamma", estado: "candidata", ats: "ashby", atsSlug: "gamma" });
      await insertarEmpresa(db, { nombre: "Delta", estado: "descartada", ats: "workable", atsSlug: "delta" });

      const aprobadas = await repo.listarEmpresasAprobadas();

      expect(aprobadas.map((e) => e.id)).toEqual([empresaId, segunda]);
      expect(aprobadas[0]).toMatchObject({ nombre: "Acme", ats: "greenhouse", atsSlug: "acme" });
      expect(aprobadas[0]?.creadaEn).toBeInstanceOf(Date);
    });

    it("devuelve lista vacia si no hay empresas aprobadas", async () => {
      await truncateTables(db);

      await expect(repo.listarEmpresasAprobadas()).resolves.toEqual([]);
    });
  });

  describe("guardarOferta", () => {
    it("oferta nueva: devuelve creada=true y registra estado 'nueva'", async () => {
      const resultado = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);

      expect(resultado).toEqual({ id: expect.any(Number), creada: true });
      expect(resultado.id).toBeGreaterThan(0);
      const fila = await leerOferta("4455");
      expect(resultado.id).toBe(fila.id);
      const estados = await leerEstados(fila.id);
      expect(estados).toHaveLength(1);
      expect(estados[0]?.estado).toBe("nueva");
    });

    it("oferta repetida: devuelve creada=false y no duplica estados_oferta", async () => {
      const primera = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);
      expect(primera.id).toBeGreaterThan(0);

      const resultado = await repo.guardarOferta(empresaId, oferta(), SEGUNDA_PASADA);

      expect(resultado).toEqual({ id: primera.id, creada: false });
      const fila = await leerOferta("4455");
      await expect(leerEstados(fila.id)).resolves.toHaveLength(1);
    });

    it("oferta repetida sin estado (fallo previo): repone el estado 'nueva'", async () => {
      await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);
      const fila = await leerOferta("4455");
      await db.delete(estadosOferta).where(eq(estadosOferta.ofertaId, fila.id));

      const resultado = await repo.guardarOferta(empresaId, oferta(), SEGUNDA_PASADA);

      expect(resultado).toEqual({ id: fila.id, creada: false });
      const estados = await leerEstados(fila.id);
      expect(estados).toHaveLength(1);
      expect(estados[0]?.estado).toBe("nueva");
    });

    it("oferta repetida: conserva un estado modificado a mano y avanza ultimaVez", async () => {
      await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);
      const antes = await leerOferta("4455");
      await db
        .update(estadosOferta)
        .set({ estado: "interesa" })
        .where(eq(estadosOferta.ofertaId, antes.id));

      await repo.guardarOferta(empresaId, oferta(), SEGUNDA_PASADA);

      const despues = await leerOferta("4455");
      const estados = await leerEstados(antes.id);
      expect(estados[0]?.estado).toBe("interesa");
      expect(despues.ultimaVez.getTime()).toBe(SEGUNDA_PASADA.getTime());
      expect(despues.primeraVez.getTime()).toBe(antes.primeraVez.getTime());
    });

    it("oferta que reaparece tras marcarDesaparecidas vuelve a desaparecida=false", async () => {
      await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);
      await repo.marcarDesaparecidas(empresaId, SEGUNDA_PASADA);
      const desaparecida = await leerOferta("4455");
      expect(desaparecida.desaparecida).toBe(true);

      await repo.guardarOferta(empresaId, oferta(), TERCERA_PASADA);

      const fila = await leerOferta("4455");
      expect(fila.desaparecida).toBe(false);
      expect(fila.ultimaVez.getTime()).toBe(TERCERA_PASADA.getTime());
    });

    it("oferta nueva: deja estado_extraccion 'pendiente'", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);

      const fila = await leerOferta("4455");
      expect(fila.id).toBe(id);
      expect(fila.estadoExtraccion).toBe("pendiente");
    });

    it("oferta repetida: no cambia un estado_extraccion ya existente", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);
      await repo.guardarExtraccion(id, { zonaUbicacion: "espana" }, METADATOS);

      await repo.guardarOferta(empresaId, oferta(), SEGUNDA_PASADA);

      expect((await leerOferta("4455")).estadoExtraccion).toBe("extraida");
    });
  });

  describe("guardarExtraccion", () => {
    it("deja estado_extraccion 'extraida' con los datos y sin tocar titulo ni sueldo", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);

      await repo.guardarExtraccion(
        id,
        { zonaUbicacion: "espana", modalidad: "remoto", requisitosObligatorios: ["Node.js"] },
        METADATOS,
      );

      const fila = await leerOferta("4455");
      expect(fila).toMatchObject({
        estadoExtraccion: "extraida",
        modeloExtraccion: "modelo-prueba",
        versionExtraccion: 1,
        zonaUbicacion: "espana",
        modalidad: "remoto",
        requisitosObligatorios: ["Node.js"],
        titulo: "Ingeniero backend",
        sueldo: null,
      });
      expect(fila.extraidaEn).toBeInstanceOf(Date);
    });

    it("no modifica estados_oferta", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);

      await repo.guardarExtraccion(id, { zonaUbicacion: "espana" }, METADATOS);

      const estados = await leerEstados(id);
      expect(estados.map((fila) => fila.estado)).toEqual(["nueva"]);
    });
  });

  describe("descartarPrevio", () => {
    it("pone estado_extraccion 'descartada_previo' y estados_oferta 'descartada' si la oferta estaba 'nueva'", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);

      await repo.descartarPrevio(id, MOTIVO_PREVIO);

      expect((await leerOferta("4455")).estadoExtraccion).toBe("descartada_previo");
      const estados = await leerEstados(id);
      expect(estados.map((fila) => fila.estado)).toEqual(["descartada"]);
    });

    it("sin fila en estados_oferta crea una con estado 'descartada'", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);
      await db.delete(estadosOferta).where(eq(estadosOferta.ofertaId, id));

      await repo.descartarPrevio(id, MOTIVO_PREVIO);

      const estados = await leerEstados(id);
      expect(estados.map((fila) => fila.estado)).toEqual(["descartada"]);
    });

    it("respeta un estado distinto de 'nueva', como 'interesa'", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);
      await db.update(estadosOferta).set({ estado: "interesa" }).where(eq(estadosOferta.ofertaId, id));

      await repo.descartarPrevio(id, MOTIVO_PREVIO);

      expect((await leerOferta("4455")).estadoExtraccion).toBe("descartada_previo");
      const estados = await leerEstados(id);
      expect(estados.map((fila) => fila.estado)).toEqual(["interesa"]);
    });

    it("guarda motivo_descarte si la oferta estaba 'nueva'", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);

      await repo.descartarPrevio(id, MOTIVO_PREVIO);

      expect((await leerOferta("4455")).motivoDescarte).toBe(MOTIVO_PREVIO);
    });

    it("guarda motivo_descarte si no hay fila en estados_oferta", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);
      await db.delete(estadosOferta).where(eq(estadosOferta.ofertaId, id));

      await repo.descartarPrevio(id, MOTIVO_PREVIO);

      expect((await leerOferta("4455")).motivoDescarte).toBe(MOTIVO_PREVIO);
    });

    it("no guarda motivo_descarte si el propietario ya marco la oferta como 'interesa'", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);
      await db.update(estadosOferta).set({ estado: "interesa" }).where(eq(estadosOferta.ofertaId, id));

      await repo.descartarPrevio(id, MOTIVO_PREVIO);

      expect((await leerOferta("4455")).motivoDescarte).toBeNull();
    });

    it("es idempotente: repetir con otro motivo no pisa el primero", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);

      await repo.descartarPrevio(id, MOTIVO_PREVIO);
      await repo.descartarPrevio(id, "otro motivo distinto");

      expect((await leerOferta("4455")).motivoDescarte).toBe(MOTIVO_PREVIO);
      const estados = await leerEstados(id);
      expect(estados.map((fila) => fila.estado)).toEqual(["descartada"]);
    });
  });

  describe("descartarPostExtraccion", () => {
    it("pasa estados_oferta a 'descartada' sin tocar estado_extraccion", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);
      await repo.guardarExtraccion(id, { zonaUbicacion: "espana" }, METADATOS);

      await repo.descartarPostExtraccion(id, MOTIVO_POST);

      expect((await leerOferta("4455")).estadoExtraccion).toBe("extraida");
      const estados = await leerEstados(id);
      expect(estados.map((fila) => fila.estado)).toEqual(["descartada"]);
    });

    it("respeta un estado distinto de 'nueva', como 'interesa'", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);
      await repo.guardarExtraccion(id, { zonaUbicacion: "espana" }, METADATOS);
      await db.update(estadosOferta).set({ estado: "interesa" }).where(eq(estadosOferta.ofertaId, id));

      await repo.descartarPostExtraccion(id, MOTIVO_POST);

      const estados = await leerEstados(id);
      expect(estados.map((fila) => fila.estado)).toEqual(["interesa"]);
    });

    it("guarda motivo_descarte si la oferta estaba 'nueva'", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);
      await repo.guardarExtraccion(id, { zonaUbicacion: "espana" }, METADATOS);

      await repo.descartarPostExtraccion(id, MOTIVO_POST);

      expect((await leerOferta("4455")).motivoDescarte).toBe(MOTIVO_POST);
    });

    it("no guarda motivo_descarte si el propietario ya marco la oferta como 'interesa'", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);
      await repo.guardarExtraccion(id, { zonaUbicacion: "espana" }, METADATOS);
      await db.update(estadosOferta).set({ estado: "interesa" }).where(eq(estadosOferta.ofertaId, id));

      await repo.descartarPostExtraccion(id, MOTIVO_POST);

      expect((await leerOferta("4455")).motivoDescarte).toBeNull();
    });

    it("es idempotente: repetir con otro motivo no pisa el primero", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);
      await repo.guardarExtraccion(id, { zonaUbicacion: "espana" }, METADATOS);

      await repo.descartarPostExtraccion(id, MOTIVO_POST);
      await repo.descartarPostExtraccion(id, "otro motivo distinto");

      expect((await leerOferta("4455")).motivoDescarte).toBe(MOTIVO_POST);
    });
  });

  describe("registrarFalloExtraccion",() => {
    it("el primer fallo devuelve intentos 1 y estado 'pendiente'", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);

      await expect(repo.registrarFalloExtraccion(id)).resolves.toEqual({
        intentos: 1,
        estado: "pendiente",
      });
    });

    it("el tercer fallo devuelve estado 'fallida' y la oferta deja de listarse para puntuar", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);
      await repo.registrarFalloExtraccion(id);
      await repo.registrarFalloExtraccion(id);

      await expect(repo.registrarFalloExtraccion(id)).resolves.toEqual({
        intentos: 3,
        estado: "fallida",
      });
      await expect(repo.listarPendientesPuntuar(PRIMERA_PASADA)).resolves.toEqual([]);
    });
  });

  describe("guardarPuntuacion", () => {
    it("con rechazada true deja la oferta en estado rechazada_por_agente", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);

      const resultado = await repo.guardarPuntuacion(id, {
        puntuacion: 25,
        motivo: "Rechazada por el agente: Exige ingles nativo",
        modelo: "sonnet",
        rechazada: true,
      });

      expect(resultado).toEqual({ creada: true });
      const estados = await leerEstados(id);
      expect(estados.map((fila) => fila.estado)).toEqual(["rechazada_por_agente"]);
    });

    it("inserta la puntuacion de la oferta y devuelve creada=true", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);

      const resultado = await repo.guardarPuntuacion(id, {
        puntuacion: 65,
        motivo: "Buen encaje",
        modelo: "sonnet",
      });

      expect(resultado).toEqual({ creada: true });
      const filas = await db.select().from(puntuaciones).where(eq(puntuaciones.ofertaId, id));
      expect(filas).toHaveLength(1);
      expect(filas[0]).toMatchObject({ puntuacion: 65, motivo: "Buen encaje", modelo: "sonnet" });
    });

    it("guarda el desglose recibido en la puntuacion de la oferta", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);
      const desglose: DesglosePuntuacion = {
        version: 1,
        prioridad: "flexibilidad",
        variables: [
          { variable: "ubicacion", peso: 20, factor: 0.8, puntos: 16, detalle: "remoto_espana" },
        ],
        penalizaciones: [],
        total: 16,
      };

      await repo.guardarPuntuacion(id, {
        puntuacion: 16,
        motivo: "Con desglose",
        modelo: "sonnet",
        desglose,
      });

      const filas = await db.select().from(puntuaciones).where(eq(puntuaciones.ofertaId, id));
      expect(filas[0]?.desglose).toEqual(desglose);
    });

    it("guarda el resumen recibido en la puntuacion de la oferta", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);
      const resumen = "Backend en Node.js para plataforma de pagos. Remoto desde Espana.";

      await repo.guardarPuntuacion(id, {
        puntuacion: 65,
        motivo: "Con resumen",
        modelo: "sonnet",
        resumen,
      });

      const filas = await db.select().from(puntuaciones).where(eq(puntuaciones.ofertaId, id));
      expect(filas[0]?.resumen).toBe(resumen);
    });

    it("sin resumen deja la columna resumen a null", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);

      await repo.guardarPuntuacion(id, { puntuacion: 65, motivo: "Sin resumen", modelo: "sonnet" });

      const filas = await db.select().from(puntuaciones).where(eq(puntuaciones.ofertaId, id));
      expect(filas[0]?.resumen).toBeNull();
    });

    it("una segunda puntuacion para la misma oferta devuelve creada=false y no duplica la fila", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);
      await repo.guardarPuntuacion(id, { puntuacion: 65, motivo: "Primera", modelo: "sonnet" });

      const resultado = await repo.guardarPuntuacion(id, {
        puntuacion: 20,
        motivo: "Segunda",
        modelo: "sonnet",
      });

      expect(resultado).toEqual({ creada: false });
      const filas = await db.select().from(puntuaciones).where(eq(puntuaciones.ofertaId, id));
      expect(filas).toHaveLength(1);
      expect(filas[0]?.motivo).toBe("Primera");
    });
  });

  describe("guardarExtraccionYDescartar", () => {
    it("deja estado_extraccion 'extraida' y estados_oferta 'descartada' si la oferta estaba 'nueva'", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);

      await repo.guardarExtraccionYDescartar(id, { zonaUbicacion: "espana" }, METADATOS, MOTIVO_POST);

      const fila = await leerOferta("4455");
      expect(fila).toMatchObject({ estadoExtraccion: "extraida", zonaUbicacion: "espana" });
      const estados = await leerEstados(id);
      expect(estados.map((estado) => estado.estado)).toEqual(["descartada"]);
    });

    it("respeta un estado distinto de 'nueva', como 'interesa', y guarda igualmente la extraccion", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);
      await db.update(estadosOferta).set({ estado: "interesa" }).where(eq(estadosOferta.ofertaId, id));

      await repo.guardarExtraccionYDescartar(id, { zonaUbicacion: "espana" }, METADATOS, MOTIVO_POST);

      expect((await leerOferta("4455")).estadoExtraccion).toBe("extraida");
      const estados = await leerEstados(id);
      expect(estados.map((estado) => estado.estado)).toEqual(["interesa"]);
    });

    it("guarda motivo_descarte junto con la extraccion si la oferta estaba 'nueva'", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);

      await repo.guardarExtraccionYDescartar(id, { zonaUbicacion: "espana" }, METADATOS, MOTIVO_POST);

      expect((await leerOferta("4455")).motivoDescarte).toBe(MOTIVO_POST);
    });

    it("no guarda motivo_descarte si el propietario ya marco la oferta como 'interesa', pero si guarda la extraccion", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);
      await db.update(estadosOferta).set({ estado: "interesa" }).where(eq(estadosOferta.ofertaId, id));

      await repo.guardarExtraccionYDescartar(id, { zonaUbicacion: "espana" }, METADATOS, MOTIVO_POST);

      const fila = await leerOferta("4455");
      expect(fila).toMatchObject({ estadoExtraccion: "extraida", motivoDescarte: null });
    });

    it("si falla el descarte no guarda la extraccion: la oferta sigue 'pendiente' y 'nueva'", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);
      // Fallo forzado solo en esta prueba: el trigger aborta el insert en estados_oferta,
      // es decir, el paso de descarte, que va despues de la extraccion dentro de la transaccion.
      await db.execute(
        sql`CREATE OR REPLACE FUNCTION falla_estados_oferta() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'fallo forzado en la prueba'; END; $$ LANGUAGE plpgsql`,
      );
      await db.execute(
        sql`CREATE TRIGGER falla_estados_oferta BEFORE INSERT ON estados_oferta FOR EACH ROW EXECUTE FUNCTION falla_estados_oferta()`,
      );
      try {
        await expect(
          repo.guardarExtraccionYDescartar(id, { zonaUbicacion: "espana" }, METADATOS, MOTIVO_POST),
        ).rejects.toThrow();
      } finally {
        await db.execute(sql`DROP TRIGGER IF EXISTS falla_estados_oferta ON estados_oferta`);
        await db.execute(sql`DROP FUNCTION IF EXISTS falla_estados_oferta()`);
      }

      const fila = await leerOferta("4455");
      expect(fila.estadoExtraccion).toBe("pendiente");
      expect(fila.zonaUbicacion).toBeNull();
      const estados = await leerEstados(id);
      expect(estados.map((estado) => estado.estado)).toEqual(["nueva"]);
    });
  });

  describe("guardarExtraccionYPuntuar", () => {
    it("deja estado_extraccion 'extraida', inserta la puntuacion y devuelve creada=true", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);

      const resultado = await repo.guardarExtraccionYPuntuar(id, { zonaUbicacion: "espana" }, METADATOS, {
        puntuacion: 65,
        motivo: "Buen encaje",
        modelo: "sonnet",
        resumen: "Backend en Node.js.",
      });

      expect(resultado).toEqual({ creada: true });
      expect(await leerOferta("4455")).toMatchObject({
        estadoExtraccion: "extraida",
        zonaUbicacion: "espana",
      });
      const filas = await db.select().from(puntuaciones).where(eq(puntuaciones.ofertaId, id));
      expect(filas).toHaveLength(1);
      expect(filas[0]).toMatchObject({
        puntuacion: 65,
        motivo: "Buen encaje",
        modelo: "sonnet",
        resumen: "Backend en Node.js.",
      });
      const estados = await leerEstados(id);
      expect(estados.map((estado) => estado.estado)).toEqual(["nueva"]);
    });

    it("con rechazada true deja la oferta en estado rechazada_por_agente", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);

      const resultado = await repo.guardarExtraccionYPuntuar(id, { zonaUbicacion: "espana" }, METADATOS, {
        puntuacion: 25,
        motivo: "Rechazada por el agente: Exige ingles nativo",
        modelo: "sonnet",
        rechazada: true,
      });

      expect(resultado).toEqual({ creada: true });
      const estados = await leerEstados(id);
      expect(estados.map((estado) => estado.estado)).toEqual(["rechazada_por_agente"]);
    });

    it("una segunda puntuacion para la misma oferta devuelve creada=false y no duplica la fila", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);
      await repo.guardarExtraccionYPuntuar(id, { zonaUbicacion: "espana" }, METADATOS, {
        puntuacion: 65,
        motivo: "Primera",
        modelo: "sonnet",
      });

      const resultado = await repo.guardarExtraccionYPuntuar(id, { zonaUbicacion: "europa" }, METADATOS, {
        puntuacion: 20,
        motivo: "Segunda",
        modelo: "sonnet",
      });

      expect(resultado).toEqual({ creada: false });
      const filas = await db.select().from(puntuaciones).where(eq(puntuaciones.ofertaId, id));
      expect(filas).toHaveLength(1);
      expect(filas[0]?.motivo).toBe("Primera");
    });

    it("si la puntuacion viola el CHECK de rango revierte la extraccion: la oferta sigue 'pendiente'", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);

      // 150 esta fuera del rango 0-100 de puntuaciones_puntuacion_rango, asi que el insert falla.
      await expect(
        repo.guardarExtraccionYPuntuar(id, { zonaUbicacion: "espana" }, METADATOS, {
          puntuacion: 150,
          motivo: "Fuera de rango",
          modelo: "sonnet",
        }),
      ).rejects.toThrow();

      const fila = await leerOferta("4455");
      expect(fila.estadoExtraccion).toBe("pendiente");
      expect(fila.zonaUbicacion).toBeNull();
      const filas = await db.select().from(puntuaciones).where(eq(puntuaciones.ofertaId, id));
      expect(filas).toHaveLength(0);
      await expect(repo.listarPendientesPuntuar(PRIMERA_PASADA)).resolves.toHaveLength(1);
    });
  });

  describe("marcarDesaparecidas", () => {
    it("marca solo las ofertas no vistas en la pasada, sin borrar filas ni tocar otra empresa", async () => {
      const otraEmpresaId = await insertarEmpresa(db, {
        nombre: "Beta",
        estado: "aprobada",
        ats: "lever",
        atsSlug: "beta",
      });
      await repo.guardarOferta(empresaId, oferta("1001"), SEGUNDA_PASADA);
      await repo.guardarOferta(empresaId, oferta("1002"), PRIMERA_PASADA);
      await repo.guardarOferta(otraEmpresaId, { ...oferta("2001"), ats: "lever", atsSlug: "beta" }, PRIMERA_PASADA);

      const marcadas = await repo.marcarDesaparecidas(empresaId, SEGUNDA_PASADA);

      expect(marcadas).toBe(1);
      expect((await leerOferta("1001")).desaparecida).toBe(false);
      expect((await leerOferta("1002")).desaparecida).toBe(true);
      const filas = await db.select().from(ofertas).where(eq(ofertas.empresaId, empresaId));
      expect(filas).toHaveLength(2);
      const deOtra = await db.select().from(ofertas).where(eq(ofertas.empresaId, otraEmpresaId));
      expect(deOtra[0]?.desaparecida).toBe(false);
    });

    it("una segunda llamada con la misma pasada no vuelve a contar ofertas ya desaparecidas", async () => {
      await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);
      await repo.marcarDesaparecidas(empresaId, SEGUNDA_PASADA);

      await expect(repo.marcarDesaparecidas(empresaId, SEGUNDA_PASADA)).resolves.toBe(0);
    });

    it("devuelve 0 si la empresa no tiene ofertas", async () => {
      await expect(repo.marcarDesaparecidas(empresaId, SEGUNDA_PASADA)).resolves.toBe(0);
    });
  });

  describe("ultimaVistaOferta", () => {
    it("devuelve null si la empresa no tiene ofertas", async () => {
      await expect(repo.ultimaVistaOferta(empresaId)).resolves.toBeNull();
    });

    it("devuelve el maximo de ultimaVez entre todas las ofertas", async () => {
      await repo.guardarOferta(empresaId, oferta("1001"), PRIMERA_PASADA);
      await repo.guardarOferta(empresaId, oferta("1002"), SEGUNDA_PASADA);

      const ultima = await repo.ultimaVistaOferta(empresaId);

      expect(ultima?.getTime()).toBe(SEGUNDA_PASADA.getTime());
    });

    it("incluye las ofertas ya marcadas como desaparecidas", async () => {
      await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);
      await repo.marcarDesaparecidas(empresaId, SEGUNDA_PASADA);

      const ultima = await repo.ultimaVistaOferta(empresaId);

      expect((await leerOferta("4455")).desaparecida).toBe(true);
      expect(ultima?.getTime()).toBe(PRIMERA_PASADA.getTime());
    });
  });

  describe("listarPendientesPuntuar", () => {
    it("devuelve la oferta sin puntuacion con los campos que necesita el worker", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);

      const pendientes = await repo.listarPendientesPuntuar(PRIMERA_PASADA);

      expect(pendientes).toEqual([
        {
          id,
          empresaId,
          ats: "greenhouse",
          atsSlug: "acme",
          idExterno: "4455",
          titulo: "Ingeniero backend",
          texto: "Node.js y PostgreSQL",
          ubicacion: "Madrid",
          sueldo: null,
          url: "https://example.com/ofertas/4455",
          cribada: false,
        },
      ]);
    });

    it("devuelve una oferta con puntuacion previa mientras su estado_extraccion siga 'pendiente'", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);
      await repo.guardarPuntuacion(id, { puntuacion: 65, motivo: "Buen encaje", modelo: "sonnet" });

      const pendientes = await repo.listarPendientesPuntuar(PRIMERA_PASADA);

      expect(pendientes.map((p) => p.id)).toEqual([id]);
    });

    it("no devuelve una oferta extraida aunque no tenga puntuacion", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);
      await repo.guardarExtraccion(id, { zonaUbicacion: "espana" }, METADATOS);

      await expect(repo.listarPendientesPuntuar(PRIMERA_PASADA)).resolves.toEqual([]);
    });

    it("no devuelve una oferta con extraccion fallida", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);
      await repo.registrarFalloExtraccion(id);
      await repo.registrarFalloExtraccion(id);
      await repo.registrarFalloExtraccion(id);

      await expect(repo.listarPendientesPuntuar(PRIMERA_PASADA)).resolves.toEqual([]);
    });

    it("no devuelve una oferta descartada como previa", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);
      await repo.descartarPrevio(id, MOTIVO_PREVIO);

      await expect(repo.listarPendientesPuntuar(PRIMERA_PASADA)).resolves.toEqual([]);
    });

    it("no devuelve una oferta sin estado_extraccion (null)", async () => {
      await insertarOferta(db, {
        empresaId,
        idExterno: "5005",
        primeraVez: PRIMERA_PASADA,
        ultimaVez: PRIMERA_PASADA,
      });

      await expect(repo.listarPendientesPuntuar(PRIMERA_PASADA)).resolves.toEqual([]);
    });

    it("no devuelve las ofertas desaparecidas", async () => {
      await repo.guardarOferta(empresaId, oferta("1001"), PRIMERA_PASADA);
      await repo.guardarOferta(empresaId, oferta("1002"), SEGUNDA_PASADA);
      await repo.marcarDesaparecidas(empresaId, SEGUNDA_PASADA);

      const pendientes = await repo.listarPendientesPuntuar(PRIMERA_PASADA);

      expect(pendientes.map((p) => p.idExterno)).toEqual(["1002"]);
      expect((await leerOferta("1001")).desaparecida).toBe(true);
    });

    it("respeta desde: una oferta con primeraVez anterior queda fuera y una igual queda incluida", async () => {
      await repo.guardarOferta(empresaId, oferta("1001"), PRIMERA_PASADA);
      const { id: idReciente } = await repo.guardarOferta(empresaId, oferta("1002"), SEGUNDA_PASADA);

      const desdeSegunda = await repo.listarPendientesPuntuar(SEGUNDA_PASADA);
      const desdePrimera = await repo.listarPendientesPuntuar(PRIMERA_PASADA);

      expect(desdeSegunda.map((p) => p.id)).toEqual([idReciente]);
      expect(desdePrimera.map((p) => p.idExterno)).toEqual(["1002", "1001"]);
    });

    it("ordena por primeraVez descendente y, con igual primeraVez, por id descendente", async () => {
      const { id: idPrimera } = await repo.guardarOferta(empresaId, oferta("1001"), PRIMERA_PASADA);
      const { id: idTercera } = await repo.guardarOferta(empresaId, oferta("1002"), TERCERA_PASADA);
      const { id: idSegundaA } = await repo.guardarOferta(empresaId, oferta("1003"), SEGUNDA_PASADA);
      const { id: idSegundaB } = await repo.guardarOferta(empresaId, oferta("1004"), SEGUNDA_PASADA);

      const pendientes = await repo.listarPendientesPuntuar(PRIMERA_PASADA);

      expect(pendientes.map((p) => p.id)).toEqual([idTercera, idSegundaB, idSegundaA, idPrimera]);
    });

    it("repetir guardarPuntuacion tras listar no duplica filas y la oferta sigue listada hasta guardar la extraccion", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);
      await expect(repo.listarPendientesPuntuar(PRIMERA_PASADA)).resolves.toHaveLength(1);

      await repo.guardarPuntuacion(id, { puntuacion: 70, motivo: "Primera", modelo: "sonnet" });
      await repo.guardarPuntuacion(id, { puntuacion: 20, motivo: "Segunda", modelo: "sonnet" });

      const filas = await db.select().from(puntuaciones).where(eq(puntuaciones.ofertaId, id));
      expect(filas).toHaveLength(1);
      await expect(repo.listarPendientesPuntuar(PRIMERA_PASADA)).resolves.toHaveLength(1);

      await repo.guardarExtraccion(id, { zonaUbicacion: "espana" }, METADATOS);
      await expect(repo.listarPendientesPuntuar(PRIMERA_PASADA)).resolves.toEqual([]);
    });
  });

  describe("marcarCribadas", () => {
    it("pone version_extraccion 0 solo en las ofertas pendientes", async () => {
      const { id: pendiente } = await repo.guardarOferta(empresaId, oferta("1001"), PRIMERA_PASADA);
      const { id: extraida } = await repo.guardarOferta(empresaId, oferta("1002"), PRIMERA_PASADA);
      await repo.guardarExtraccion(extraida, { zonaUbicacion: "espana" }, METADATOS);
      const { id: descartada } = await repo.guardarOferta(empresaId, oferta("1003"), PRIMERA_PASADA);
      await repo.descartarPrevio(descartada, MOTIVO_PREVIO);

      await repo.marcarCribadas([pendiente, extraida, descartada]);

      expect((await leerOferta("1001")).versionExtraccion).toBe(0);
      expect((await leerOferta("1002")).versionExtraccion).toBe(METADATOS.version);
      expect((await leerOferta("1003")).versionExtraccion).toBeNull();
    });

    it("la marca no cambia el estado de extraccion: la oferta sigue 'pendiente'", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);

      await repo.marcarCribadas([id]);

      expect((await leerOferta("4455")).estadoExtraccion).toBe("pendiente");
    });

    it("listarPendientesPuntuar devuelve cribada true solo para las marcadas", async () => {
      const { id: marcada } = await repo.guardarOferta(empresaId, oferta("1001"), PRIMERA_PASADA);
      await repo.guardarOferta(empresaId, oferta("1002"), PRIMERA_PASADA);

      await repo.marcarCribadas([marcada]);

      const pendientes = await repo.listarPendientesPuntuar(PRIMERA_PASADA);
      expect(pendientes.map((p) => [p.idExterno, p.cribada])).toEqual([
        ["1002", false],
        ["1001", true],
      ]);
    });

    it("una oferta sin marcar sale con cribada false", async () => {
      await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);

      const pendientes = await repo.listarPendientesPuntuar(PRIMERA_PASADA);

      expect(pendientes[0]?.cribada).toBe(false);
    });

    it("con una lista vacia no cambia nada", async () => {
      await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);

      await expect(repo.marcarCribadas([])).resolves.toBeUndefined();

      expect((await leerOferta("4455")).versionExtraccion).toBeNull();
      const pendientes = await repo.listarPendientesPuntuar(PRIMERA_PASADA);
      expect(pendientes[0]?.cribada).toBe(false);
    });

    it("al extraer despues, version_extraccion toma el valor real y la oferta sale de pendientes", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);
      await repo.marcarCribadas([id]);

      await repo.guardarExtraccionYPuntuar(
        id,
        { zonaUbicacion: "espana" },
        METADATOS,
        { puntuacion: 70, motivo: "Buen encaje", modelo: "sonnet" },
      );

      expect((await leerOferta("4455")).versionExtraccion).toBe(METADATOS.version);
      await expect(repo.listarPendientesPuntuar(PRIMERA_PASADA)).resolves.toEqual([]);
    });
  });

  describe("ejecuciones", () => {
    it("iniciarEjecucion crea la fila con fin, resultado null y errores vacios", async () => {
      const id = await repo.iniciarEjecucion(PRIMERA_PASADA);

      expect(id).toEqual(expect.any(Number));
      const [fila] = await db.select().from(ejecuciones).where(eq(ejecuciones.id, id));
      expect(fila?.inicio.getTime()).toBe(PRIMERA_PASADA.getTime());
      expect(fila?.fin).toBeNull();
      expect(fila?.resultado).toBeNull();
      expect(fila?.errores).toEqual([]);
    });

    it("finalizarEjecucion persiste fin, resultado y errores", async () => {
      const id = await repo.iniciarEjecucion(PRIMERA_PASADA);
      const errores = [{ empresaId, mensaje: "HTTP 503 del ATS" }];

      await repo.finalizarEjecucion(id, SEGUNDA_PASADA, "parcial", errores);

      const [fila] = await db.select().from(ejecuciones).where(eq(ejecuciones.id, id));
      expect(fila?.fin?.getTime()).toBe(SEGUNDA_PASADA.getTime());
      expect(fila?.resultado).toBe("parcial");
      expect(fila?.errores).toEqual(errores);
    });

    it("finalizarEjecucion con resultado 'ok' guarda errores vacios", async () => {
      const id = await repo.iniciarEjecucion(PRIMERA_PASADA);

      await repo.finalizarEjecucion(id, SEGUNDA_PASADA, "ok", []);

      const [fila] = await db.select().from(ejecuciones).where(eq(ejecuciones.id, id));
      expect(fila?.resultado).toBe("ok");
      expect(fila?.errores).toEqual([]);
    });
  });

  describe("cerrarEjecucionesHuerfanas", () => {
    const AHORA = new Date("2026-04-01T10:00:00Z");

    async function leerEjecucion(id: number) {
      const [fila] = await db.select().from(ejecuciones).where(eq(ejecuciones.id, id));
      if (!fila) {
        throw new Error(`[ERROR] no existe la ejecucion ${id}`);
      }
      return fila;
    }

    it("el mensaje fijo de ejecucion interrumpida es el acordado", () => {
      expect(ERROR_EJECUCION_INTERRUMPIDA).toBe("Pasada interrumpida por un reinicio del worker");
    });

    it("cierra la huerfana con fin, resultado 'error' y el error fijo", async () => {
      const id = await repo.iniciarEjecucion(PRIMERA_PASADA);

      const cerradas = await cerrarEjecucionesHuerfanas(db, AHORA);

      expect(cerradas).toBe(1);
      const fila = await leerEjecucion(id);
      expect(fila.fin?.getTime()).toBe(AHORA.getTime());
      expect(fila.resultado).toBe("error");
      expect(fila.errores).toEqual([
        { empresaId: 0, mensaje: ERROR_EJECUCION_INTERRUMPIDA },
      ]);
    });

    it("no toca una ejecucion ya cerrada", async () => {
      const id = await repo.iniciarEjecucion(PRIMERA_PASADA);
      await repo.finalizarEjecucion(id, SEGUNDA_PASADA, "ok", []);

      const cerradas = await cerrarEjecucionesHuerfanas(db, AHORA);

      expect(cerradas).toBe(0);
      const fila = await leerEjecucion(id);
      expect(fila.fin?.getTime()).toBe(SEGUNDA_PASADA.getTime());
      expect(fila.resultado).toBe("ok");
      expect(fila.errores).toEqual([]);
    });

    it("cierra solo las huerfanas y devuelve su numero", async () => {
      const primera = await repo.iniciarEjecucion(PRIMERA_PASADA);
      const segunda = await repo.iniciarEjecucion(SEGUNDA_PASADA);
      const cerrada = await repo.iniciarEjecucion(TERCERA_PASADA);
      await repo.finalizarEjecucion(cerrada, TERCERA_PASADA, "parcial", []);

      await expect(cerrarEjecucionesHuerfanas(db, AHORA)).resolves.toBe(2);

      expect((await leerEjecucion(primera)).resultado).toBe("error");
      expect((await leerEjecucion(segunda)).resultado).toBe("error");
      expect((await leerEjecucion(cerrada)).resultado).toBe("parcial");
    });

    it("es idempotente: una segunda llamada devuelve 0 y no cambia nada", async () => {
      const id = await repo.iniciarEjecucion(PRIMERA_PASADA);
      await cerrarEjecucionesHuerfanas(db, AHORA);
      const tras = await leerEjecucion(id);

      const segunda = await cerrarEjecucionesHuerfanas(db, new Date("2026-04-02T10:00:00Z"));

      expect(segunda).toBe(0);
      const fila = await leerEjecucion(id);
      expect(fila.fin?.getTime()).toBe(tras.fin?.getTime());
      expect(fila.resultado).toBe("error");
      expect(fila.errores).toEqual(tras.errores);
      expect(fila.errores).toHaveLength(1);
    });

    it("conserva la marca de puntuar pendientes y añade el error fijo al final", async () => {
      const repoPuntuar = crearRepositorioPuntuarPendientes(db);
      const id = await repoPuntuar.iniciarEjecucion(PRIMERA_PASADA);

      await cerrarEjecucionesHuerfanas(db, AHORA);

      const fila = await leerEjecucion(id);
      expect(fila.resultado).toBe("error");
      expect(fila.errores).toEqual([
        { empresaId: 0, mensaje: MARCA_PUNTUAR_PENDIENTES },
        { empresaId: 0, mensaje: ERROR_EJECUCION_INTERRUMPIDA },
      ]);
      // La marca sigue excluyendo la ejecucion del cupo diario.
      await expect(contarEjecucionesDesde(db, new Date(0))).resolves.toBe(0);
    });

    it("una pasada finalizada como interrumpida no recibe otro error ni se reescribe al cerrar huerfanas", async () => {
      const id = await repo.iniciarEjecucion(PRIMERA_PASADA);
      await repo.finalizarEjecucion(id, SEGUNDA_PASADA, "error", [
        { empresaId: 0, mensaje: ERROR_EJECUCION_INTERRUMPIDA },
      ]);

      await expect(cerrarEjecucionesHuerfanas(db, AHORA)).resolves.toBe(0);

      const fila = await leerEjecucion(id);
      expect(fila.fin?.getTime()).toBe(SEGUNDA_PASADA.getTime());
      expect(fila.resultado).toBe("error");
      expect(fila.errores).toEqual([{ empresaId: 0, mensaje: ERROR_EJECUCION_INTERRUMPIDA }]);
    });

    it("tras iniciar una ejecucion, guardar una oferta y cerrar huerfanas, la oferta sigue pendiente de puntuar", async () => {
      await repo.iniciarEjecucion(PRIMERA_PASADA);
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);

      await cerrarEjecucionesHuerfanas(db, AHORA);

      const pendientes = await repo.listarPendientesPuntuar(PRIMERA_PASADA);
      expect(pendientes.map((p) => p.id)).toEqual([id]);
    });
  });
});
