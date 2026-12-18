import { desc, eq, inArray } from "drizzle-orm";
import type { Db } from "../client.js";
import { empresas, estadosOferta, ofertas, type EstadoOferta } from "../schema.js";

export interface Candidatura {
  id: number;
  empresa: string;
  titulo: string;
  url: string;
  estado: EstadoOferta["estado"];
  notas: string | null;
  actualizadoEn: Date;
}

const ESTADOS_CANDIDATURA: readonly EstadoOferta["estado"][] = ["aplicada", "entrevista"];

/**
 * Ofertas con estado 'aplicada' o 'entrevista', incluidas las desaparecidas.
 * Orden: actualizadoEn desc, id desc.
 */
export async function listarCandidaturas(db: Db): Promise<Candidatura[]> {
  return db
    .select({
      id: ofertas.id,
      empresa: empresas.nombre,
      titulo: ofertas.titulo,
      url: ofertas.url,
      estado: estadosOferta.estado,
      notas: estadosOferta.notas,
      actualizadoEn: estadosOferta.actualizadoEn,
    })
    .from(ofertas)
    .innerJoin(estadosOferta, eq(estadosOferta.ofertaId, ofertas.id))
    .innerJoin(empresas, eq(empresas.id, ofertas.empresaId))
    .where(inArray(estadosOferta.estado, [...ESTADOS_CANDIDATURA]))
    .orderBy(desc(estadosOferta.actualizadoEn), desc(ofertas.id));
}
