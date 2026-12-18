import { createDb, type Db } from "@job-radar/db";

let conexion: Db | undefined;

// Conexion perezosa, reutilizada entre peticiones.
export function obtenerDb(): Db {
  if (!conexion) {
    const url = process.env.DATABASE_URL;
    if (!url) {
      throw new Error("[ERROR] DATABASE_URL no esta definida");
    }
    conexion = createDb(url).db;
  }
  return conexion;
}
