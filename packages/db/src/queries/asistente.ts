import { and, desc, eq, gt, gte, lt, lte, sql } from "drizzle-orm";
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

export interface ResolucionAccionAsistente {
  id: number;
  a: "ejecutada" | "fallida" | "obsoleta";
  resultado: string;
  valoresAnteriores?: unknown;
  ahora?: Date;
}

export interface CaducidadPropuestaAsistente {
  id: number;
  sesionId: string;
  ahora?: Date;
}

export interface ConsultaPropuestaPendiente {
  sesionId: string;
  ofertaId: number;
  tipo: TipoAccionAsistente;
  ahora?: Date;
}

/** Devuelve la accion con ese id o null si no existe. */
export async function obtenerAccion(db: Db, id: number): Promise<AsistenteAccion | null> {
  const [fila] = await db
    .select()
    .from(asistenteAcciones)
    .where(eq(asistenteAcciones.id, id))
    .limit(1);
  return fila ?? null;
}

/**
 * Cierra una accion `confirmada` como `ejecutada`, `fallida` u `obsoleta` en una unica
 * sentencia. Devuelve null si la accion no estaba confirmada, de modo que dos
 * resoluciones simultaneas dejan una sola.
 */
export async function resolverAccion(
  db: Db,
  { id, a, resultado, valoresAnteriores, ahora = new Date() }: ResolucionAccionAsistente,
): Promise<AsistenteAccion | null> {
  const [fila] = await db
    .update(asistenteAcciones)
    .set({
      estado: a,
      resultado,
      resueltaEn: ahora,
      ...(valoresAnteriores === undefined ? {} : { valoresAnteriores }),
    })
    .where(and(eq(asistenteAcciones.id, id), eq(asistenteAcciones.estado, "confirmada")))
    .returning();
  return fila ?? null;
}

/**
 * Pasa a `caducada` una propuesta vencida (caducaEn <= ahora) de esa sesion, en una unica
 * sentencia. Devuelve null si no cumple alguna condicion.
 */
export async function caducarPropuesta(
  db: Db,
  { id, sesionId, ahora = new Date() }: CaducidadPropuestaAsistente,
): Promise<AsistenteAccion | null> {
  const [fila] = await db
    .update(asistenteAcciones)
    .set({ estado: "caducada", resueltaEn: ahora })
    .where(
      and(
        eq(asistenteAcciones.id, id),
        eq(asistenteAcciones.sesionId, sesionId),
        eq(asistenteAcciones.estado, "propuesta"),
        lte(asistenteAcciones.caducaEn, ahora),
      ),
    )
    .returning();
  return fila ?? null;
}

/** Cuenta las propuestas de la sesion que siguen en estado `propuesta` y sin caducar. */
export async function contarPropuestasPendientes(
  db: Db,
  sesionId: string,
  ahora: Date = new Date(),
): Promise<number> {
  const [conteo] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(asistenteAcciones)
    .where(
      and(
        eq(asistenteAcciones.sesionId, sesionId),
        eq(asistenteAcciones.estado, "propuesta"),
        gt(asistenteAcciones.caducaEn, ahora),
      ),
    );
  return conteo?.total ?? 0;
}

/** Indica si la sesion tiene una propuesta pendiente (sin caducar) de ese tipo para esa oferta. */
export async function existePropuestaPendiente(
  db: Db,
  { sesionId, ofertaId, tipo, ahora = new Date() }: ConsultaPropuestaPendiente,
): Promise<boolean> {
  const [fila] = await db
    .select({ id: asistenteAcciones.id })
    .from(asistenteAcciones)
    .where(
      and(
        eq(asistenteAcciones.sesionId, sesionId),
        eq(asistenteAcciones.ofertaId, ofertaId),
        eq(asistenteAcciones.tipo, tipo),
        eq(asistenteAcciones.estado, "propuesta"),
        gt(asistenteAcciones.caducaEn, ahora),
      ),
    )
    .limit(1);
  return fila !== undefined;
}

/** Cuenta los recalculos ejecutados con resuelta_en igual o posterior a `desde`. */
export async function contarRecalculosDesde(db: Db, desde: Date): Promise<number> {
  const [conteo] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(asistenteAcciones)
    .where(
      and(
        eq(asistenteAcciones.tipo, "recalcular_puntuacion"),
        eq(asistenteAcciones.estado, "ejecutada"),
        gte(asistenteAcciones.resueltaEn, desde),
      ),
    );
  return conteo?.total ?? 0;
}

/**
 * Devuelve una accion `confirmada` a `propuesta` y limpia resuelta_en, en una unica sentencia.
 * Devuelve null si la accion no existe o no estaba confirmada.
 */
export async function devolverAPropuesta(db: Db, id: number): Promise<AsistenteAccion | null> {
  const [fila] = await db
    .update(asistenteAcciones)
    .set({ estado: "propuesta", resueltaEn: null })
    .where(and(eq(asistenteAcciones.id, id), eq(asistenteAcciones.estado, "confirmada")))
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
