import { count, gte, sql } from "drizzle-orm";
import type { Db, Ejecutor } from "../client.js";
import { estadosOferta, puntuaciones, type DesglosePuntuacion } from "../schema.js";

export interface NuevaPuntuacionOferta {
  ofertaId: number;
  puntuacion: number;
  motivo: string;
  modelo: string | null;
  // Opcional: las puntuaciones sin baremo (o anteriores) se guardan con desglose null.
  desglose?: DesglosePuntuacion | null;
  // Opcional: resumen de la oferta redactado por el agente. Sin valor se guarda null.
  resumen?: string | null;
  // Opcional: el agente descarta la oferta. Solo cambia el estado si la puntuacion se inserta
  // y la oferta esta en 'nueva' o sin fila de estado; un estado asignado por el usuario se respeta.
  rechazada?: boolean;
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
// Con rechazada=true y solo si la puntuacion se inserta, marca el estado en la misma transaccion.
export async function guardarPuntuacion(
  db: Ejecutor,
  entrada: NuevaPuntuacionOferta,
): Promise<{ creada: boolean }> {
  const desglose =
    entrada.desglose === null || entrada.desglose === undefined
      ? null
      : JSON.stringify(entrada.desglose);
  const resumen = entrada.resumen ?? null;

  return db.transaction(async (tx) => {
    const resultado = await tx.execute<{ id: number }>(sql`
      INSERT INTO puntuaciones (oferta_id, puntuacion, motivo, modelo, desglose, resumen)
      SELECT ${entrada.ofertaId}::integer, ${entrada.puntuacion}::integer,
             ${entrada.motivo}::text, ${entrada.modelo}::text, ${desglose}::jsonb,
             ${resumen}::text
      WHERE NOT EXISTS (
        SELECT 1 FROM puntuaciones WHERE oferta_id = ${entrada.ofertaId}::integer
      )
      RETURNING id
    `);

    const creada = resultado.rows.length > 0;

    if (creada && entrada.rechazada === true) {
      // Crea la fila si falta; si existe, solo cambia un estado 'nueva'.
      await tx
        .insert(estadosOferta)
        .values({ ofertaId: entrada.ofertaId, estado: "rechazada_por_agente" })
        .onConflictDoUpdate({
          target: estadosOferta.ofertaId,
          set: { estado: "rechazada_por_agente", actualizadoEn: new Date() },
          setWhere: sql`${estadosOferta.estado} = 'nueva'`,
        });
    }

    return { creada };
  });
}
