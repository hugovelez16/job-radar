import { and, asc, desc, eq, sql } from "drizzle-orm";
import type { Db } from "../client.js";
import { estadosOferta, ofertas } from "../schema.js";
import type { PendientePuntuar } from "./pasada.js";

// Oferta en estado 'nueva' con los campos que necesita la limpieza por reglas.
export interface OfertaLimpieza {
  id: number;
  empresaId: number;
  ats: string;
  atsSlug: string;
  idExterno: string;
  titulo: string;
  texto: string;
  ubicacion: string | null;
  sueldo: string | null;
  url: string;
  estadoExtraccion: typeof ofertas.$inferSelect.estadoExtraccion;
  experienciaAnosMin: number | null;
  nivelPuesto: string | null;
}

// Ofertas con estado 'nueva' (incluidas las desaparecidas), en orden de id.
export async function listarOfertasNuevasParaLimpieza(db: Db): Promise<OfertaLimpieza[]> {
  return db
    .select({
      id: ofertas.id,
      empresaId: ofertas.empresaId,
      ats: ofertas.ats,
      atsSlug: ofertas.atsSlug,
      idExterno: ofertas.idExterno,
      titulo: ofertas.titulo,
      texto: ofertas.texto,
      ubicacion: ofertas.ubicacion,
      sueldo: ofertas.sueldo,
      url: ofertas.url,
      estadoExtraccion: ofertas.estadoExtraccion,
      experienciaAnosMin: ofertas.experienciaAnosMin,
      nivelPuesto: ofertas.nivelPuesto,
    })
    .from(ofertas)
    .innerJoin(estadosOferta, eq(estadosOferta.ofertaId, ofertas.id))
    .where(eq(estadosOferta.estado, "nueva"))
    .orderBy(asc(ofertas.id));
}

// Rechaza una oferta por las reglas de limpieza. En una transaccion: inserta la puntuacion 0
// (sin modelo ni desglose) solo si la oferta no tiene ninguna y pasa el estado a
// 'rechazada_por_agente' solo si estaba 'nueva'. cambiada=true si el estado cambio.
export async function rechazarOfertaPorReglas(
  db: Db,
  ofertaId: number,
  motivo: string,
): Promise<{ cambiada: boolean }> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`
      INSERT INTO puntuaciones (oferta_id, puntuacion, motivo, modelo, desglose, resumen)
      SELECT ${ofertaId}::integer, 0, ${motivo}::text, NULL, NULL, NULL
      WHERE NOT EXISTS (
        SELECT 1 FROM puntuaciones WHERE oferta_id = ${ofertaId}::integer
      )
    `);

    const filas = await tx
      .update(estadosOferta)
      .set({ estado: "rechazada_por_agente", actualizadoEn: new Date() })
      .where(and(eq(estadosOferta.ofertaId, ofertaId), eq(estadosOferta.estado, "nueva")))
      .returning({ id: estadosOferta.id });

    return { cambiada: filas.length > 0 };
  });
}

// Ofertas nuevas, no desaparecidas y pendientes de extraer, de la mas reciente a la mas antigua.
export async function listarOfertasParaValorar(
  db: Db,
  limite: number,
): Promise<PendientePuntuar[]> {
  return db
    .select({
      id: ofertas.id,
      empresaId: ofertas.empresaId,
      ats: ofertas.ats,
      atsSlug: ofertas.atsSlug,
      idExterno: ofertas.idExterno,
      titulo: ofertas.titulo,
      texto: ofertas.texto,
      ubicacion: ofertas.ubicacion,
      sueldo: ofertas.sueldo,
      url: ofertas.url,
    })
    .from(ofertas)
    .innerJoin(estadosOferta, eq(estadosOferta.ofertaId, ofertas.id))
    .where(
      and(
        eq(estadosOferta.estado, "nueva"),
        eq(ofertas.desaparecida, false),
        eq(ofertas.estadoExtraccion, "pendiente"),
      ),
    )
    .orderBy(desc(ofertas.primeraVez), desc(ofertas.id))
    .limit(limite);
}
