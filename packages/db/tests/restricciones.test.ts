import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ejecuciones, empresas, envios, estadosOferta, ofertas, puntuaciones } from "../src/schema";
import {
  captureSqlState,
  insertarEmpresa,
  insertarOferta,
  openTestDb,
  truncateTables,
  type Db,
  type TestDb,
} from "./helpers";

// Codigos SQLSTATE de PostgreSQL que esperan los tests.
const UNIQUE_VIOLATION = "23505";
const CHECK_VIOLATION = "23514";
const INVALID_TEXT_REPRESENTATION = "22P02"; // valor fuera de un enum

describe.skipIf(!process.env.TEST_DATABASE_URL)("restricciones del esquema", () => {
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

  describe("empresas", () => {
    it("usa 'candidata' como estado por defecto", async () => {
      const id = await insertarEmpresa(db, { nombre: "Acme" });

      const [fila] = await db.select().from(empresas).where(eq(empresas.id, id));

      expect(fila?.estado).toBe("candidata");
    });

    it("rechaza un estado fuera del enum", async () => {
      const codigo = await captureSqlState(
        db.insert(empresas).values({ nombre: "Acme", estado: "inventado" as never }),
      );

      expect(codigo).toBe(INVALID_TEXT_REPRESENTATION);
    });

    it("rechaza dos empresas con el mismo (ats, atsSlug)", async () => {
      await insertarEmpresa(db, { nombre: "Acme", ats: "greenhouse", atsSlug: "acme" });

      const codigo = await captureSqlState(
        db
          .insert(empresas)
          .values({ nombre: "Acme duplicada", ats: "greenhouse", atsSlug: "acme" }),
      );

      expect(codigo).toBe(UNIQUE_VIOLATION);
    });

    it("permite el mismo atsSlug con otro ats", async () => {
      await insertarEmpresa(db, { nombre: "Acme", ats: "greenhouse", atsSlug: "acme" });

      await expect(
        insertarEmpresa(db, { nombre: "Acme Lever", ats: "lever", atsSlug: "acme" }),
      ).resolves.toEqual(expect.any(Number));
    });

    it("permite el mismo ats con otro atsSlug", async () => {
      await insertarEmpresa(db, { nombre: "Acme", ats: "greenhouse", atsSlug: "acme" });

      await expect(
        insertarEmpresa(db, { nombre: "Otra", ats: "greenhouse", atsSlug: "otra" }),
      ).resolves.toEqual(expect.any(Number));
    });
  });

  describe("ofertas", () => {
    it("rechaza una oferta duplicada en (ats, atsSlug, idExterno)", async () => {
      const empresaId = await insertarEmpresa(db);
      await insertarOferta(db, { empresaId, ats: "greenhouse", atsSlug: "acme", idExterno: "77" });

      const codigo = await captureSqlState(
        db
          .insert(ofertas)
          .values({
            empresaId,
            ats: "greenhouse",
            atsSlug: "acme",
            idExterno: "77",
            titulo: "Ingeniero backend",
            texto: "Duplicada",
            url: "https://example.com/ofertas/77",
          }),
      );

      expect(codigo).toBe(UNIQUE_VIOLATION);
    });

    it("acepta el mismo idExterno en otro ats", async () => {
      const empresaId = await insertarEmpresa(db);
      await insertarOferta(db, { empresaId, ats: "greenhouse", atsSlug: "acme", idExterno: "77" });

      await expect(
        insertarOferta(db, { empresaId, ats: "lever", atsSlug: "acme", idExterno: "77" }),
      ).resolves.toEqual(expect.any(Number));
    });

    it("acepta el mismo idExterno en otro atsSlug", async () => {
      const empresaId = await insertarEmpresa(db);
      await insertarOferta(db, { empresaId, ats: "greenhouse", atsSlug: "acme", idExterno: "77" });

      await expect(
        insertarOferta(db, { empresaId, ats: "greenhouse", atsSlug: "otra", idExterno: "77" }),
      ).resolves.toEqual(expect.any(Number));
    });
  });

  describe("puntuaciones", () => {
    it("acepta los bordes 0 y 100", async () => {
      const ofertaId = await insertarOferta(db, { empresaId: await insertarEmpresa(db) });

      await expect(
        db.insert(puntuaciones).values({ ofertaId, puntuacion: 0, motivo: "Minimo" }),
      ).resolves.toBeDefined();
      await expect(
        db.insert(puntuaciones).values({ ofertaId, puntuacion: 100, motivo: "Maximo" }),
      ).resolves.toBeDefined();
    });

    it("rechaza una puntuacion mayor que 100", async () => {
      const ofertaId = await insertarOferta(db, { empresaId: await insertarEmpresa(db) });

      const codigo = await captureSqlState(
        db.insert(puntuaciones).values({ ofertaId, puntuacion: 101, motivo: "Fuera de rango" }),
      );

      expect(codigo).toBe(CHECK_VIOLATION);
    });

    it("rechaza una puntuacion menor que 0", async () => {
      const ofertaId = await insertarOferta(db, { empresaId: await insertarEmpresa(db) });

      const codigo = await captureSqlState(
        db.insert(puntuaciones).values({ ofertaId, puntuacion: -1, motivo: "Fuera de rango" }),
      );

      expect(codigo).toBe(CHECK_VIOLATION);
    });
  });

  describe("estados_oferta", () => {
    it("usa 'nueva' como estado por defecto", async () => {
      const ofertaId = await insertarOferta(db, { empresaId: await insertarEmpresa(db) });

      await db.insert(estadosOferta).values({ ofertaId });
      const [fila] = await db
        .select()
        .from(estadosOferta)
        .where(eq(estadosOferta.ofertaId, ofertaId));

      expect(fila?.estado).toBe("nueva");
    });

    it("admite un unico estado por oferta", async () => {
      const ofertaId = await insertarOferta(db, { empresaId: await insertarEmpresa(db) });
      await db.insert(estadosOferta).values({ ofertaId });

      const codigo = await captureSqlState(db.insert(estadosOferta).values({ ofertaId }));

      expect(codigo).toBe(UNIQUE_VIOLATION);
    });

    it("rechaza un estado fuera del enum", async () => {
      const ofertaId = await insertarOferta(db, { empresaId: await insertarEmpresa(db) });

      const codigo = await captureSqlState(
        db.insert(estadosOferta).values({ ofertaId, estado: "archivada" as never }),
      );

      expect(codigo).toBe(INVALID_TEXT_REPRESENTATION);
    });
  });

  describe("ejecuciones", () => {
    it("usa lista vacia en errores y deja resultado y fin a null", async () => {
      await db.insert(ejecuciones).values({});

      const [fila] = await db.select().from(ejecuciones);

      expect(fila?.errores).toEqual([]);
      expect(fila?.resultado).toBeNull();
      expect(fila?.fin).toBeNull();
    });

    it("acepta un resultado del enum", async () => {
      await expect(
        db.insert(ejecuciones).values({ resultado: "parcial" }),
      ).resolves.toBeDefined();
    });

    it("rechaza un resultado fuera del enum", async () => {
      const codigo = await captureSqlState(
        db.insert(ejecuciones).values({ resultado: "desconocido" as never }),
      );

      expect(codigo).toBe(INVALID_TEXT_REPRESENTATION);
    });
  });

  describe("envios", () => {
    it("usa 'pendiente' como estado por defecto", async () => {
      const ofertaId = await insertarOferta(db, { empresaId: await insertarEmpresa(db) });

      const [fila] = await db
        .insert(envios)
        .values({
          ofertaId,
          destinatario: "rrhh@example.invalid",
          origenDestinatario: "oferta",
          asunto: "Candidatura",
        })
        .returning();

      expect(fila?.estado).toBe("pendiente");
    });

    it("rechaza un estado fuera del enum", async () => {
      const ofertaId = await insertarOferta(db, { empresaId: await insertarEmpresa(db) });

      const codigo = await captureSqlState(
        db.insert(envios).values({
          ofertaId,
          destinatario: "rrhh@example.invalid",
          origenDestinatario: "oferta",
          asunto: "Candidatura",
          estado: "cancelado" as never,
        }),
      );

      expect(codigo).toBe(INVALID_TEXT_REPRESENTATION);
    });

    it("rechaza un origenDestinatario fuera del enum", async () => {
      const ofertaId = await insertarOferta(db, { empresaId: await insertarEmpresa(db) });

      const codigo = await captureSqlState(
        db.insert(envios).values({
          ofertaId,
          destinatario: "rrhh@example.invalid",
          origenDestinatario: "scrapeado" as never,
          asunto: "Candidatura",
        }),
      );

      expect(codigo).toBe(INVALID_TEXT_REPRESENTATION);
    });

    it("rechaza cuando ofertaId y empresaId son ambos null", async () => {
      const codigo = await captureSqlState(
        db.insert(envios).values({
          destinatario: "rrhh@example.invalid",
          origenDestinatario: "manual",
          asunto: "Candidatura",
        }),
      );

      expect(codigo).toBe(CHECK_VIOLATION);
    });

    it("rechaza cuando ofertaId y empresaId estan ambos informados", async () => {
      const empresaId = await insertarEmpresa(db);
      const ofertaId = await insertarOferta(db, { empresaId });

      const codigo = await captureSqlState(
        db.insert(envios).values({
          ofertaId,
          empresaId,
          destinatario: "rrhh@example.invalid",
          origenDestinatario: "oferta",
          asunto: "Candidatura",
        }),
      );

      expect(codigo).toBe(CHECK_VIOLATION);
    });

    it.each(["RRHH@example.invalid", " rrhh@example.invalid", "rrhh@example.invalid ", ""])(
      "rechaza destinatario no normalizado o vacio (%s)",
      async (destinatario) => {
        const ofertaId = await insertarOferta(db, { empresaId: await insertarEmpresa(db) });

        const codigo = await captureSqlState(
          db.insert(envios).values({
            ofertaId,
            destinatario,
            origenDestinatario: "oferta",
            asunto: "Candidatura",
          }),
        );

        expect(codigo).toBe(CHECK_VIOLATION);
      },
    );

    it("rechaza duplicado (ofertaId, destinatario) pero permite otra oferta u otro destinatario", async () => {
      const empresaId = await insertarEmpresa(db);
      const oferta1 = await insertarOferta(db, { empresaId, idExterno: "1" });
      const oferta2 = await insertarOferta(db, { empresaId, idExterno: "2" });

      await db.insert(envios).values({
        ofertaId: oferta1,
        destinatario: "rrhh@example.invalid",
        origenDestinatario: "oferta",
        asunto: "Candidatura 1",
      });

      const codigo = await captureSqlState(
        db.insert(envios).values({
          ofertaId: oferta1,
          destinatario: "rrhh@example.invalid",
          origenDestinatario: "oferta",
          asunto: "Candidatura duplicada",
        }),
      );
      expect(codigo).toBe(UNIQUE_VIOLATION);

      await expect(
        db.insert(envios).values({
          ofertaId: oferta2,
          destinatario: "rrhh@example.invalid",
          origenDestinatario: "oferta",
          asunto: "Candidatura otra oferta",
        }),
      ).resolves.toBeDefined();

      await expect(
        db.insert(envios).values({
          ofertaId: oferta1,
          destinatario: "talento@example.invalid",
          origenDestinatario: "manual",
          asunto: "Candidatura otro correo",
        }),
      ).resolves.toBeDefined();
    });

    it("rechaza duplicado (empresaId, destinatario) pero permite otra empresa u otro destinatario", async () => {
      const empresa1 = await insertarEmpresa(db, { nombre: "Acme 1", ats: "greenhouse", atsSlug: "acme-1" });
      const empresa2 = await insertarEmpresa(db, { nombre: "Acme 2", ats: "greenhouse", atsSlug: "acme-2" });

      await db.insert(envios).values({
        empresaId: empresa1,
        destinatario: "contacto@example.invalid",
        origenDestinatario: "manual",
        asunto: "Candidatura espontanea",
      });

      const codigo = await captureSqlState(
        db.insert(envios).values({
          empresaId: empresa1,
          destinatario: "contacto@example.invalid",
          origenDestinatario: "manual",
          asunto: "Candidatura duplicada",
        }),
      );
      expect(codigo).toBe(UNIQUE_VIOLATION);

      await expect(
        db.insert(envios).values({
          empresaId: empresa2,
          destinatario: "contacto@example.invalid",
          origenDestinatario: "manual",
          asunto: "Otra empresa",
        }),
      ).resolves.toBeDefined();

      await expect(
        db.insert(envios).values({
          empresaId: empresa1,
          destinatario: "empleo@example.invalid",
          origenDestinatario: "manual",
          asunto: "Otro correo",
        }),
      ).resolves.toBeDefined();
    });
  });

  describe("borrado en cascada", () => {
    it("borrar una oferta borra sus puntuaciones, su estado y sus envios", async () => {
      const ofertaId = await insertarOferta(db, { empresaId: await insertarEmpresa(db) });
      await db.insert(puntuaciones).values({ ofertaId, puntuacion: 80, motivo: "Encaja" });
      await db.insert(estadosOferta).values({ ofertaId });
      await db.insert(envios).values({
        ofertaId,
        destinatario: "rrhh@example.invalid",
        origenDestinatario: "oferta",
        asunto: "Candidatura",
      });

      await db.delete(ofertas).where(eq(ofertas.id, ofertaId));

      const puntuacionesRestantes = await db
        .select()
        .from(puntuaciones)
        .where(eq(puntuaciones.ofertaId, ofertaId));
      const estadosRestantes = await db
        .select()
        .from(estadosOferta)
        .where(eq(estadosOferta.ofertaId, ofertaId));
      const enviosRestantes = await db
        .select()
        .from(envios)
        .where(eq(envios.ofertaId, ofertaId));

      expect(puntuacionesRestantes).toHaveLength(0);
      expect(estadosRestantes).toHaveLength(0);
      expect(enviosRestantes).toHaveLength(0);
    });

    it("borrar una empresa borra sus envios asociados", async () => {
      const empresaId = await insertarEmpresa(db);
      await db.insert(envios).values({
        empresaId,
        destinatario: "rrhh@example.invalid",
        origenDestinatario: "manual",
        asunto: "Candidatura",
      });

      await db.delete(empresas).where(eq(empresas.id, empresaId));

      const enviosRestantes = await db
        .select()
        .from(envios)
        .where(eq(envios.empresaId, empresaId));

      expect(enviosRestantes).toHaveLength(0);
    });
  });
});
