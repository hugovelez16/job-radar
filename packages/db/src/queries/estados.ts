import { eq } from "drizzle-orm";
import type { Db } from "../client.js";
import { estadosOferta, ofertas } from "../schema.js";

// Estados que el usuario puede asignar desde los botones de Telegram.
export type EstadoAccion = "interesa" | "aplicada" | "descartada";

/**
 * Asigna el estado a la oferta (crea o actualiza su fila en estados_oferta).
 * Devuelve false sin escribir nada si la oferta no existe.
 */
export async function actualizarEstadoOferta(
  db: Db,
  ofertaId: number,
  estado: EstadoAccion,
): Promise<boolean> {
  const [oferta] = await db
    .select({ id: ofertas.id })
    .from(ofertas)
    .where(eq(ofertas.id, ofertaId))
    .limit(1);
  if (!oferta) {
    return false;
  }

  await db
    .insert(estadosOferta)
    .values({ ofertaId, estado, actualizadoEn: new Date() })
    .onConflictDoUpdate({
      target: estadosOferta.ofertaId,
      set: { estado, actualizadoEn: new Date() },
    });
  return true;
}
