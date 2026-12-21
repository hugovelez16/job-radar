import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema.js";

// Las opciones se pasan al Pool (tiempos de espera, por ejemplo). Sin ellas, el comportamiento es el de siempre.
export function createDb(url: string, opciones: pg.PoolConfig = {}) {
  const pool = new pg.Pool({ ...opciones, connectionString: url });
  const db = drizzle(pool, { schema });
  return { db, pool };
}

export type Db = ReturnType<typeof createDb>["db"];

// Conexion o transaccion en curso: las consultas que lo aceptan sirven en ambos casos.
export type Ejecutor = Db | Parameters<Parameters<Db["transaction"]>[0]>[0];
