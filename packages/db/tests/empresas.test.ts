import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import {
  insertarEmpresaCandidata,
  listarNombresEmpresas,
} from "../src/queries/empresas.js";
import { empresas } from "../src/schema.js";
import {
  insertarEmpresa,
  openTestDb,
  truncateTables,
  type TestDb,
} from "./helpers";

describe.skipIf(!process.env.TEST_DATABASE_URL)("empresas", () => {
  let base: TestDb;

  beforeAll(async () => {
    base = await openTestDb();
  }, 60_000);

  beforeEach(async () => {
    await truncateTables(base.db);
  });

  afterAll(async () => {
    await base.close();
  });

  describe("insertarEmpresaCandidata", () => {
    it("inserta una empresa con ATS como candidata y devuelve true", async () => {
      const insertada = await insertarEmpresaCandidata(base.db, {
        nombre: "Nimbus Ejemplo",
        ats: "greenhouse",
        atsSlug: "nimbus",
        urlEmpleo: "https://boards.greenhouse.io/nimbus",
      });

      expect(insertada).toBe(true);
      const filas = await base.db.select().from(empresas);
      expect(filas).toHaveLength(1);
      expect(filas[0]).toMatchObject({
        nombre: "Nimbus Ejemplo",
        estado: "candidata",
        ats: "greenhouse",
        atsSlug: "nimbus",
        urlEmpleo: "https://boards.greenhouse.io/nimbus",
      });
    });

    it("con el mismo ats y ats_slug devuelve false y no crea una segunda fila", async () => {
      await insertarEmpresaCandidata(base.db, {
        nombre: "Nimbus Ejemplo",
        ats: "greenhouse",
        atsSlug: "nimbus",
        urlEmpleo: "https://boards.greenhouse.io/nimbus",
      });

      const repetida = await insertarEmpresaCandidata(base.db, {
        nombre: "Nimbus Ejemplo SL",
        ats: "greenhouse",
        atsSlug: "nimbus",
        urlEmpleo: "https://boards.greenhouse.io/nimbus",
      });

      expect(repetida).toBe(false);
      const filas = await base.db
        .select()
        .from(empresas)
        .where(eq(empresas.atsSlug, "nimbus"));
      expect(filas).toHaveLength(1);
      expect(filas[0]?.nombre).toBe("Nimbus Ejemplo");
    });

    it("inserta una empresa sin ATS (null, null) y devuelve true", async () => {
      const insertada = await insertarEmpresaCandidata(base.db, {
        nombre: "Cobalto Demo",
        ats: null,
        atsSlug: null,
        urlEmpleo: "https://example.com/empleo",
      });

      expect(insertada).toBe(true);
      const filas = await base.db.select().from(empresas);
      expect(filas).toHaveLength(1);
      expect(filas[0]).toMatchObject({
        nombre: "Cobalto Demo",
        estado: "candidata",
        ats: null,
        atsSlug: null,
      });
    });
  });

  describe("listarNombresEmpresas", () => {
    it("devuelve los nombres de todas las empresas, en cualquier estado", async () => {
      await insertarEmpresa(base.db, { nombre: "Aprobada SA", estado: "aprobada" });
      await insertarEmpresa(base.db, { nombre: "Descartada SL", estado: "descartada" });
      await insertarEmpresaCandidata(base.db, {
        nombre: "Candidata SA",
        ats: "lever",
        atsSlug: "candidata",
        urlEmpleo: "https://jobs.lever.co/candidata",
      });

      const nombres = await listarNombresEmpresas(base.db);

      expect(nombres.sort()).toEqual(["Aprobada SA", "Candidata SA", "Descartada SL"]);
    });

    it("devuelve una lista vacia cuando no hay empresas", async () => {
      await expect(listarNombresEmpresas(base.db)).resolves.toEqual([]);
    });
  });
});
