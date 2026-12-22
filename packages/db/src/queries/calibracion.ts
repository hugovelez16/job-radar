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
  // Nota libre del propietario sin la marca de CV; null si queda vacia.
  nota: string | null;
}

// Limite de la nota en puntos de codigo (no en unidades de codigo UTF-16).
export const MAX_NOTA_CALIBRACION = 500;

// Primera linea de la nota cuando la web registra la fecha de envio del CV.
const PATRON_MARCA_CV = /^CV enviado: \d{4}-\d{2}-\d{2}(\r?\n|$)/;

function limpiarNota(notas: string | null): string | null {
  if (notas === null) {
    return null;
  }
  const texto = notas.replace(PATRON_MARCA_CV, "").trim();
  if (texto === "") {
    return null;
  }
  return Array.from(texto).slice(0, MAX_NOTA_CALIBRACION).join("");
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
      notas: estadosOferta.notas,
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

  return filas.map(({ notas, ...oferta }) => ({
    ...oferta,
    nota: limpiarNota(notas),
  })) as OfertaCalibracion[];
}
