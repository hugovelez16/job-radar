import { and, asc, eq, gte } from "drizzle-orm";
import type { Db } from "../client.js";
import { empresas, ofertas } from "../schema.js";

export interface OfertaNueva {
  id: number;
  titulo: string;
  empresa: string;
  ubicacion: string | null;
  sueldo: string | null;
}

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
    })
    .from(ofertas)
    .innerJoin(empresas, eq(ofertas.empresaId, empresas.id))
    .where(and(gte(ofertas.primeraVez, desde), eq(ofertas.desaparecida, false)))
    .orderBy(asc(empresas.nombre), asc(ofertas.titulo));
}
