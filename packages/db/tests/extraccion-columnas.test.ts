import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ofertas } from "../src/schema";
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
const CHECK_VIOLATION = "23514";
const INVALID_TEXT_REPRESENTATION = "22P02"; // valor fuera de un enum

const ESTADOS_EXTRACCION = ["pendiente", "extraida", "descartada_previo", "fallida"] as const;

const INDICES_EXTRACCION = [
  "ofertas_estado_extraccion_idx",
  "ofertas_zona_ubicacion_idx",
  "ofertas_modalidad_idx",
  "ofertas_sueldo_max_idx",
] as const;

describe.skipIf(!process.env.TEST_DATABASE_URL)("columnas de extraccion en ofertas", () => {
  let base: TestDb;
  let db: Db;
  let empresaId: number;
  let secuencia = 0;

  beforeAll(async () => {
    base = await openTestDb();
    db = base.db;
  }, 60_000);

  beforeEach(async () => {
    await truncateTables(db);
    empresaId = await insertarEmpresa(db);
  });

  // Inserta una oferta con datos de extraccion y devuelve la fila leida de vuelta,
  // para comprobar que la columna guarda el valor (no solo que el insert no falla).
  const insertarYLeer = async (datos: Partial<typeof ofertas.$inferInsert>) => {
    secuencia += 1;
    const id = await insertarOferta(db, { empresaId, idExterno: `col-${secuencia}`, ...datos });
    const [fila] = await db.select().from(ofertas).where(eq(ofertas.id, id));
    return fila;
  };

  afterAll(async () => {
    await base.close();
  });

  describe("valores por defecto", () => {
    it("deja estadoExtraccion en null, extraccionIntentos en 0 y el resto de columnas nuevas en null", async () => {
      const id = await insertarOferta(db, { empresaId });

      const [fila] = await db.select().from(ofertas).where(eq(ofertas.id, id));

      expect(fila?.estadoExtraccion).toBeNull();
      expect(fila?.extraccionIntentos).toBe(0);
      expect(fila?.extraidaEn).toBeNull();
      expect(fila?.modeloExtraccion).toBeNull();
      expect(fila?.versionExtraccion).toBeNull();
      expect(fila?.zonaUbicacion).toBeNull();
      expect(fila?.ubicacionNormalizada).toBeNull();
      expect(fila?.modalidad).toBeNull();
      expect(fila?.sueldoMin).toBeNull();
      expect(fila?.sueldoMax).toBeNull();
      expect(fila?.sueldoMoneda).toBeNull();
      expect(fila?.sueldoPeriodo).toBeNull();
      expect(fila?.experienciaAnosMin).toBeNull();
      expect(fila?.experienciaAnosMax).toBeNull();
      expect(fila?.contrato).toBeNull();
      expect(fila?.idiomasExigidos).toBeNull();
      expect(fila?.requisitosObligatorios).toBeNull();
      expect(fila?.requisitosDeseables).toBeNull();
      expect(fila?.evidenciasExtraccion).toBeNull();
    });

    it("conserva una fila previa insertada solo con columnas antiguas, con estado_extraccion NULL", async () => {
      const resultado = await db.execute(sql`
        INSERT INTO ofertas (empresa_id, ats, ats_slug, id_externo, titulo, texto, url)
        VALUES (${empresaId}, 'greenhouse', 'acme', 'previa-1', 'Oferta previa', 'Texto previo', 'https://example.com/ofertas/previa-1')
        RETURNING id, estado_extraccion, extraccion_intentos
      `);

      const [fila] = resultado.rows as Array<{
        id: number;
        estado_extraccion: string | null;
        extraccion_intentos: number;
      }>;
      expect(fila?.estado_extraccion).toBeNull();
      expect(fila?.extraccion_intentos).toBe(0);
    });
  });

  describe("enum estado_extraccion_oferta", () => {
    it.each(ESTADOS_EXTRACCION)("acepta el valor '%s'", async (estado) => {
      const id = await insertarOferta(db, { empresaId, idExterno: estado, estadoExtraccion: estado });

      const [fila] = await db.select().from(ofertas).where(eq(ofertas.id, id));
      expect(fila?.estadoExtraccion).toBe(estado);
    });

    it("rechaza un valor fuera del enum", async () => {
      const codigo = await captureSqlState(
        insertarOferta(db, { empresaId, estadoExtraccion: "inventado" as never }),
      );

      expect(codigo).toBe(INVALID_TEXT_REPRESENTATION);
    });
  });

  describe("CHECK de zona_ubicacion", () => {
    it.each([
      "granada",
      "andalucia",
      "espana",
      "europa",
      "remoto_espana",
      "remoto_europa",
      "remoto_global",
      "fuera_de_europa",
      "remoto_fuera_de_europa",
    ])("acepta la zona '%s'", async (zona) => {
      const fila = await insertarYLeer({ zonaUbicacion: zona });

      expect(fila?.zonaUbicacion).toBe(zona);
    });

    it("rechaza una zona fuera de la lista", async () => {
      const codigo = await captureSqlState(
        insertarOferta(db, { empresaId, zonaUbicacion: "marte" }),
      );

      expect(codigo).toBe(CHECK_VIOLATION);
    });
  });

  describe("CHECK de modalidad", () => {
    it.each(["presencial", "hibrido", "remoto"])("acepta la modalidad '%s'", async (modalidad) => {
      const fila = await insertarYLeer({ modalidad });

      expect(fila?.modalidad).toBe(modalidad);
    });

    it("rechaza una modalidad fuera de la lista", async () => {
      const codigo = await captureSqlState(insertarOferta(db, { empresaId, modalidad: "mixto" }));

      expect(codigo).toBe(CHECK_VIOLATION);
    });
  });

  describe("sueldo", () => {
    it.each([0, -1])("rechaza sueldoMin = %i (debe ser > 0)", async (sueldoMin) => {
      const codigo = await captureSqlState(insertarOferta(db, { empresaId, sueldoMin }));

      expect(codigo).toBe(CHECK_VIOLATION);
    });

    it("rechaza sueldoMax menor que sueldoMin", async () => {
      const codigo = await captureSqlState(
        insertarOferta(db, { empresaId, sueldoMin: 50000, sueldoMax: 40000 }),
      );

      expect(codigo).toBe(CHECK_VIOLATION);
    });

    it("acepta sueldoMax igual a sueldoMin", async () => {
      const fila = await insertarYLeer({ sueldoMin: 50000, sueldoMax: 50000 });

      expect(fila).toMatchObject({ sueldoMin: 50000, sueldoMax: 50000 });
    });

    it("acepta sueldoMax sin sueldoMin", async () => {
      const fila = await insertarYLeer({ sueldoMin: null, sueldoMax: 40000 });

      expect(fila).toMatchObject({ sueldoMin: null, sueldoMax: 40000 });
    });

    it.each(["eur", "EURO", "EU"])("rechaza la moneda '%s' (ISO 4217 en mayusculas de 3 letras)", async (sueldoMoneda) => {
      const codigo = await captureSqlState(insertarOferta(db, { empresaId, sueldoMoneda }));

      expect(codigo).toBe(CHECK_VIOLATION);
    });

    it("acepta la moneda 'EUR'", async () => {
      const fila = await insertarYLeer({ sueldoMoneda: "EUR" });

      expect(fila?.sueldoMoneda).toBe("EUR");
    });

    it.each(["ano", "mes", "dia", "hora"])("acepta el periodo '%s'", async (sueldoPeriodo) => {
      const fila = await insertarYLeer({ sueldoPeriodo });

      expect(fila?.sueldoPeriodo).toBe(sueldoPeriodo);
    });

    it("rechaza un periodo fuera de la lista", async () => {
      const codigo = await captureSqlState(
        insertarOferta(db, { empresaId, sueldoPeriodo: "semana" }),
      );

      expect(codigo).toBe(CHECK_VIOLATION);
    });
  });

  describe("experiencia", () => {
    it.each([-1, 31])("rechaza experienciaAnosMin = %i (rango 0-30)", async (experienciaAnosMin) => {
      const codigo = await captureSqlState(insertarOferta(db, { empresaId, experienciaAnosMin }));

      expect(codigo).toBe(CHECK_VIOLATION);
    });

    it.each([0, 30])("acepta experienciaAnosMin = %i", async (experienciaAnosMin) => {
      const fila = await insertarYLeer({ experienciaAnosMin });

      expect(fila?.experienciaAnosMin).toBe(experienciaAnosMin);
    });

    it.each([-1, 31])("rechaza experienciaAnosMax = %i (rango 0-30)", async (experienciaAnosMax) => {
      const codigo = await captureSqlState(insertarOferta(db, { empresaId, experienciaAnosMax }));

      expect(codigo).toBe(CHECK_VIOLATION);
    });

    it("rechaza experienciaAnosMax menor que experienciaAnosMin", async () => {
      const codigo = await captureSqlState(
        insertarOferta(db, { empresaId, experienciaAnosMin: 5, experienciaAnosMax: 3 }),
      );

      expect(codigo).toBe(CHECK_VIOLATION);
    });

    it("acepta experienciaAnosMax mayor que experienciaAnosMin", async () => {
      const fila = await insertarYLeer({ experienciaAnosMin: 2, experienciaAnosMax: 4 });

      expect(fila).toMatchObject({ experienciaAnosMin: 2, experienciaAnosMax: 4 });
    });
  });

  describe("CHECK de contrato", () => {
    it.each(["indefinido", "temporal_con_opcion_a_indefinido", "temporal", "freelance"])(
      "acepta el contrato '%s'",
      async (contrato) => {
        const fila = await insertarYLeer({ contrato });

        expect(fila?.contrato).toBe(contrato);
      },
    );

    it("rechaza un contrato fuera de la lista", async () => {
      const codigo = await captureSqlState(insertarOferta(db, { empresaId, contrato: "becario" }));

      expect(codigo).toBe(CHECK_VIOLATION);
    });
  });

  describe("columnas jsonb", () => {
    it("guarda y devuelve idiomas, requisitos y evidencias", async () => {
      const idiomasExigidos = [{ idioma: "en", nivel: "avanzado", obligatorio: true }];
      const evidenciasExtraccion = { ubicacion: "Getafe", sueldo: null };
      const id = await insertarOferta(db, {
        empresaId,
        idiomasExigidos,
        requisitosObligatorios: ["a"],
        requisitosDeseables: [],
        evidenciasExtraccion,
      });

      const [fila] = await db.select().from(ofertas).where(eq(ofertas.id, id));

      expect(fila?.idiomasExigidos).toEqual(idiomasExigidos);
      expect(fila?.requisitosObligatorios).toEqual(["a"]);
      expect(fila?.requisitosDeseables).toEqual([]);
      expect(fila?.evidenciasExtraccion).toEqual(evidenciasExtraccion);
    });
  });

  describe("motivo_descarte", () => {
    it("es text nullable y queda en null en una oferta nueva", async () => {
      const columna = await db.execute(sql`
        SELECT data_type, is_nullable FROM information_schema.columns
        WHERE table_name = 'ofertas' AND column_name = 'motivo_descarte'
      `);
      expect(columna.rows).toEqual([{ data_type: "text", is_nullable: "YES" }]);

      const id = await insertarOferta(db, { empresaId });
      const [fila] = await db.select().from(ofertas).where(eq(ofertas.id, id));
      expect(fila?.motivoDescarte).toBeNull();
    });
  });

  describe("indices", () => {
    it("crea los indices de extraccion sobre ofertas", async () => {
      const resultado = await db.execute(sql`
        SELECT indexname FROM pg_indexes WHERE tablename = 'ofertas'
      `);

      const nombres = (resultado.rows as Array<{ indexname: string }>).map((fila) => fila.indexname);
      for (const indice of INDICES_EXTRACCION) {
        expect(nombres).toContain(indice);
      }
    });
  });

  describe("columnas existentes", () => {
    it("no cambian titulo, texto, ubicacion ni sueldo al guardar campos de extraccion", async () => {
      const id = await insertarOferta(db, {
        empresaId,
        titulo: "Ingeniero backend",
        texto: "Texto original de la oferta",
        ubicacion: "Madrid",
        sueldo: "40.000 EUR brutos",
      });

      await db
        .update(ofertas)
        .set({
          estadoExtraccion: "extraida",
          zonaUbicacion: "granada",
          modalidad: "hibrido",
          sueldoMin: 30000,
          sueldoMax: 40000,
          sueldoMoneda: "EUR",
          sueldoPeriodo: "ano",
          contrato: "indefinido",
        })
        .where(eq(ofertas.id, id));

      const [fila] = await db.select().from(ofertas).where(eq(ofertas.id, id));
      expect(fila?.titulo).toBe("Ingeniero backend");
      expect(fila?.texto).toBe("Texto original de la oferta");
      expect(fila?.ubicacion).toBe("Madrid");
      expect(fila?.sueldo).toBe("40.000 EUR brutos");
    });
  });
});
