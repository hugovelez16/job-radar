import { count, gte } from "drizzle-orm";
import type { Db } from "../client.js";
import { puntuaciones } from "../schema.js";

// Numero de puntuaciones con creada_en igual o posterior a `desde`.
export async function contarPuntuacionesDesde(db: Db, desde: Date): Promise<number> {
  const [fila] = await db
    .select({ total: count() })
    .from(puntuaciones)
    .where(gte(puntuaciones.creadaEn, desde));

  return fila?.total ?? 0;
}
