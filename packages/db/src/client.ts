import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema.js";

export function createDb(url: string) {
  const pool = new pg.Pool({ connectionString: url });
  const db = drizzle(pool, { schema });
  return { db, pool };
}

export type Db = ReturnType<typeof createDb>["db"];

// Conexion o transaccion en curso: las consultas que lo aceptan sirven en ambos casos.
export type Ejecutor = Db | Parameters<Parameters<Db["transaction"]>[0]>[0];
