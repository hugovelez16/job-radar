import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import {
  actualizarEstadoEmpresa,
  completarAts,
  insertarEmpresaCandidata,
  listarCandidatasDesde,
  listarEmpresasSinAts,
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

  describe("listarCandidatasDesde", () => {
    const DESDE = new Date("2026-01-10T00:00:00Z");

    it("devuelve solo las candidatas creadas desde la fecha recibida, con los campos del contrato", async () => {
      const idCandidata = await insertarEmpresa(base.db, {
        nombre: "Candidata Reciente",
        estado: "candidata",
        ats: "lever",
        atsSlug: "reciente",
        urlEmpleo: "https://jobs.lever.co/reciente",
        creadaEn: new Date("2026-02-01T00:00:00Z"),
      });

      const candidatas = await listarCandidatasDesde(base.db, DESDE);

      expect(candidatas).toEqual([
        {
          id: idCandidata,
          nombre: "Candidata Reciente",
          urlEmpleo: "https://jobs.lever.co/reciente",
          ats: "lever",
        },
      ]);
    });

    it("excluye las candidatas creadas antes de la fecha y las ya aprobadas o descartadas", async () => {
      await insertarEmpresa(base.db, {
        nombre: "Demasiado Antigua",
        estado: "candidata",
        atsSlug: "antigua",
        creadaEn: new Date("2025-12-31T23:59:59Z"),
      });
      await insertarEmpresa(base.db, {
        nombre: "Ya Aprobada",
        estado: "aprobada",
        creadaEn: new Date("2026-02-01T00:00:00Z"),
      });
      await insertarEmpresa(base.db, {
        nombre: "Ya Descartada",
        estado: "descartada",
        creadaEn: new Date("2026-02-01T00:00:00Z"),
      });

      await expect(listarCandidatasDesde(base.db, DESDE)).resolves.toEqual([]);
    });

    it("incluye la candidata creada exactamente en la fecha recibida", async () => {
      const idExacta = await insertarEmpresa(base.db, {
        nombre: "Justo En Fecha",
        estado: "candidata",
        creadaEn: DESDE,
      });

      const candidatas = await listarCandidatasDesde(base.db, DESDE);

      expect(candidatas.map((c) => c.id)).toEqual([idExacta]);
    });

    it("devuelve las candidatas ordenadas por id ascendente", async () => {
      const primera = await insertarEmpresa(base.db, {
        nombre: "Primera",
        estado: "candidata",
        atsSlug: "primera",
        creadaEn: new Date("2026-03-01T00:00:00Z"),
      });
      const segunda = await insertarEmpresa(base.db, {
        nombre: "Segunda",
        estado: "candidata",
        atsSlug: "segunda",
        creadaEn: new Date("2026-01-15T00:00:00Z"),
      });

      const candidatas = await listarCandidatasDesde(base.db, DESDE);

      expect(candidatas.map((c) => c.id)).toEqual([primera, segunda].sort((a, b) => a - b));
    });

    it("devuelve urlEmpleo y ats como null cuando la candidata no los tiene", async () => {
      await insertarEmpresa(base.db, {
        nombre: "Sin ATS",
        estado: "candidata",
        ats: null,
        atsSlug: null,
        urlEmpleo: null,
        creadaEn: new Date("2026-02-01T00:00:00Z"),
      });

      const [candidata] = await listarCandidatasDesde(base.db, DESDE);

      expect(candidata).toMatchObject({ nombre: "Sin ATS", urlEmpleo: null, ats: null });
    });

    it("devuelve una lista vacia cuando no hay candidatas", async () => {
      await expect(listarCandidatasDesde(base.db, DESDE)).resolves.toEqual([]);
    });
  });

  describe("actualizarEstadoEmpresa", () => {
    it("aprueba una candidata: devuelve true y cambia el estado a aprobada", async () => {
      const id = await insertarEmpresa(base.db, { nombre: "Por Aprobar", estado: "candidata" });

      const actualizada = await actualizarEstadoEmpresa(base.db, id, "aprobada");

      expect(actualizada).toBe(true);
      const [fila] = await base.db.select().from(empresas).where(eq(empresas.id, id));
      expect(fila?.estado).toBe("aprobada");
    });

    it("descarta una candidata: devuelve true y cambia el estado a descartada", async () => {
      const id = await insertarEmpresa(base.db, { nombre: "Por Descartar", estado: "candidata" });

      const actualizada = await actualizarEstadoEmpresa(base.db, id, "descartada");

      expect(actualizada).toBe(true);
      const [fila] = await base.db.select().from(empresas).where(eq(empresas.id, id));
      expect(fila?.estado).toBe("descartada");
    });

    it("una empresa inexistente devuelve false", async () => {
      const actualizada = await actualizarEstadoEmpresa(base.db, 999_999, "aprobada");

      expect(actualizada).toBe(false);
    });

    it("una empresa ya aprobada no cambia de estado y devuelve false", async () => {
      const id = await insertarEmpresa(base.db, { nombre: "Ya Aprobada", estado: "aprobada" });

      const actualizada = await actualizarEstadoEmpresa(base.db, id, "descartada");

      expect(actualizada).toBe(false);
      const [fila] = await base.db.select().from(empresas).where(eq(empresas.id, id));
      expect(fila?.estado).toBe("aprobada");
    });

    it("una empresa ya descartada no cambia de estado y devuelve false", async () => {
      const id = await insertarEmpresa(base.db, { nombre: "Ya Descartada", estado: "descartada" });

      const actualizada = await actualizarEstadoEmpresa(base.db, id, "aprobada");

      expect(actualizada).toBe(false);
      const [fila] = await base.db.select().from(empresas).where(eq(empresas.id, id));
      expect(fila?.estado).toBe("descartada");
    });

    it("no modifica otras empresas", async () => {
      const id = await insertarEmpresa(base.db, { nombre: "Objetivo", estado: "candidata" });
      const otra = await insertarEmpresa(base.db, {
        nombre: "Ajena",
        estado: "candidata",
        atsSlug: "ajena",
      });

      await actualizarEstadoEmpresa(base.db, id, "aprobada");

      const [fila] = await base.db.select().from(empresas).where(eq(empresas.id, otra));
      expect(fila?.estado).toBe("candidata");
    });
  });

  describe("listarEmpresasSinAts", () => {
    it("devuelve id, nombre y estado solo de las empresas con ats nulo", async () => {
      const idCandidata = await insertarEmpresa(base.db, {
        nombre: "Sin Ats Candidata",
        estado: "candidata",
        ats: null,
        atsSlug: null,
      });
      const idDescartada = await insertarEmpresa(base.db, {
        nombre: "Sin Ats Descartada",
        estado: "descartada",
        ats: null,
        atsSlug: null,
      });
      await insertarEmpresa(base.db, {
        nombre: "Con Ats",
        estado: "candidata",
        ats: "lever",
        atsSlug: "con-ats",
      });

      const filas = await listarEmpresasSinAts(base.db);

      expect(filas.sort((a, b) => a.id - b.id)).toEqual(
        [
          { id: idCandidata, nombre: "Sin Ats Candidata", estado: "candidata" },
          { id: idDescartada, nombre: "Sin Ats Descartada", estado: "descartada" },
        ].sort((a, b) => a.id - b.id),
      );
    });

    it("devuelve una lista vacia si todas las empresas tienen ATS", async () => {
      await insertarEmpresa(base.db, { nombre: "Con Ats", ats: "ashby", atsSlug: "con-ats" });

      await expect(listarEmpresasSinAts(base.db)).resolves.toEqual([]);
    });
  });

  describe("completarAts", () => {
    it("rellena ats, ats_slug y url_empleo de una fila sin ATS y devuelve true", async () => {
      const id = await insertarEmpresa(base.db, {
        nombre: "Sin Ats",
        estado: "candidata",
        ats: null,
        atsSlug: null,
        urlEmpleo: null,
      });

      const completada = await completarAts(base.db, id, {
        ats: "greenhouse",
        atsSlug: "sin-ats",
        urlEmpleo: "https://boards.greenhouse.io/sin-ats",
        estado: null,
      });

      expect(completada).toBe(true);
      const [fila] = await base.db.select().from(empresas).where(eq(empresas.id, id));
      expect(fila).toMatchObject({
        ats: "greenhouse",
        atsSlug: "sin-ats",
        urlEmpleo: "https://boards.greenhouse.io/sin-ats",
        estado: "candidata",
      });
    });

    it("con estado aprobada pasa una candidata a aprobada", async () => {
      const id = await insertarEmpresa(base.db, {
        nombre: "Candidata Sin Ats",
        estado: "candidata",
        ats: null,
        atsSlug: null,
      });

      const completada = await completarAts(base.db, id, {
        ats: "lever",
        atsSlug: "candidata-sin-ats",
        urlEmpleo: null,
        estado: "aprobada",
      });

      expect(completada).toBe(true);
      const [fila] = await base.db.select().from(empresas).where(eq(empresas.id, id));
      expect(fila).toMatchObject({ ats: "lever", atsSlug: "candidata-sin-ats", estado: "aprobada" });
    });

    it("con estado aprobada no cambia una empresa descartada", async () => {
      const id = await insertarEmpresa(base.db, {
        nombre: "Descartada Sin Ats",
        estado: "descartada",
        ats: null,
        atsSlug: null,
      });

      const completada = await completarAts(base.db, id, {
        ats: "lever",
        atsSlug: "descartada-sin-ats",
        urlEmpleo: null,
        estado: "aprobada",
      });

      expect(completada).toBe(true);
      const [fila] = await base.db.select().from(empresas).where(eq(empresas.id, id));
      expect(fila).toMatchObject({ ats: "lever", atsSlug: "descartada-sin-ats", estado: "descartada" });
    });

    it("una fila que ya tiene ATS devuelve false y no la modifica", async () => {
      const id = await insertarEmpresa(base.db, {
        nombre: "Con Ats Previo",
        estado: "candidata",
        ats: "lever",
        atsSlug: "previo",
        urlEmpleo: "https://jobs.lever.co/previo",
      });

      const completada = await completarAts(base.db, id, {
        ats: "greenhouse",
        atsSlug: "nuevo",
        urlEmpleo: "https://boards.greenhouse.io/nuevo",
        estado: "aprobada",
      });

      expect(completada).toBe(false);
      const [fila] = await base.db.select().from(empresas).where(eq(empresas.id, id));
      expect(fila).toMatchObject({
        ats: "lever",
        atsSlug: "previo",
        urlEmpleo: "https://jobs.lever.co/previo",
        estado: "candidata",
      });
    });

    it("ante conflicto unico ats+ats_slug con otra empresa devuelve false sin lanzar ni modificar", async () => {
      await insertarEmpresa(base.db, {
        nombre: "Ocupada",
        estado: "aprobada",
        ats: "lever",
        atsSlug: "ocupado",
      });
      const id = await insertarEmpresa(base.db, {
        nombre: "Sin Ats En Conflicto",
        estado: "candidata",
        ats: null,
        atsSlug: null,
        urlEmpleo: null,
      });

      const completada = await completarAts(base.db, id, {
        ats: "lever",
        atsSlug: "ocupado",
        urlEmpleo: "https://jobs.lever.co/ocupado",
        estado: "aprobada",
      });

      expect(completada).toBe(false);
      const [fila] = await base.db.select().from(empresas).where(eq(empresas.id, id));
      expect(fila).toMatchObject({ ats: null, atsSlug: null, urlEmpleo: null, estado: "candidata" });
    });
  });
});
