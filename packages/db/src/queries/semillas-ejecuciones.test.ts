import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openTestDb, truncateTables, type Db, type TestDb } from "../../tests/helpers";
import { ejecuciones, empresas } from "../schema";
import { insertarEmpresaSemilla } from "./empresas";
import { contarEjecucionesDesde } from "./pasada";

describe.skipIf(!process.env.TEST_DATABASE_URL)("semillas y conteo de ejecuciones", () => {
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

  describe("insertarEmpresaSemilla", () => {
    it("inserta una aprobada con ats y slug y devuelve true", async () => {
      const resultado = await insertarEmpresaSemilla(db, {
        nombre: "Acme",
        estado: "aprobada",
        ats: "greenhouse",
        atsSlug: "acme",
        urlEmpleo: "https://boards.greenhouse.io/acme",
      });

      expect(resultado).toBe(true);
      const filas = await db.select().from(empresas);
      expect(filas).toHaveLength(1);
      expect(filas[0]).toMatchObject({
        nombre: "Acme",
        estado: "aprobada",
        ats: "greenhouse",
        atsSlug: "acme",
        urlEmpleo: "https://boards.greenhouse.io/acme",
      });
    });

    it("inserta una candidata sin ats y devuelve true", async () => {
      const resultado = await insertarEmpresaSemilla(db, {
        nombre: "Sin Ats",
        estado: "candidata",
        ats: null,
        atsSlug: null,
        urlEmpleo: null,
      });

      expect(resultado).toBe(true);
      const filas = await db.select().from(empresas);
      expect(filas[0]).toMatchObject({ nombre: "Sin Ats", estado: "candidata", ats: null });
    });

    it("repetir el mismo ats y slug devuelve false y deja una sola fila", async () => {
      const datos = {
        nombre: "Acme",
        estado: "aprobada" as const,
        ats: "greenhouse",
        atsSlug: "acme",
        urlEmpleo: null,
      };

      const primera = await insertarEmpresaSemilla(db, datos);
      const segunda = await insertarEmpresaSemilla(db, { ...datos, nombre: "Acme Otra" });

      expect(primera).toBe(true);
      expect(segunda).toBe(false);
      const filas = await db.select().from(empresas);
      expect(filas).toHaveLength(1);
      expect(filas[0]?.nombre).toBe("Acme");
    });
  });

  describe("contarEjecucionesDesde", () => {
    it("devuelve 0 sin ejecuciones", async () => {
      await expect(contarEjecucionesDesde(db, new Date(0))).resolves.toBe(0);
    });

    it("cuenta solo las ejecuciones con inicio mayor o igual a desde", async () => {
      const desde = new Date("2026-12-17T23:00:00Z");
      await db.insert(ejecuciones).values([
        { inicio: new Date("2026-12-17T22:59:59Z") },
        { inicio: new Date("2026-12-17T23:00:00Z") },
        { inicio: new Date("2026-12-18T07:00:00Z") },
      ]);

      await expect(contarEjecucionesDesde(db, desde)).resolves.toBe(2);
      await expect(contarEjecucionesDesde(db, new Date(0))).resolves.toBe(3);
    });
  });
});
