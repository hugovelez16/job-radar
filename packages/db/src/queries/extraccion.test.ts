import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  captureSqlState,
  insertarEmpresa,
  insertarOferta,
  insertarPuntuacion,
  openTestDb,
  truncateTables,
  type Db,
  type TestDb,
} from "../../tests/helpers";
import { ofertas } from "../schema";
import { upsertOferta } from "./ofertas";
import {
  contarLlamadasExtraccionDesde,
  guardarExtraccion,
  listarOfertasPendientesExtraccion,
  marcarDescartadaPrevio,
  marcarExtraccionPendiente,
  MAX_INTENTOS_EXTRACCION,
  obtenerExtraccionOferta,
  obtenerOfertaReextraible,
  registrarFalloExtraccion,
} from "./extraccion";

// SQLSTATE que esperan los tests de datos invalidos.
const CHECK_VIOLATION = "23514";

// Instante fijo para que los tests de ventana de dias no dependan del reloj.
const AHORA = new Date("2026-12-20T12:00:00.000Z");
const DIA_MS = 24 * 60 * 60 * 1000;
// Inicio del dia de AHORA: referencia de "desde" para el conteo de llamadas.
const INICIO_HOY = new Date("2026-12-20T00:00:00.000Z");

const METADATOS = { modelo: "modelo-prueba", version: 1 };

describe.skipIf(!process.env.TEST_DATABASE_URL)("consultas de extraccion", () => {
  let base: TestDb;
  let db: Db;
  let empresaId: number;
  let secuencia = 0;

  // Cada oferta de prueba necesita un idExterno distinto dentro de la misma empresa.
  const idExternoUnico = (): string => {
    secuencia += 1;
    return `ext-${secuencia}`;
  };

  const nuevaOferta = (datos: Partial<typeof ofertas.$inferInsert> = {}): Promise<number> =>
    insertarOferta(db, { empresaId, idExterno: idExternoUnico(), ...datos });

  beforeAll(async () => {
    base = await openTestDb();
    db = base.db;
  }, 60_000);

  beforeEach(async () => {
    await truncateTables(db);
    empresaId = await insertarEmpresa(db);
  });

  afterAll(async () => {
    await base.close();
  });

  describe("MAX_INTENTOS_EXTRACCION", () => {
    it("vale 3", () => {
      expect(MAX_INTENTOS_EXTRACCION).toBe(3);
    });
  });

  describe("guardarExtraccion", () => {
    it("deja estado 'extraida' con los datos y los metadatos, sin tocar titulo, texto, ubicacion ni sueldo", async () => {
      const id = await nuevaOferta({
        titulo: "Ingeniero backend",
        texto: "Texto original",
        ubicacion: "Getafe",
        sueldo: "45.000 EUR",
      });
      const extraidaEn = new Date("2026-12-19T10:00:00.000Z");

      await guardarExtraccion(
        db,
        id,
        {
          zonaUbicacion: "granada",
          ubicacionNormalizada: "Getafe, Madrid",
          modalidad: "hibrido",
          sueldoMin: 40000,
          sueldoMax: 50000,
          sueldoMoneda: "EUR",
          sueldoPeriodo: "ano",
          experienciaAnosMin: 2,
          experienciaAnosMax: 5,
          contrato: "indefinido",
          idiomasExigidos: [{ idioma: "en", nivel: "avanzado", obligatorio: true }],
          requisitosObligatorios: ["Node.js"],
          requisitosDeseables: ["Kubernetes"],
          evidenciasExtraccion: { ubicacion: "Getafe", sueldo: "45.000 EUR" },
        },
        { ...METADATOS, extraidaEn },
      );

      const extraccion = await obtenerExtraccionOferta(db, id);
      expect(extraccion).toMatchObject({
        estadoExtraccion: "extraida",
        extraidaEn,
        modeloExtraccion: "modelo-prueba",
        versionExtraccion: 1,
        zonaUbicacion: "granada",
        ubicacionNormalizada: "Getafe, Madrid",
        modalidad: "hibrido",
        sueldoMin: 40000,
        sueldoMax: 50000,
        sueldoMoneda: "EUR",
        sueldoPeriodo: "ano",
        experienciaAnosMin: 2,
        experienciaAnosMax: 5,
        contrato: "indefinido",
        idiomasExigidos: [{ idioma: "en", nivel: "avanzado", obligatorio: true }],
        requisitosObligatorios: ["Node.js"],
        requisitosDeseables: ["Kubernetes"],
        evidenciasExtraccion: { ubicacion: "Getafe", sueldo: "45.000 EUR" },
      });

      const [fila] = await db.select().from(ofertas).where(eq(ofertas.id, id));
      expect(fila?.titulo).toBe("Ingeniero backend");
      expect(fila?.texto).toBe("Texto original");
      expect(fila?.ubicacion).toBe("Getafe");
      expect(fila?.sueldo).toBe("45.000 EUR");
    });

    it("fija extraidaEn al instante actual si no se pasa", async () => {
      const id = await nuevaOferta();
      const antes = Date.now();

      await guardarExtraccion(db, id, { zonaUbicacion: "espana" }, METADATOS);

      const extraccion = await obtenerExtraccionOferta(db, id);
      const despues = Date.now();
      expect(extraccion?.extraidaEn).toBeInstanceOf(Date);
      const marca = extraccion?.extraidaEn?.getTime() ?? 0;
      expect(marca).toBeGreaterThanOrEqual(antes - 1000);
      expect(marca).toBeLessThanOrEqual(despues + 1000);
    });

    it("persiste nivelPuesto y lo deja a null si no se pasa", async () => {
      const id = await nuevaOferta();
      await guardarExtraccion(db, id, { nivelPuesto: "senior" }, METADATOS);
      expect((await obtenerExtraccionOferta(db, id))?.nivelPuesto).toBe("senior");

      await guardarExtraccion(db, id, { zonaUbicacion: "espana" }, METADATOS);
      expect((await obtenerExtraccionOferta(db, id))?.nivelPuesto).toBeNull();
    });

    it("una segunda extraccion con menos campos deja a null los no pasados y conserva extraccionIntentos", async () => {
      const id = await nuevaOferta();
      await guardarExtraccion(
        db,
        id,
        { zonaUbicacion: "remoto_espana", modalidad: "remoto", contrato: "temporal", requisitosObligatorios: ["a"] },
        METADATOS,
      );
      await registrarFalloExtraccion(db, id);

      await guardarExtraccion(db, id, { modalidad: "presencial" }, { modelo: "otro", version: 2 });

      const extraccion = await obtenerExtraccionOferta(db, id);
      expect(extraccion).toMatchObject({
        estadoExtraccion: "extraida",
        modeloExtraccion: "otro",
        versionExtraccion: 2,
        modalidad: "presencial",
        zonaUbicacion: null,
        contrato: null,
        requisitosObligatorios: null,
        extraccionIntentos: 1,
      });
    });

    it("propaga el error de CHECK (23514) si un dato es invalido", async () => {
      const id = await nuevaOferta();

      const codigo = await captureSqlState(
        guardarExtraccion(db, id, { zonaUbicacion: "marte" }, METADATOS),
      );

      expect(codigo).toBe(CHECK_VIOLATION);
    });
  });

  describe("marcarDescartadaPrevio", () => {
    it("pone el estado 'descartada_previo' sin tocar extraccionIntentos", async () => {
      const id = await nuevaOferta();
      await registrarFalloExtraccion(db, id);

      await marcarDescartadaPrevio(db, id);

      const extraccion = await obtenerExtraccionOferta(db, id);
      expect(extraccion?.estadoExtraccion).toBe("descartada_previo");
      expect(extraccion?.extraccionIntentos).toBe(1);
    });
  });

  describe("marcarExtraccionPendiente", () => {
    it("vuelve a 'pendiente' una oferta fallida sin tocar extraccionIntentos", async () => {
      const id = await nuevaOferta();
      for (let intento = 0; intento < MAX_INTENTOS_EXTRACCION; intento++) {
        await registrarFalloExtraccion(db, id);
      }
      expect((await obtenerExtraccionOferta(db, id))?.estadoExtraccion).toBe("fallida");

      await marcarExtraccionPendiente(db, id);

      const extraccion = await obtenerExtraccionOferta(db, id);
      expect(extraccion?.estadoExtraccion).toBe("pendiente");
      expect(extraccion?.extraccionIntentos).toBe(MAX_INTENTOS_EXTRACCION);
    });
  });

  describe("registrarFalloExtraccion", () => {
    it("tras el primer fallo devuelve intentos 1 y estado 'pendiente'", async () => {
      const id = await nuevaOferta();

      await expect(registrarFalloExtraccion(db, id)).resolves.toEqual({
        intentos: 1,
        estado: "pendiente",
      });
    });

    it("tras el segundo fallo devuelve intentos 2 y estado 'pendiente'", async () => {
      const id = await nuevaOferta();
      await registrarFalloExtraccion(db, id);

      await expect(registrarFalloExtraccion(db, id)).resolves.toEqual({
        intentos: 2,
        estado: "pendiente",
      });
    });

    it("al llegar al tercer fallo devuelve intentos 3 y estado 'fallida'", async () => {
      const id = await nuevaOferta();
      await registrarFalloExtraccion(db, id);
      await registrarFalloExtraccion(db, id);

      await expect(registrarFalloExtraccion(db, id)).resolves.toEqual({
        intentos: 3,
        estado: "fallida",
      });
      expect((await obtenerExtraccionOferta(db, id))?.estadoExtraccion).toBe("fallida");
    });

    it("con tres llamadas concurrentes cuenta los tres fallos sin perder ninguno", async () => {
      const id = await nuevaOferta();

      const resultados = await Promise.all([
        registrarFalloExtraccion(db, id),
        registrarFalloExtraccion(db, id),
        registrarFalloExtraccion(db, id),
      ]);

      expect(resultados.map((r) => r.intentos).sort()).toEqual([1, 2, 3]);
      const conTres = resultados.find((r) => r.intentos === 3);
      expect(conTres?.estado).toBe("fallida");

      const extraccion = await obtenerExtraccionOferta(db, id);
      expect(extraccion?.extraccionIntentos).toBe(3);
      expect(extraccion?.estadoExtraccion).toBe("fallida");
    });
  });

  describe("listarOfertasPendientesExtraccion", () => {
    const opciones = { ahora: AHORA };

    it("solo devuelve ofertas en estado 'pendiente' no desaparecidas y con primeraVez dentro de 7 dias", async () => {
      const pendiente = await nuevaOferta({
        primeraVez: new Date(AHORA.getTime() - 6 * DIA_MS),
      });
      await marcarExtraccionPendiente(db, pendiente);

      const sinEstado = await nuevaOferta({ primeraVez: new Date(AHORA.getTime() - DIA_MS) });

      const extraida = await nuevaOferta({ primeraVez: new Date(AHORA.getTime() - DIA_MS) });
      await guardarExtraccion(db, extraida, { zonaUbicacion: "espana" }, METADATOS);

      const fallida = await nuevaOferta({ primeraVez: new Date(AHORA.getTime() - DIA_MS) });
      for (let intento = 0; intento < MAX_INTENTOS_EXTRACCION; intento++) {
        await registrarFalloExtraccion(db, fallida);
      }

      const descartada = await nuevaOferta({ primeraVez: new Date(AHORA.getTime() - DIA_MS) });
      await marcarDescartadaPrevio(db, descartada);

      const desaparecida = await nuevaOferta({ primeraVez: new Date(AHORA.getTime() - DIA_MS) });
      await marcarExtraccionPendiente(db, desaparecida);
      await db.update(ofertas).set({ desaparecida: true }).where(eq(ofertas.id, desaparecida));

      const antigua = await nuevaOferta({ primeraVez: new Date(AHORA.getTime() - 8 * DIA_MS) });
      await marcarExtraccionPendiente(db, antigua);

      const lista = await listarOfertasPendientesExtraccion(db, opciones);

      expect(lista.map((oferta) => oferta.id)).toEqual([pendiente]);
      expect(lista.map((oferta) => oferta.id)).not.toContain(sinEstado);
      expect(lista.map((oferta) => oferta.id)).not.toContain(antigua);
    });

    it("devuelve titulo, texto, ubicacion, sueldo y extraccionIntentos de cada oferta", async () => {
      const id = await nuevaOferta({
        titulo: "Ingeniero de datos",
        texto: "Texto de la oferta",
        ubicacion: "Granada",
        sueldo: "38.000 EUR",
        primeraVez: new Date(AHORA.getTime() - DIA_MS),
      });
      await marcarExtraccionPendiente(db, id);
      await registrarFalloExtraccion(db, id);

      const lista = await listarOfertasPendientesExtraccion(db, opciones);

      expect(lista).toEqual([
        {
          id,
          titulo: "Ingeniero de datos",
          texto: "Texto de la oferta",
          ubicacion: "Granada",
          sueldo: "38.000 EUR",
          extraccionIntentos: 1,
        },
      ]);
    });

    it("ordena por primeraVez descendente y, a igualdad, por id descendente", async () => {
      const masAntigua = await nuevaOferta({ primeraVez: new Date(AHORA.getTime() - 5 * DIA_MS) });
      const recienteA = await nuevaOferta({ primeraVez: new Date(AHORA.getTime() - DIA_MS) });
      const recienteB = await nuevaOferta({ primeraVez: new Date(AHORA.getTime() - DIA_MS) });
      for (const id of [masAntigua, recienteA, recienteB]) {
        await marcarExtraccionPendiente(db, id);
      }

      const lista = await listarOfertasPendientesExtraccion(db, opciones);

      expect(lista.map((oferta) => oferta.id)).toEqual([recienteB, recienteA, masAntigua]);
    });

    it("respeta el parametro limite", async () => {
      const ids: number[] = [];
      for (let dia = 1; dia <= 3; dia++) {
        const id = await nuevaOferta({ primeraVez: new Date(AHORA.getTime() - dia * DIA_MS) });
        await marcarExtraccionPendiente(db, id);
        ids.push(id);
      }

      const lista = await listarOfertasPendientesExtraccion(db, { ...opciones, limite: 2 });

      expect(lista.map((oferta) => oferta.id)).toEqual([ids[0], ids[1]]);
    });

    it("usa 50 como limite por defecto", async () => {
      for (let indice = 0; indice < 51; indice++) {
        const id = await nuevaOferta({ primeraVez: new Date(AHORA.getTime() - DIA_MS) });
        await marcarExtraccionPendiente(db, id);
      }

      const lista = await listarOfertasPendientesExtraccion(db, opciones);

      expect(lista).toHaveLength(50);
    });

    it("respeta un diasPendientes personalizado", async () => {
      const id = await nuevaOferta({ primeraVez: new Date(AHORA.getTime() - 8 * DIA_MS) });
      await marcarExtraccionPendiente(db, id);

      const porDefecto = await listarOfertasPendientesExtraccion(db, opciones);
      const ampliada = await listarOfertasPendientesExtraccion(db, {
        ...opciones,
        diasPendientes: 30,
      });

      expect(porDefecto).toEqual([]);
      expect(ampliada.map((oferta) => oferta.id)).toEqual([id]);
    });

    it("devuelve lista vacia si no hay ofertas pendientes", async () => {
      await nuevaOferta();

      await expect(listarOfertasPendientesExtraccion(db, opciones)).resolves.toEqual([]);
    });
  });

  describe("obtenerExtraccionOferta", () => {
    it("devuelve null si la oferta no existe", async () => {
      await expect(obtenerExtraccionOferta(db, 999_999)).resolves.toBeNull();
    });

    it("devuelve estadoExtraccion null y extraccionIntentos 0 en una oferta sin extraccion", async () => {
      const id = await nuevaOferta();

      const extraccion = await obtenerExtraccionOferta(db, id);

      expect(extraccion).not.toBeNull();
      expect(extraccion?.estadoExtraccion).toBeNull();
      expect(extraccion?.extraccionIntentos).toBe(0);
      expect(extraccion?.extraidaEn).toBeNull();
      expect(extraccion?.modeloExtraccion).toBeNull();
      expect(extraccion?.versionExtraccion).toBeNull();
    });
  });

  describe("obtenerOfertaReextraible", () => {
    it("devuelve null si la oferta no existe", async () => {
      await expect(obtenerOfertaReextraible(db, 999_999)).resolves.toBeNull();
    });

    it("devuelve los campos necesarios para reextraer la oferta", async () => {
      const id = await nuevaOferta({
        ats: "lever",
        atsSlug: "acme-lever",
        idExterno: "abc-123",
        titulo: "Ingeniero backend",
        texto: "Texto completo de la oferta",
        ubicacion: "Getafe",
        sueldo: "45.000 EUR",
        url: "https://jobs.lever.co/acme-lever/abc-123",
      });

      await expect(obtenerOfertaReextraible(db, id)).resolves.toEqual({
        id,
        ats: "lever",
        atsSlug: "acme-lever",
        idExterno: "abc-123",
        titulo: "Ingeniero backend",
        texto: "Texto completo de la oferta",
        ubicacion: "Getafe",
        sueldo: "45.000 EUR",
        url: "https://jobs.lever.co/acme-lever/abc-123",
      });
    });

    it("devuelve ubicacion y sueldo null si la oferta no los tiene", async () => {
      const id = await nuevaOferta({ ubicacion: null, sueldo: null });

      const oferta = await obtenerOfertaReextraible(db, id);

      expect(oferta?.ubicacion).toBeNull();
      expect(oferta?.sueldo).toBeNull();
    });

    it("la devuelve aunque este desaparecida", async () => {
      const id = await nuevaOferta({ desaparecida: true });

      const oferta = await obtenerOfertaReextraible(db, id);

      expect(oferta?.id).toBe(id);
    });

    it("la devuelve con cualquier estado de extraccion", async () => {
      const pendiente = await nuevaOferta({ estadoExtraccion: "pendiente" });
      const extraida = await nuevaOferta({ estadoExtraccion: "extraida" });
      const fallida = await nuevaOferta({ estadoExtraccion: "fallida" });
      const sinExtraccion = await nuevaOferta();

      for (const id of [pendiente, extraida, fallida, sinExtraccion]) {
        const oferta = await obtenerOfertaReextraible(db, id);
        expect(oferta?.id).toBe(id);
      }
    });
  });

  describe("contarLlamadasExtraccionDesde", () => {
    const EXTRACCION = { zonaUbicacion: "espana" };

    it("devuelve 0 si no hay extracciones ni puntuaciones", async () => {
      await nuevaOferta();

      await expect(contarLlamadasExtraccionDesde(db, INICIO_HOY)).resolves.toBe(0);
    });

    it("una oferta extraida hoy con su puntuacion de hoy cuenta 1, no 2", async () => {
      const id = await nuevaOferta();
      await guardarExtraccion(db, id, EXTRACCION, { ...METADATOS, extraidaEn: AHORA });
      await insertarPuntuacion(db, { ofertaId: id, creadaEn: AHORA });

      await expect(contarLlamadasExtraccionDesde(db, INICIO_HOY)).resolves.toBe(1);
    });

    it("una oferta extraida hoy sin puntuacion cuenta 1", async () => {
      const id = await nuevaOferta();
      await guardarExtraccion(db, id, EXTRACCION, { ...METADATOS, extraidaEn: AHORA });

      await expect(contarLlamadasExtraccionDesde(db, INICIO_HOY)).resolves.toBe(1);
    });

    it("una puntuacion de hoy de una oferta sin extraccion (legacy) cuenta 1", async () => {
      const id = await nuevaOferta();
      await insertarPuntuacion(db, { ofertaId: id, creadaEn: AHORA });

      await expect(contarLlamadasExtraccionDesde(db, INICIO_HOY)).resolves.toBe(1);
    });

    it("una puntuacion de hoy de una oferta extraida ayer no cuenta como legacy y la extraccion de ayer no entra: 0", async () => {
      const id = await nuevaOferta();
      await guardarExtraccion(db, id, EXTRACCION, {
        ...METADATOS,
        extraidaEn: new Date(AHORA.getTime() - DIA_MS),
      });
      await insertarPuntuacion(db, { ofertaId: id, creadaEn: AHORA });

      await expect(contarLlamadasExtraccionDesde(db, INICIO_HOY)).resolves.toBe(0);
    });

    it("suma extraidas de hoy y puntuaciones legacy de hoy sin duplicar ofertas", async () => {
      const conExtraccionYPuntuacion = await nuevaOferta();
      await guardarExtraccion(db, conExtraccionYPuntuacion, EXTRACCION, {
        ...METADATOS,
        extraidaEn: AHORA,
      });
      await insertarPuntuacion(db, { ofertaId: conExtraccionYPuntuacion, creadaEn: AHORA });

      const legacy = await nuevaOferta();
      await insertarPuntuacion(db, { ofertaId: legacy, creadaEn: AHORA });

      const soloExtraida = await nuevaOferta();
      await guardarExtraccion(db, soloExtraida, EXTRACCION, { ...METADATOS, extraidaEn: AHORA });

      await expect(contarLlamadasExtraccionDesde(db, INICIO_HOY)).resolves.toBe(3);
    });

    it("ignora extracciones y puntuaciones anteriores a desde", async () => {
      const antigua = await nuevaOferta();
      await guardarExtraccion(db, antigua, EXTRACCION, {
        ...METADATOS,
        extraidaEn: new Date(INICIO_HOY.getTime() - 2 * DIA_MS),
      });
      const legacyAyer = await nuevaOferta();
      await insertarPuntuacion(db, {
        ofertaId: legacyAyer,
        creadaEn: new Date(INICIO_HOY.getTime() - 1),
      });

      await expect(contarLlamadasExtraccionDesde(db, INICIO_HOY)).resolves.toBe(0);
    });

    it("incluye el instante exacto de desde", async () => {
      const id = await nuevaOferta();
      await guardarExtraccion(db, id, EXTRACCION, { ...METADATOS, extraidaEn: INICIO_HOY });

      await expect(contarLlamadasExtraccionDesde(db, INICIO_HOY)).resolves.toBe(1);
    });
  });

  describe("interaccion con upsertOferta", () => {
    it("conserva las columnas de extraccion al actualizar una oferta ya extraida", async () => {
      const entrada = {
        empresaId,
        ats: "greenhouse",
        atsSlug: "acme",
        idExterno: "upsert-1",
        titulo: "Ingeniero backend",
        texto: "Texto original",
        url: "https://example.com/ofertas/upsert-1",
      };
      const { id } = await upsertOferta(db, entrada);
      await guardarExtraccion(
        db,
        id,
        { zonaUbicacion: "andalucia", modalidad: "hibrido", requisitosObligatorios: ["Go"] },
        METADATOS,
      );

      await upsertOferta(db, { ...entrada, titulo: "Ingeniero backend senior", texto: "Texto nuevo" });

      const [fila] = await db.select().from(ofertas).where(eq(ofertas.id, id));
      expect(fila?.titulo).toBe("Ingeniero backend senior");
      expect(fila?.texto).toBe("Texto nuevo");

      const extraccion = await obtenerExtraccionOferta(db, id);
      expect(extraccion).toMatchObject({
        estadoExtraccion: "extraida",
        modeloExtraccion: "modelo-prueba",
        versionExtraccion: 1,
        zonaUbicacion: "andalucia",
        modalidad: "hibrido",
        requisitosObligatorios: ["Go"],
      });
    });
  });
});
