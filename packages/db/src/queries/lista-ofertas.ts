import { and, eq, sql } from "drizzle-orm";
import type { Db } from "../client.js";
import { empresas, estadoOfertaEnum, estadosOferta, ofertas } from "../schema.js";

export type EstadoListaOferta = (typeof estadoOfertaEnum.enumValues)[number];

export interface FiltroListaOfertas {
  estado?: EstadoListaOferta;
}

export interface FilaListaOfertas {
  id: number;
  titulo: string;
  empresa: string;
  ubicacion: string | null;
  sueldo: string | null;
  puntuacion: number | null;
  estado: EstadoListaOferta;
}

// Puntuacion mas reciente de la oferta, o null si no tiene.
const puntuacionReciente = sql<number | null>`(
  select p.puntuacion from puntuaciones p
  where p.oferta_id = ${ofertas.id}
  order by p.creada_en desc, p.id desc
  limit 1
)`;

// Una oferta sin fila en estados_oferta cuenta como 'nueva'.
const estadoEfectivo = sql<EstadoListaOferta>`coalesce(${estadosOferta.estado}, 'nueva')`;

// Ofertas no desaparecidas, por puntuacion descendente (nulas al final) y luego id descendente.
export async function listarOfertas(
  db: Db,
  filtro: FiltroListaOfertas = {},
): Promise<FilaListaOfertas[]> {
  const condiciones = [eq(ofertas.desaparecida, false)];
  if (filtro.estado) {
    condiciones.push(sql`${estadoEfectivo} = ${filtro.estado}`);
  }

  return db
    .select({
      id: ofertas.id,
      titulo: ofertas.titulo,
      empresa: empresas.nombre,
      ubicacion: ofertas.ubicacion,
      sueldo: ofertas.sueldo,
      puntuacion: puntuacionReciente,
      estado: estadoEfectivo,
    })
    .from(ofertas)
    .innerJoin(empresas, eq(empresas.id, ofertas.empresaId))
    .leftJoin(estadosOferta, eq(estadosOferta.ofertaId, ofertas.id))
    .where(and(...condiciones))
    .orderBy(sql`${puntuacionReciente} desc nulls last`, sql`${ofertas.id} desc`);
}
