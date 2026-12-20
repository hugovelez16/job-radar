import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { listarOfertasNuevasParaLimpieza, listarOfertasParaValorar, rechazarOfertaPorReglas } from "../src/queries/limpieza";
import { estadosOferta, ofertas, puntuaciones } from "../src/schema";
import {
  insertarEmpresa,
  insertarOferta,
  insertarPuntuacion,
  openTestDb,
  truncateTables,
  type Db,
  type TestDb,
} from "./helpers";

type Estado = typeof estadosOferta.$inferInsert.estado;

describe.skipIf(!process.env.TEST_DATABASE_URL)("consultas de limpieza", () => {
  let base: TestDb;
  let db: Db;
  let empresaId: number;
  let contador = 0;

  beforeAll(async () => {
    base = await openTestDb();
    db = base.db;
  }, 60_000);

  beforeEach(async () => {
    await truncateTables(db);
    empresaId = await insertarEmpresa(db, { nombre: "Acme", estado: "aprobada" });
    contador = 0;
  });

  afterAll(async () => {
    await base.close();
  });

  async function crear(
    estado: Estado | null,
    datos: Partial<typeof ofertas.$inferInsert> = {},
  ): Promise<number> {
    contador += 1;
    const id = await insertarOferta(db, {
      empresaId,
      idExterno: `ext-${contador}`,
      url: `https://example.com/ofertas/${contador}`,
      ...datos,
    });
    if (estado !== null) {
      await db.insert(estadosOferta).values({ ofertaId: id, estado });
    }
    return id;
  }

  async function estadoDe(id: number): Promise<string | undefined> {
    const [fila] = await db
      .select({ estado: estadosOferta.estado })
      .from(estadosOferta)
      .where(eq(estadosOferta.ofertaId, id));
    return fila?.estado;
  }

  async function puntuacionesDe(id: number) {
    return db.select().from(puntuaciones).where(eq(puntuaciones.ofertaId, id));
  }

  describe("listarOfertasNuevasParaLimpieza", () => {
    it("devuelve solo las nuevas (incluidas desaparecidas) en orden de id", async () => {
      const a = await crear("nueva");
      const b = await crear("nueva", { desaparecida: true });
      await crear("interesa");
      await crear("aplicada");
      await crear("entrevista");
      await crear("descartada");
      await crear("rechazada_por_agente");
      const c = await crear("nueva");

      const resultado = await listarOfertasNuevasParaLimpieza(db);

      expect(resultado.map((o) => o.id)).toEqual([a, b, c]);
    });

    it("devuelve los campos de OfertaLimpieza", async () => {
      const id = await crear("nueva", {
        titulo: "Platform Engineer",
        texto: "Texto de prueba",
        ubicacion: null,
        sueldo: null,
      });

      const [fila] = await listarOfertasNuevasParaLimpieza(db);

      expect(fila).toMatchObject({
        id,
        empresaId,
        ats: "greenhouse",
        atsSlug: "acme",
        titulo: "Platform Engineer",
        texto: "Texto de prueba",
        ubicacion: null,
        sueldo: null,
      });
      expect(typeof fila?.idExterno).toBe("string");
      expect(typeof fila?.url).toBe("string");
    });

    it("sin ofertas devuelve una lista vacia", async () => {
      expect(await listarOfertasNuevasParaLimpieza(db)).toEqual([]);
    });
  });

  describe("rechazarOfertaPorReglas", () => {
    it("inserta la puntuacion 0 y pasa el estado a rechazada_por_agente", async () => {
      const id = await crear("nueva");

      const resultado = await rechazarOfertaPorReglas(db, id, "Motivo de limpieza");

      expect(resultado).toEqual({ cambiada: true });
      expect(await estadoDe(id)).toBe("rechazada_por_agente");
      const filas = await puntuacionesDe(id);
      expect(filas).toHaveLength(1);
      expect(filas[0]).toMatchObject({
        puntuacion: 0,
        motivo: "Motivo de limpieza",
        modelo: null,
        desglose: null,
      });
    });

    it("una segunda llamada no cambia nada ni duplica filas", async () => {
      const id = await crear("nueva");

      await rechazarOfertaPorReglas(db, id, "Motivo");
      const segunda = await rechazarOfertaPorReglas(db, id, "Motivo");

      expect(segunda).toEqual({ cambiada: false });
      expect(await puntuacionesDe(id)).toHaveLength(1);
      expect(await estadoDe(id)).toBe("rechazada_por_agente");
    });

    it("conserva la puntuacion previa y cambia el estado igualmente", async () => {
      const id = await crear("nueva");
      await insertarPuntuacion(db, { ofertaId: id, puntuacion: 42, motivo: "Motivo original" });

      const resultado = await rechazarOfertaPorReglas(db, id, "Motivo de limpieza");

      expect(resultado).toEqual({ cambiada: true });
      expect(await estadoDe(id)).toBe("rechazada_por_agente");
      const filas = await puntuacionesDe(id);
      expect(filas).toHaveLength(1);
      expect(filas[0]).toMatchObject({ puntuacion: 42, motivo: "Motivo original" });
    });

    it("no toca un estado asignado por el propietario", async () => {
      const id = await crear("interesa");

      const resultado = await rechazarOfertaPorReglas(db, id, "Motivo");

      expect(resultado).toEqual({ cambiada: false });
      expect(await estadoDe(id)).toBe("interesa");
    });
  });

  describe("listarOfertasParaValorar", () => {
    it("filtra por nueva, no desaparecida y extraccion pendiente", async () => {
      const valida = await crear("nueva", { estadoExtraccion: "pendiente" });
      await crear("nueva", { estadoExtraccion: "pendiente", desaparecida: true });
      await crear("nueva", { estadoExtraccion: null });
      await crear("interesa", { estadoExtraccion: "pendiente" });
      await crear("rechazada_por_agente", { estadoExtraccion: "pendiente" });

      const resultado = await listarOfertasParaValorar(db, 10);

      expect(resultado.map((o) => o.id)).toEqual([valida]);
    });

    it("ordena por primera_vez desc, id desc y respeta el limite", async () => {
      const antigua = await crear("nueva", {
        estadoExtraccion: "pendiente",
        primeraVez: new Date("2026-01-01T09:00:00Z"),
      });
      const recienteA = await crear("nueva", {
        estadoExtraccion: "pendiente",
        primeraVez: new Date("2026-03-01T09:00:00Z"),
      });
      const recienteB = await crear("nueva", {
        estadoExtraccion: "pendiente",
        primeraVez: new Date("2026-03-01T09:00:00Z"),
      });

      expect((await listarOfertasParaValorar(db, 10)).map((o) => o.id)).toEqual([
        recienteB,
        recienteA,
        antigua,
      ]);
      expect((await listarOfertasParaValorar(db, 2)).map((o) => o.id)).toEqual([
        recienteB,
        recienteA,
      ]);
    });
  });
});
