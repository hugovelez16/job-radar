import { count, gte, sql } from "drizzle-orm";
import type { Db } from "../client.js";
import { puntuaciones, type DesglosePuntuacion } from "../schema.js";

export interface NuevaPuntuacionOferta {
  ofertaId: number;
  puntuacion: number;
  motivo: string;
  modelo: string | null;
  // Opcional: las puntuaciones sin baremo (o anteriores) se guardan con desglose null.
  desglose?: DesglosePuntuacion | null;
}

// Numero de puntuaciones con creada_en igual o posterior a `desde`.
export async function contarPuntuacionesDesde(db: Db, desde: Date): Promise<number> {
  const [fila] = await db
    .select({ total: count() })
    .from(puntuaciones)
    .where(gte(puntuaciones.creadaEn, desde));

  return fila?.total ?? 0;
}

// Inserta la puntuacion solo si la oferta no tiene ninguna. En una sola sentencia,
// para que dos escrituras simultaneas no dupliquen la fila. creada=false si ya existia.
export async function guardarPuntuacion(
  db: Db,
  entrada: NuevaPuntuacionOferta,
): Promise<{ creada: boolean }> {
  const desglose =
    entrada.desglose === null || entrada.desglose === undefined
      ? null
      : JSON.stringify(entrada.desglose);

  const resultado = await db.execute<{ id: number }>(sql`
    INSERT INTO puntuaciones (oferta_id, puntuacion, motivo, modelo, desglose)
    SELECT ${entrada.ofertaId}::integer, ${entrada.puntuacion}::integer,
           ${entrada.motivo}::text, ${entrada.modelo}::text, ${desglose}::jsonb
    WHERE NOT EXISTS (
      SELECT 1 FROM puntuaciones WHERE oferta_id = ${entrada.ofertaId}::integer
    )
    RETURNING id
  `);

  return { creada: resultado.rows.length > 0 };
}
