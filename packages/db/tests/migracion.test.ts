import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openTestDb, resetSchema, type TestDb } from "./helpers";

const TABLAS_ESPERADAS = [
  "ejecuciones",
  "empresas",
  "envios",
  "estados_oferta",
  "ofertas",
  "puntuaciones",
];

describe.skipIf(!process.env.TEST_DATABASE_URL)("migracion", () => {
  let base: TestDb;

  beforeAll(async () => {
    base = await openTestDb();
  }, 60_000);

  afterAll(async () => {
    await base.close();
  });

  it("se aplica sobre una base vacia sin errores", async () => {
    await expect(resetSchema(base.db)).resolves.toBeUndefined();
  });

  it("crea las 6 tablas del dominio en el esquema public", async () => {
    await resetSchema(base.db);

    const { rows } = await base.db.execute<{ table_name: string }>(sql`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name IN ('empresas', 'ofertas', 'puntuaciones', 'estados_oferta', 'ejecuciones', 'envios')
      ORDER BY table_name
    `);

    expect(rows.map((fila) => fila.table_name)).toEqual(TABLAS_ESPERADAS);
  });
});
