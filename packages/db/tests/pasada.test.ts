import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { crearRepositorioPasada } from "../src/queries/pasada";
import {
  ejecuciones,
  estadosOferta,
  ofertas,
  puntuaciones,
  type DesglosePuntuacion,
} from "../src/schema";
import {
  insertarEmpresa,
  openTestDb,
  truncateTables,
  type Db,
  type TestDb,
} from "./helpers";

// Instantes distintos y explicitos para no depender del reloj ni dormir.
const PRIMERA_PASADA = new Date("2026-01-10T09:00:00Z");
const SEGUNDA_PASADA = new Date("2026-02-15T09:00:00Z");
const TERCERA_PASADA = new Date("2026-03-15T09:00:00Z");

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
        },
      ]);
    });

    it("no devuelve la oferta que ya tiene puntuacion", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);
      await repo.guardarPuntuacion(id, { puntuacion: 65, motivo: "Buen encaje", modelo: "sonnet" });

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

    it("repetir guardarPuntuacion tras listar no duplica filas y la oferta deja de listarse", async () => {
      const { id } = await repo.guardarOferta(empresaId, oferta(), PRIMERA_PASADA);
      await expect(repo.listarPendientesPuntuar(PRIMERA_PASADA)).resolves.toHaveLength(1);

      await repo.guardarPuntuacion(id, { puntuacion: 70, motivo: "Primera", modelo: "sonnet" });
      await repo.guardarPuntuacion(id, { puntuacion: 20, motivo: "Segunda", modelo: "sonnet" });

      const filas = await db.select().from(puntuaciones).where(eq(puntuaciones.ofertaId, id));
      expect(filas).toHaveLength(1);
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
});
