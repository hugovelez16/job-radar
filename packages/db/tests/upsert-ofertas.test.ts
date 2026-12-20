import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { upsertOferta } from "../src/queries/ofertas";
import { ofertas } from "../src/schema";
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

describe.skipIf(!process.env.TEST_DATABASE_URL)("upsertOferta", () => {
  let base: TestDb;
  let db: Db;
  let empresaId: number;

  beforeAll(async () => {
    base = await openTestDb();
    db = base.db;
  }, 60_000);

  beforeEach(async () => {
    await truncateTables(db);
    empresaId = await insertarEmpresa(db, {
      nombre: "Acme",
      ats: "greenhouse",
      atsSlug: "acme",
    });
  });

  afterAll(async () => {
    await base.close();
  });

  function entradaBase(visto?: Date) {
    return {
      empresaId,
      ats: "greenhouse",
      atsSlug: "acme",
      idExterno: "4455",
      titulo: "Ingeniero backend",
      texto: "Node.js y PostgreSQL",
      ubicacion: "Madrid",
      sueldo: "45.000 EUR",
      url: "https://example.com/ofertas/4455",
      visto,
    };
  }

  async function leerOferta(id: number) {
    const [fila] = await db.select().from(ofertas).where(eq(ofertas.id, id));
    if (!fila) {
      throw new Error(`[ERROR] no existe la oferta ${id}`);
    }
    return fila;
  }

  async function contarOfertas(ats: string, atsSlug: string, idExterno: string): Promise<number> {
    const filas = await db
      .select({ id: ofertas.id })
      .from(ofertas)
      .where(
        and(eq(ofertas.ats, ats), eq(ofertas.atsSlug, atsSlug), eq(ofertas.idExterno, idExterno)),
      );
    return filas.length;
  }

  describe("alta", () => {
    it("crea la oferta y devuelve creada=true", async () => {
      const resultado = await upsertOferta(db, entradaBase(PRIMERA_PASADA));

      expect(resultado).toEqual({ id: expect.any(Number), creada: true });
    });

    it("guarda ultimaVez con el valor de visto y primeraVez informada", async () => {
      const { id } = await upsertOferta(db, entradaBase(PRIMERA_PASADA));

      const fila = await leerOferta(id);

      expect(fila.ultimaVez.getTime()).toBe(PRIMERA_PASADA.getTime());
      expect(fila.primeraVez).toBeInstanceOf(Date);
      expect(fila.desaparecida).toBe(false);
    });

    it("usa el instante actual como ultimaVez si no se pasa visto", async () => {
      const antes = Date.now();
      const { id } = await upsertOferta(db, entradaBase());
      const despues = Date.now();

      const fila = await leerOferta(id);

      expect(fila.ultimaVez.getTime()).toBeGreaterThanOrEqual(antes - 1000);
      expect(fila.ultimaVez.getTime()).toBeLessThanOrEqual(despues + 1000);
    });

    it("trata la misma oferta en otro ats como una oferta distinta", async () => {
      const primera = await upsertOferta(db, entradaBase(PRIMERA_PASADA));

      const otra = await upsertOferta(db, {
        ...entradaBase(PRIMERA_PASADA),
        ats: "lever",
      });

      expect(otra.creada).toBe(true);
      expect(otra.id).not.toBe(primera.id);
    });

    it("deja ubicacion y sueldo a null cuando no se informan", async () => {
      const { id } = await upsertOferta(db, {
        empresaId,
        ats: "greenhouse",
        atsSlug: "acme",
        idExterno: "9001",
        titulo: "Analista de datos",
        texto: "SQL y Python",
        url: "https://example.com/ofertas/9001",
        visto: PRIMERA_PASADA,
      });

      const fila = await leerOferta(id);

      expect(fila.ubicacion).toBeNull();
      expect(fila.sueldo).toBeNull();
    });
  });

  describe("re-visita de la misma oferta", () => {
    it("devuelve el mismo id con creada=false", async () => {
      const primera = await upsertOferta(db, entradaBase(PRIMERA_PASADA));

      const segunda = await upsertOferta(db, entradaBase(SEGUNDA_PASADA));

      expect(segunda).toEqual({ id: primera.id, creada: false });
    });

    it("no duplica filas aunque se repita varias veces", async () => {
      await upsertOferta(db, entradaBase(PRIMERA_PASADA));
      await upsertOferta(db, entradaBase(SEGUNDA_PASADA));
      await upsertOferta(db, entradaBase(SEGUNDA_PASADA));

      await expect(contarOfertas("greenhouse", "acme", "4455")).resolves.toBe(1);
    });

    it("avanza ultimaVez al valor de visto de la nueva pasada", async () => {
      const { id } = await upsertOferta(db, entradaBase(PRIMERA_PASADA));

      await upsertOferta(db, entradaBase(SEGUNDA_PASADA));

      const fila = await leerOferta(id);
      expect(fila.ultimaVez.getTime()).toBe(SEGUNDA_PASADA.getTime());
    });

    it("conserva primeraVez de la primera pasada", async () => {
      const { id } = await upsertOferta(db, entradaBase(PRIMERA_PASADA));
      const antes = await leerOferta(id);

      await upsertOferta(db, entradaBase(SEGUNDA_PASADA));

      const despues = await leerOferta(id);
      expect(despues.primeraVez.getTime()).toBe(antes.primeraVez.getTime());
    });

    it("pone desaparecida a false si la oferta vuelve a aparecer", async () => {
      const { id } = await upsertOferta(db, entradaBase(PRIMERA_PASADA));
      await db.update(ofertas).set({ desaparecida: true }).where(eq(ofertas.id, id));

      await upsertOferta(db, entradaBase(SEGUNDA_PASADA));

      const fila = await leerOferta(id);
      expect(fila.desaparecida).toBe(false);
    });

    it("actualiza titulo, texto, ubicacion, sueldo y url", async () => {
      const { id } = await upsertOferta(db, entradaBase(PRIMERA_PASADA));

      await upsertOferta(db, {
        ...entradaBase(SEGUNDA_PASADA),
        titulo: "Ingeniero backend senior",
        texto: "Node.js, PostgreSQL y Kubernetes",
        ubicacion: "Remoto",
        sueldo: "60.000 EUR",
        url: "https://example.com/ofertas/4455-v2",
      });

      const fila = await leerOferta(id);
      expect(fila.titulo).toBe("Ingeniero backend senior");
      expect(fila.texto).toBe("Node.js, PostgreSQL y Kubernetes");
      expect(fila.ubicacion).toBe("Remoto");
      expect(fila.sueldo).toBe("60.000 EUR");
      expect(fila.url).toBe("https://example.com/ofertas/4455-v2");
    });

    it("deja sueldo a null si la nueva pasada no lo informa", async () => {
      const { id } = await upsertOferta(db, entradaBase(PRIMERA_PASADA));

      await upsertOferta(db, {
        empresaId,
        ats: "greenhouse",
        atsSlug: "acme",
        idExterno: "4455",
        titulo: "Ingeniero backend",
        texto: "Node.js y PostgreSQL",
        url: "https://example.com/ofertas/4455",
        visto: SEGUNDA_PASADA,
      });

      const fila = await leerOferta(id);
      expect(fila.sueldo).toBeNull();
    });
  });

  describe("estadoExtraccionInicial", () => {
    it("en el alta fija estado_extraccion con el valor recibido", async () => {
      const { id } = await upsertOferta(db, {
        ...entradaBase(PRIMERA_PASADA),
        estadoExtraccionInicial: "pendiente",
      });

      const fila = await leerOferta(id);
      expect(fila.estadoExtraccion).toBe("pendiente");
    });

    it("en el alta sin estadoExtraccionInicial deja estado_extraccion a null", async () => {
      const { id } = await upsertOferta(db, entradaBase(PRIMERA_PASADA));

      const fila = await leerOferta(id);
      expect(fila.estadoExtraccion).toBeNull();
    });

    it("en una re-visita no cambia una extraccion ya hecha aunque se pase 'pendiente'", async () => {
      const { id } = await upsertOferta(db, entradaBase(PRIMERA_PASADA));
      await db.update(ofertas).set({ estadoExtraccion: "extraida" }).where(eq(ofertas.id, id));

      await upsertOferta(db, {
        ...entradaBase(SEGUNDA_PASADA),
        estadoExtraccionInicial: "pendiente",
      });

      const fila = await leerOferta(id);
      expect(fila.estadoExtraccion).toBe("extraida");
    });

    it("en una re-visita no asigna estado a una oferta que no lo tenia", async () => {
      const { id } = await upsertOferta(db, entradaBase(PRIMERA_PASADA));

      await upsertOferta(db, {
        ...entradaBase(SEGUNDA_PASADA),
        estadoExtraccionInicial: "pendiente",
      });

      const fila = await leerOferta(id);
      expect(fila.estadoExtraccion).toBeNull();
    });
  });
});
