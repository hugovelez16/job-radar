import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { insertarEmpresa, openTestDb, truncateTables, type Db, type TestDb } from "../../tests/helpers";
import { ejecuciones } from "../schema";
import {
  cerrarEjecucionesHuerfanas,
  contarEjecucionesDesde,
  crearRepositorioPuntuarPendientes,
  ERROR_EJECUCION_INTERRUMPIDA,
  MARCA_PUNTUAR_PENDIENTES,
} from "./pasada";
import { listarEjecuciones } from "./ejecuciones";

describe("MARCA_PUNTUAR_PENDIENTES", () => {
  it("es el literal 'puntuar-pendientes'", () => {
    expect(MARCA_PUNTUAR_PENDIENTES).toBe("puntuar-pendientes");
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("ejecuciones lanzadas a mano (puntuar pendientes)", () => {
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

  describe("crearRepositorioPuntuarPendientes", () => {
    it("listarEmpresasAprobadas devuelve [] aunque haya empresas aprobadas", async () => {
      await insertarEmpresa(db, {
        nombre: "Acme",
        estado: "aprobada",
        ats: "greenhouse",
        atsSlug: "acme",
      });
      const repo = crearRepositorioPuntuarPendientes(db);

      await expect(repo.listarEmpresasAprobadas()).resolves.toEqual([]);
    });

    it("iniciarEjecucion inserta la fila con la marca como unico error", async () => {
      const repo = crearRepositorioPuntuarPendientes(db);
      const inicio = new Date("2026-12-18T10:00:00Z");

      const id = await repo.iniciarEjecucion(inicio);

      const [fila] = await db.select().from(ejecuciones);
      expect(fila).toMatchObject({
        id,
        inicio,
        fin: null,
        resultado: null,
        errores: [{ empresaId: 0, mensaje: MARCA_PUNTUAR_PENDIENTES }],
      });
    });

    it("finalizarEjecucion guarda la marca seguida de los errores recibidos", async () => {
      const repo = crearRepositorioPuntuarPendientes(db);
      const id = await repo.iniciarEjecucion(new Date("2026-12-18T10:00:00Z"));
      const fin = new Date("2026-12-18T10:05:00Z");

      await repo.finalizarEjecucion(id, fin, "parcial", [
        { empresaId: 7, mensaje: "Sin conector para ats \"workable\"" },
      ]);

      const [fila] = await db.select().from(ejecuciones);
      expect(fila).toMatchObject({
        id,
        fin,
        resultado: "parcial",
        errores: [
          { empresaId: 0, mensaje: MARCA_PUNTUAR_PENDIENTES },
          { empresaId: 7, mensaje: 'Sin conector para ats "workable"' },
        ],
      });
    });

    it("finalizarEjecucion sin errores deja solo la marca", async () => {
      const repo = crearRepositorioPuntuarPendientes(db);
      const id = await repo.iniciarEjecucion(new Date("2026-12-18T10:00:00Z"));

      await repo.finalizarEjecucion(id, new Date("2026-12-18T10:01:00Z"), "ok", []);

      const [fila] = await db.select().from(ejecuciones);
      expect(fila?.errores).toEqual([{ empresaId: 0, mensaje: MARCA_PUNTUAR_PENDIENTES }]);
      expect(fila?.resultado).toBe("ok");
    });
  });

  describe("contarEjecucionesDesde", () => {
    it("no cuenta las ejecuciones marcadas, ni abiertas ni cerradas", async () => {
      const repo = crearRepositorioPuntuarPendientes(db);
      await repo.iniciarEjecucion(new Date("2026-12-18T10:00:00Z"));
      const cerrada = await repo.iniciarEjecucion(new Date("2026-12-18T11:00:00Z"));
      await repo.finalizarEjecucion(cerrada, new Date("2026-12-18T11:01:00Z"), "ok", []);

      await expect(contarEjecucionesDesde(db, new Date(0))).resolves.toBe(0);
    });

    it("si cuenta las pasadas normales, tengan o no errores", async () => {
      const repo = crearRepositorioPuntuarPendientes(db);
      await repo.iniciarEjecucion(new Date("2026-12-18T10:00:00Z"));
      await db.insert(ejecuciones).values([
        { inicio: new Date("2026-12-18T12:00:00Z") },
        {
          inicio: new Date("2026-12-18T13:00:00Z"),
          resultado: "parcial",
          errores: [{ empresaId: 3, mensaje: "[ERROR] Empresa 3: fallo" }],
        },
      ]);

      await expect(contarEjecucionesDesde(db, new Date(0))).resolves.toBe(2);
      await expect(
        contarEjecucionesDesde(db, new Date("2026-12-18T12:30:00Z")),
      ).resolves.toBe(1);
    });

    it("cuenta ok, parcial, error por otra causa y abiertas (fin null)", async () => {
      await db.insert(ejecuciones).values([
        { inicio: new Date("2026-12-18T08:00:00Z"), fin: new Date("2026-12-18T08:05:00Z"), resultado: "ok", errores: [] },
        {
          inicio: new Date("2026-12-18T09:00:00Z"),
          fin: new Date("2026-12-18T09:05:00Z"),
          resultado: "parcial",
          errores: [{ empresaId: 3, mensaje: "[ERROR] Empresa 3: fallo" }],
        },
        {
          inicio: new Date("2026-12-18T10:00:00Z"),
          fin: new Date("2026-12-18T10:01:00Z"),
          resultado: "error",
          errores: [{ empresaId: 4, mensaje: "[ERROR] Empresa 4: tiempo de espera agotado" }],
        },
        { inicio: new Date("2026-12-18T11:00:00Z"), fin: null, resultado: null, errores: [] },
      ]);

      await expect(contarEjecucionesDesde(db, new Date(0))).resolves.toBe(4);
    });

    it("por defecto no cuenta las interrumpidas por un reinicio", async () => {
      await db.insert(ejecuciones).values({ inicio: new Date("2026-12-18T08:00:00Z") });
      await cerrarEjecucionesHuerfanas(db, new Date("2026-12-18T08:30:00Z"));

      await expect(contarEjecucionesDesde(db, new Date(0))).resolves.toBe(0);
    });

    it("no cuenta una interrumpida que ya tenia errores, tampoco con incluirInterrumpidas en false", async () => {
      await db.insert(ejecuciones).values({
        inicio: new Date("2026-12-18T08:00:00Z"),
        resultado: "parcial",
        errores: [{ empresaId: 2, mensaje: "[ERROR] Empresa 2: fallo" }],
      });
      await cerrarEjecucionesHuerfanas(db, new Date("2026-12-18T08:30:00Z"));

      await expect(
        contarEjecucionesDesde(db, new Date(0), { incluirInterrumpidas: false }),
      ).resolves.toBe(0);
    });

    it("con incluirInterrumpidas cuenta las interrumpidas por un reinicio", async () => {
      await db.insert(ejecuciones).values([
        { inicio: new Date("2026-12-18T08:00:00Z"), fin: new Date("2026-12-18T08:05:00Z"), resultado: "ok", errores: [] },
        { inicio: new Date("2026-12-18T09:00:00Z") },
      ]);
      await cerrarEjecucionesHuerfanas(db, new Date("2026-12-18T09:30:00Z"));

      await expect(
        contarEjecucionesDesde(db, new Date(0), { incluirInterrumpidas: true }),
      ).resolves.toBe(2);
    });

    it("con incluirInterrumpidas respeta el filtro de fecha", async () => {
      await db.insert(ejecuciones).values({ inicio: new Date("2026-12-18T08:00:00Z") });
      await cerrarEjecucionesHuerfanas(db, new Date("2026-12-18T08:30:00Z"));

      await expect(
        contarEjecucionesDesde(db, new Date("2026-12-18T09:00:00Z"), { incluirInterrumpidas: true }),
      ).resolves.toBe(0);
    });

    it("las ejecuciones de puntuar pendientes nunca cuentan, ni interrumpidas ni con incluirInterrumpidas", async () => {
      const repo = crearRepositorioPuntuarPendientes(db);
      await repo.iniciarEjecucion(new Date("2026-12-18T10:00:00Z"));
      await cerrarEjecucionesHuerfanas(db, new Date("2026-12-18T10:30:00Z"));

      const [fila] = await db.select().from(ejecuciones);
      expect(fila?.errores).toEqual([
        { empresaId: 0, mensaje: MARCA_PUNTUAR_PENDIENTES },
        { empresaId: 0, mensaje: ERROR_EJECUCION_INTERRUMPIDA },
      ]);
      await expect(contarEjecucionesDesde(db, new Date(0))).resolves.toBe(0);
      await expect(
        contarEjecucionesDesde(db, new Date(0), { incluirInterrumpidas: true }),
      ).resolves.toBe(0);
    });
  });

  describe("listarEjecuciones", () => {
    it("marca cada fila como 'puntuacion' o 'pasada' y no muestra la marca en los errores", async () => {
      const repo = crearRepositorioPuntuarPendientes(db);

      await db.insert(ejecuciones).values({
        inicio: new Date("2026-12-18T10:00:00Z"),
        fin: new Date("2026-12-18T10:02:00Z"),
        resultado: "ok",
        errores: [{ empresaId: 0, mensaje: "[WARNING] Tope diario de llamadas alcanzado" }],
      });

      const conError = await repo.iniciarEjecucion(new Date("2026-12-18T11:00:00Z"));
      await repo.finalizarEjecucion(conError, new Date("2026-12-18T11:01:00Z"), "ok", [
        { empresaId: 0, mensaje: "[WARNING] Tope diario de llamadas alcanzado" },
      ]);

      const sinErrores = await repo.iniciarEjecucion(new Date("2026-12-18T12:00:00Z"));
      await repo.finalizarEjecucion(sinErrores, new Date("2026-12-18T12:01:00Z"), "ok", []);

      const filas = await listarEjecuciones(db);

      expect(filas.map((fila) => fila.tipo)).toEqual(["puntuacion", "puntuacion", "pasada"]);
      expect(filas[0]?.errores).toEqual([]);
      expect(filas[1]?.errores).toEqual([
        {
          empresaId: 0,
          empresaNombre: null,
          codigo: "tope_diario",
          esAviso: true,
          ocurrencias: 1,
        },
      ]);
      expect(filas[2]?.errores).toEqual([
        {
          empresaId: 0,
          empresaNombre: null,
          codigo: "tope_diario",
          esAviso: true,
          ocurrencias: 1,
        },
      ]);
      expect(JSON.stringify(filas)).not.toContain(MARCA_PUNTUAR_PENDIENTES);
    });
  });
});
