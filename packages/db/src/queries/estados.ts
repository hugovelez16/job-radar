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

// Estados que el asistente puede asignar tras la confirmacion del propietario.
// `aplicada` y `entrevista` quedan fuera: reflejan acciones reales del usuario.
export const ESTADOS_ASISTENTE = ["nueva", "interesa", "descartada"] as const;
export type EstadoAsistente = (typeof ESTADOS_ASISTENTE)[number];

/**
 * Asigna el estado a la oferta desde una accion confirmada del asistente.
 * Devuelve false sin escribir nada si la oferta no existe y lanza si el estado
 * no esta en ESTADOS_ASISTENTE. Nunca modifica las notas existentes.
 */
export async function cambiarEstadoDesdeAsistente(
  db: Db,
  ofertaId: number,
  estado: EstadoAsistente,
): Promise<boolean> {
  if (!(ESTADOS_ASISTENTE as readonly string[]).includes(estado)) {
    throw new Error("[ERROR] Estado no permitido para el asistente");
  }

  const [oferta] = await db
    .select({ id: ofertas.id })
    .from(ofertas)
    .where(eq(ofertas.id, ofertaId))
    .limit(1);
  if (!oferta) {
    return false;
  }

  const ahora = new Date();
  await db
    .insert(estadosOferta)
    .values({ ofertaId, estado, actualizadoEn: ahora })
    .onConflictDoUpdate({
      target: estadosOferta.ofertaId,
      set: { estado, actualizadoEn: ahora },
    });
  return true;
}
