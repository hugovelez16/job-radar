import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { createDb } from "../src/client";
import { empresas, ofertas, puntuaciones } from "../src/schema";

export type Db = Awaited<ReturnType<typeof createDb>>["db"];

export interface TestDb {
  db: Db;
  close: () => Promise<void>;
}

const MIGRATIONS_FOLDER = fileURLToPath(new URL("../drizzle", import.meta.url));

// Clave del bloqueo consultivo de PostgreSQL. Vitest ejecuta los ficheros en
// paralelo y todos comparten TEST_DATABASE_URL; el bloqueo serializa los
// ficheros que reinician el esquema para que no se pisen entre si.
const LOCK_KEY = 42_423_001;

function getTestDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error("[ERROR] TEST_DATABASE_URL no esta definida");
  }
  return url;
}

// Reinicia el esquema public y drizzle y aplica todas las migraciones.
export async function resetSchema(db: Db): Promise<void> {
  await db.execute(sql`DROP SCHEMA IF EXISTS drizzle CASCADE`);
  await db.execute(sql`DROP SCHEMA IF EXISTS public CASCADE`);
  await db.execute(sql`CREATE SCHEMA public`);
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
}

// Abre la base de prueba (nunca la de desarrollo), toma el bloqueo y deja el
// esquema recien migrado. Llamar en beforeAll y cerrar en afterAll.
export async function openTestDb(): Promise<TestDb> {
  const url = getTestDatabaseUrl();
  const lockClient = new pg.Client({ connectionString: url });
  await lockClient.connect();
  await lockClient.query("SELECT pg_advisory_lock($1)", [LOCK_KEY]);

  const { db, pool } = createDb(url);
  try {
    await resetSchema(db);
  } catch (error) {
    await pool.end();
    await lockClient.end();
    throw error;
  }

  return {
    db,
    close: async () => {
      await pool.end();
      // Cerrar la sesion libera el bloqueo consultivo de sesion.
      await lockClient.end();
    },
  };
}

// Vacia todas las tablas del dominio y reinicia las secuencias de identidad.
export async function truncateTables(db: Db): Promise<void> {
  await db.execute(
    sql`TRUNCATE TABLE empresas, ofertas, puntuaciones, estados_oferta, ejecuciones, envios, asistente_acciones, asistente_mensajes, incidencias_eventos, incidencias, ajustes, consumo_claude RESTART IDENTITY CASCADE`,
  );
}

export async function insertarEmpresa(
  db: Db,
  datos: Partial<typeof empresas.$inferInsert> = {},
): Promise<number> {
  const [fila] = await db
    .insert(empresas)
    .values({ nombre: "Empresa de prueba", ...datos })
    .returning({ id: empresas.id });
  if (!fila) {
    throw new Error("[ERROR] insertarEmpresa no devolvio ninguna fila");
  }
  return fila.id;
}

export async function insertarOferta(
  db: Db,
  datos: Partial<typeof ofertas.$inferInsert> & { empresaId: number },
): Promise<number> {
  const [fila] = await db
    .insert(ofertas)
    .values({
      ats: "greenhouse",
      atsSlug: "acme",
      idExterno: "1",
      titulo: "Ingeniero backend",
      texto: "Descripcion de prueba",
      url: "https://example.com/ofertas/1",
      ...datos,
    })
    .returning({ id: ofertas.id });
  if (!fila) {
    throw new Error("[ERROR] insertarOferta no devolvio ninguna fila");
  }
  return fila.id;
}

export async function insertarPuntuacion(
  db: Db,
  datos: Partial<typeof puntuaciones.$inferInsert> & { ofertaId: number },
): Promise<number> {
  const [fila] = await db
    .insert(puntuaciones)
    .values({ puntuacion: 50, motivo: "Motivo de prueba", ...datos })
    .returning({ id: puntuaciones.id });
  if (!fila) {
    throw new Error("[ERROR] insertarPuntuacion no devolvio ninguna fila");
  }
  return fila.id;
}

// Devuelve el SQLSTATE del error lanzado por la operacion (p. ej. "23505").
// Drizzle envuelve el error de pg en `cause`, por eso se recorre la cadena.
export async function captureSqlState(operacion: PromiseLike<unknown>): Promise<string> {
  try {
    await operacion;
  } catch (error) {
    return extractSqlState(error);
  }
  throw new Error("[ERROR] la operacion debia fallar y termino correctamente");
}

function extractSqlState(error: unknown): string {
  let actual: unknown = error;
  for (let nivel = 0; nivel < 5 && actual instanceof Object; nivel++) {
    const code = (actual as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) {
      return code;
    }
    actual = (actual as { cause?: unknown }).cause;
  }
  throw new Error(`[ERROR] el error no tiene codigo SQLSTATE: ${String(error)}`);
}
