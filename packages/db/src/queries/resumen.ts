import { and, asc, eq, gte, sql } from "drizzle-orm";
import type { Db } from "../client.js";
import { empresas, ofertas, puntuaciones } from "../schema.js";

export interface OfertaNueva {
  id: number;
  titulo: string;
  empresa: string;
  ubicacion: string | null;
  sueldo: string | null;
  // Puntuacion mas reciente (creadaEn desc, id desc) o null si no tiene ninguna.
  puntuacion: number | null;
}

// Ultima puntuacion de la oferta de la fila externa. Subconsulta escalar: devuelve NULL
// cuando la oferta no tiene puntuaciones.
const ultimaPuntuacion = sql<number | null>`(select ${puntuaciones.puntuacion} from ${puntuaciones} where ${puntuaciones.ofertaId} = ${ofertas.id} order by ${puntuaciones.creadaEn} desc, ${puntuaciones.id} desc limit 1)`;

// Ofertas vigentes cuya primera aparicion es igual o posterior a `desde`,
// ordenadas por nombre de empresa y titulo.
export async function listarOfertasNuevasDesde(db: Db, desde: Date): Promise<OfertaNueva[]> {
  return db
    .select({
      id: ofertas.id,
      titulo: ofertas.titulo,
      empresa: empresas.nombre,
      ubicacion: ofertas.ubicacion,
      sueldo: ofertas.sueldo,
      puntuacion: ultimaPuntuacion,
    })
    .from(ofertas)
    .innerJoin(empresas, eq(ofertas.empresaId, empresas.id))
    .where(and(gte(ofertas.primeraVez, desde), eq(ofertas.desaparecida, false)))
    .orderBy(asc(empresas.nombre), asc(ofertas.titulo));
}
