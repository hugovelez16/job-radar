import { and, eq, ne, sql } from "drizzle-orm";
import type { Db } from "../client.js";
import {
  borradoresCandidatura,
  empresas,
  ofertas,
  type Borrador,
  type NuevoBorrador,
} from "../schema.js";

export interface DatosBorrador {
  ofertaId: number;
  destinatario: string;
  asunto: string;
  cuerpo: string;
}

export interface OfertaParaCandidatura {
  id: number;
  titulo: string;
  empresa: string;
  texto: string;
}

/**
 * Crea o reemplaza el borrador de la oferta (upsert por oferta_id). Deja el estado en
 * `pendiente`, esperando_edicion en false y mensaje_id en null. Cada reemplazo sube la
 * version en 1, para invalidar los botones emitidos antes. Si el borrador existente
 * ya esta `enviado` no toca la fila y devuelve null.
 */
export async function guardarBorrador(db: Db, datos: DatosBorrador): Promise<Borrador | null> {
  const valores: NuevoBorrador = {
    ofertaId: datos.ofertaId,
    destinatario: datos.destinatario,
    asunto: datos.asunto,
    cuerpo: datos.cuerpo,
  };
  const filas = await db
    .insert(borradoresCandidatura)
    .values(valores)
    .onConflictDoUpdate({
      target: borradoresCandidatura.ofertaId,
      set: {
        destinatario: datos.destinatario,
        asunto: datos.asunto,
        cuerpo: datos.cuerpo,
        estado: "pendiente",
        esperandoEdicion: false,
        mensajeId: null,
        version: sql`${borradoresCandidatura.version} + 1`,
        actualizadoEn: sql`now()`,
      },
      setWhere: ne(borradoresCandidatura.estado, "enviado"),
    })
    .returning();
  return filas[0] ?? null;
}

export async function obtenerBorrador(db: Db, ofertaId: number): Promise<Borrador | null> {
  const filas = await db
    .select()
    .from(borradoresCandidatura)
    .where(eq(borradoresCandidatura.ofertaId, ofertaId))
    .limit(1);
  return filas[0] ?? null;
}

export async function fijarMensajeBorrador(
  db: Db,
  ofertaId: number,
  mensajeId: number,
): Promise<void> {
  await db
    .update(borradoresCandidatura)
    .set({ mensajeId, actualizadoEn: sql`now()` })
    .where(eq(borradoresCandidatura.ofertaId, ofertaId));
}

/**
 * Reemplaza el cuerpo de un borrador pendiente, limpia esperando_edicion y sube la version
 * en 1 (invalida los botones emitidos antes de la edicion).
 */
export async function actualizarCuerpoBorrador(
  db: Db,
  ofertaId: number,
  cuerpo: string,
): Promise<boolean> {
  const filas = await db
    .update(borradoresCandidatura)
    .set({
      cuerpo,
      esperandoEdicion: false,
      version: sql`${borradoresCandidatura.version} + 1`,
      actualizadoEn: sql`now()`,
    })
    .where(
      and(
        eq(borradoresCandidatura.ofertaId, ofertaId),
        eq(borradoresCandidatura.estado, "pendiente"),
      ),
    )
    .returning({ id: borradoresCandidatura.id });
  return filas.length > 0;
}

/**
 * Marca un borrador pendiente como esperando edicion y deja en false el resto de
 * borradores. Si el borrador no esta pendiente no cambia nada.
 */
export async function marcarEsperandoEdicion(db: Db, ofertaId: number): Promise<boolean> {
  return db.transaction(async (tx) => {
    const filas = await tx
      .update(borradoresCandidatura)
      .set({ esperandoEdicion: true, actualizadoEn: sql`now()` })
      .where(
        and(
          eq(borradoresCandidatura.ofertaId, ofertaId),
          eq(borradoresCandidatura.estado, "pendiente"),
        ),
      )
      .returning({ id: borradoresCandidatura.id });
    if (filas.length === 0) return false;
    await tx
      .update(borradoresCandidatura)
      .set({ esperandoEdicion: false, actualizadoEn: sql`now()` })
      .where(
        and(
          ne(borradoresCandidatura.ofertaId, ofertaId),
          eq(borradoresCandidatura.esperandoEdicion, true),
        ),
      );
    return true;
  });
}

export async function obtenerBorradorEsperandoEdicion(db: Db): Promise<Borrador | null> {
  const filas = await db
    .select()
    .from(borradoresCandidatura)
    .where(
      and(
        eq(borradoresCandidatura.esperandoEdicion, true),
        eq(borradoresCandidatura.estado, "pendiente"),
      ),
    )
    .limit(1);
  return filas[0] ?? null;
}

/**
 * Consume la version de un boton de Enviar: si el borrador esta pendiente y su version es
 * `version`, la sube en 1 y devuelve la fila (cuerpo y asunto vigentes para el envio). En
 * cualquier otro caso devuelve null y no cambia la fila. Es un solo UPDATE, asi que dos
 * pulsaciones concurrentes con la misma version no ganan las dos.
 */
export async function consumirVersionBorrador(
  db: Db,
  ofertaId: number,
  version: number,
): Promise<Borrador | null> {
  const filas = await db
    .update(borradoresCandidatura)
    .set({ version: sql`${borradoresCandidatura.version} + 1`, actualizadoEn: sql`now()` })
    .where(
      and(
        eq(borradoresCandidatura.ofertaId, ofertaId),
        eq(borradoresCandidatura.estado, "pendiente"),
        eq(borradoresCandidatura.version, version),
      ),
    )
    .returning();
  return filas[0] ?? null;
}

/**
 * Sube la version de un borrador pendiente en 1 y devuelve la fila. Sirve para reemitir el
 * borrador con botones nuevos: los botones emitidos antes dejan de coincidir. Devuelve null
 * si no hay borrador pendiente.
 */
export async function renovarVersionBorrador(
  db: Db,
  ofertaId: number,
): Promise<Borrador | null> {
  const filas = await db
    .update(borradoresCandidatura)
    .set({ version: sql`${borradoresCandidatura.version} + 1`, actualizadoEn: sql`now()` })
    .where(
      and(
        eq(borradoresCandidatura.ofertaId, ofertaId),
        eq(borradoresCandidatura.estado, "pendiente"),
      ),
    )
    .returning();
  return filas[0] ?? null;
}

/** Pasa un borrador pendiente a descartado. */
export async function descartarBorrador(db: Db, ofertaId: number): Promise<boolean> {
  const filas = await db
    .update(borradoresCandidatura)
    .set({ estado: "descartado", esperandoEdicion: false, actualizadoEn: sql`now()` })
    .where(
      and(
        eq(borradoresCandidatura.ofertaId, ofertaId),
        eq(borradoresCandidatura.estado, "pendiente"),
      ),
    )
    .returning({ id: borradoresCandidatura.id });
  return filas.length > 0;
}

/** Pasa un borrador pendiente a enviado. */
export async function marcarBorradorEnviado(db: Db, ofertaId: number): Promise<boolean> {
  const filas = await db
    .update(borradoresCandidatura)
    .set({ estado: "enviado", esperandoEdicion: false, actualizadoEn: sql`now()` })
    .where(
      and(
        eq(borradoresCandidatura.ofertaId, ofertaId),
        eq(borradoresCandidatura.estado, "pendiente"),
      ),
    )
    .returning({ id: borradoresCandidatura.id });
  return filas.length > 0;
}

export async function obtenerOfertaParaCandidatura(
  db: Db,
  ofertaId: number,
): Promise<OfertaParaCandidatura | null> {
  const filas = await db
    .select({
      id: ofertas.id,
      titulo: ofertas.titulo,
      empresa: empresas.nombre,
      texto: ofertas.texto,
    })
    .from(ofertas)
    .innerJoin(empresas, eq(ofertas.empresaId, empresas.id))
    .where(eq(ofertas.id, ofertaId))
    .limit(1);
  return filas[0] ?? null;
}
