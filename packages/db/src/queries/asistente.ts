import { and, desc, eq, gt, gte, lt, sql } from "drizzle-orm";
import type { Db } from "../client.js";
import {
  asistenteAcciones,
  asistenteMensajes,
  type AsistenteAccion,
  type AsistenteMensaje,
  type NuevoAsistenteMensaje,
} from "../schema.js";

/** Minutos que una propuesta del asistente sigue siendo confirmable. */
export const MINUTOS_CADUCIDAD_PROPUESTA = 15;

export type TipoAccionAsistente = AsistenteAccion["tipo"];

export interface DatosPropuestaAsistente {
  sesionId: string;
  mensajeId?: number | null;
  tipo: TipoAccionAsistente;
  ofertaId: number | null;
  ofertaTitulo: string;
  parametros: unknown;
  estadoActual?: unknown;
  motivoModelo: string;
  ahora?: Date;
}

export interface TransicionPropuestaAsistente {
  id: number;
  sesionId: string;
  a: "confirmada" | "cancelada";
  ahora?: Date;
}

export interface PaginaAcciones {
  limite?: number;
  desplazamiento?: number;
}

/** Registra un mensaje del asistente o del usuario y devuelve la fila insertada. */
export async function registrarMensaje(
  db: Db,
  datos: NuevoAsistenteMensaje,
): Promise<AsistenteMensaje> {
  const [fila] = await db.insert(asistenteMensajes).values(datos).returning();
  if (!fila) {
    throw new Error("[ERROR] No se pudo registrar el mensaje del asistente");
  }
  return fila;
}

/** Cuenta las llamadas del asistente (rol `asistente`) creadas desde `desde`, sea cual sea su resultado. */
export async function contarLlamadasAsistenteDesde(db: Db, desde: Date): Promise<number> {
  const [conteo] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(asistenteMensajes)
    .where(and(eq(asistenteMensajes.rol, "asistente"), gte(asistenteMensajes.creadoEn, desde)));
  return conteo?.total ?? 0;
}

/** Crea una propuesta en estado `propuesta` que caduca a los 15 minutos de `ahora`. */
export async function crearPropuesta(
  db: Db,
  datos: DatosPropuestaAsistente,
): Promise<AsistenteAccion> {
  const ahora = datos.ahora ?? new Date();
  const caducaEn = new Date(ahora.getTime() + MINUTOS_CADUCIDAD_PROPUESTA * 60_000);

  const [fila] = await db
    .insert(asistenteAcciones)
    .values({
      sesionId: datos.sesionId,
      mensajeId: datos.mensajeId ?? null,
      tipo: datos.tipo,
      ofertaId: datos.ofertaId,
      ofertaTitulo: datos.ofertaTitulo,
      parametros: datos.parametros,
      estadoActual: datos.estadoActual ?? null,
      motivoModelo: datos.motivoModelo,
      estado: "propuesta",
      caducaEn,
    })
    .returning();
  if (!fila) {
    throw new Error("[ERROR] No se pudo crear la propuesta del asistente");
  }
  return fila;
}

/**
 * Pasa una propuesta de `propuesta` a `confirmada` o `cancelada` en una unica sentencia.
 * Solo transiciona si la sesion es la que la creo y no ha caducado; devuelve null si no
 * cumple, de modo que dos confirmaciones simultaneas dejan una sola transicion.
 */
export async function transicionarPropuesta(
  db: Db,
  { id, sesionId, a, ahora = new Date() }: TransicionPropuestaAsistente,
): Promise<AsistenteAccion | null> {
  const [fila] = await db
    .update(asistenteAcciones)
    .set({ estado: a, resueltaEn: ahora })
    .where(
      and(
        eq(asistenteAcciones.id, id),
        eq(asistenteAcciones.sesionId, sesionId),
        eq(asistenteAcciones.estado, "propuesta"),
        gt(asistenteAcciones.caducaEn, ahora),
      ),
    )
    .returning();
  return fila ?? null;
}

/** Lista las acciones del asistente, de la mas reciente a la mas antigua, con paginacion. */
export async function listarAccionesAsistente(
  db: Db,
  { limite = 50, desplazamiento = 0 }: PaginaAcciones = {},
): Promise<AsistenteAccion[]> {
  return db
    .select()
    .from(asistenteAcciones)
    .orderBy(desc(asistenteAcciones.creadaEn), desc(asistenteAcciones.id))
    .limit(limite)
    .offset(desplazamiento);
}

/** Borra los mensajes creados antes de `antesDe` y devuelve cuantos se borraron. */
export async function borrarMensajesAntiguos(db: Db, antesDe: Date): Promise<number> {
  const borrados = await db
    .delete(asistenteMensajes)
    .where(lt(asistenteMensajes.creadoEn, antesDe))
    .returning({ id: asistenteMensajes.id });
  return borrados.length;
}
