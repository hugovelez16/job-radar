import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Db } from "../client.js";
import { empresas, estadosOferta, ofertas, type DesglosePuntuacion } from "../schema.js";

// Estados que el propietario fija a mano y que sirven para calibrar la puntuacion.
export const ESTADOS_CALIBRACION = ["interesa", "aplicada", "entrevista", "descartada"] as const;
export type EstadoCalibracion = (typeof ESTADOS_CALIBRACION)[number];

export interface OfertaCalibracion {
  id: number;
  titulo: string;
  empresa: string;
  // Puntuacion mas reciente de la oferta (0-100).
  puntuacion: number;
  // Desglose de esa misma puntuacion; null si la puntuacion no lo tiene.
  desglose: DesglosePuntuacion | null;
  estado: EstadoCalibracion;
  estadoActualizadoEn: Date;
}

// Puntuacion mas reciente de la oferta: por fecha descendente y, con la misma fecha, por id mayor.
const puntuacionReciente = sql<number>`(
  select p.puntuacion from puntuaciones p
  where p.oferta_id = ${ofertas.id}
  order by p.creada_en desc, p.id desc
  limit 1
)`;

const desgloseReciente = sql<DesglosePuntuacion | null>`(
  select p.desglose from puntuaciones p
  where p.oferta_id = ${ofertas.id}
  order by p.creada_en desc, p.id desc
  limit 1
)`;

// Ofertas con estado calibrable y al menos una puntuacion, excluyendo las descartadas por reglas
// (motivo_descarte no nulo). No devuelve texto de la oferta ni resumenes.
export async function listarOfertasCalibracion(db: Db): Promise<OfertaCalibracion[]> {
  const filas = await db
    .select({
      id: ofertas.id,
      titulo: ofertas.titulo,
      empresa: empresas.nombre,
      puntuacion: puntuacionReciente,
      desglose: desgloseReciente,
      estado: estadosOferta.estado,
      estadoActualizadoEn: estadosOferta.actualizadoEn,
    })
    .from(ofertas)
    .innerJoin(empresas, eq(empresas.id, ofertas.empresaId))
    .innerJoin(estadosOferta, eq(estadosOferta.ofertaId, ofertas.id))
    .where(
      and(
        isNull(ofertas.motivoDescarte),
        inArray(estadosOferta.estado, [...ESTADOS_CALIBRACION]),
        sql`exists (select 1 from puntuaciones p where p.oferta_id = ${ofertas.id})`,
      ),
    )
    .orderBy(asc(ofertas.id));

  return filas as OfertaCalibracion[];
}
