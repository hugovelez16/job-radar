import { and, count, eq, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "../client.js";
import {
  detectarModalidad,
  type ModalidadFiltrable,
  type ModalidadOferta,
} from "../modalidad.js";
import { empresas, estadoOfertaEnum, estadosOferta, ofertas } from "../schema.js";

export type EstadoListaOferta = (typeof estadoOfertaEnum.enumValues)[number];

export const LIMITE_OFERTAS_POR_DEFECTO = 50;
export const LIMITE_OFERTAS_MAXIMO = 200;

export interface FiltroListaOfertas {
  estado?: EstadoListaOferta;
  incluirDescartadas?: boolean;
  busqueda?: string;
  modalidad?: ModalidadFiltrable;
  limite?: number;
  desplazamiento?: number;
}

export interface FilaListaOfertas {
  id: number;
  titulo: string;
  empresa: string;
  ubicacion: string | null;
  sueldo: string | null;
  puntuacion: number | null;
  estado: EstadoListaOferta;
  modalidad: ModalidadOferta;
  // Resumen de la puntuacion mas reciente; null si no hay puntuacion o no tiene resumen.
  resumen: string | null;
}

// Puntuacion mas reciente de la oferta, o null si no tiene.
const puntuacionReciente = sql<number | null>`(
  select p.puntuacion from puntuaciones p
  where p.oferta_id = ${ofertas.id}
  order by p.creada_en desc, p.id desc
  limit 1
)`;

// Resumen de la puntuacion mas reciente de la oferta, o null si no tiene.
const resumenReciente = sql<string | null>`(
  select p.resumen from puntuaciones p
  where p.oferta_id = ${ofertas.id}
  order by p.creada_en desc, p.id desc
  limit 1
)`;

// Una oferta sin fila en estados_oferta cuenta como 'nueva'.
const estadoEfectivo = sql<EstadoListaOferta>`coalesce(${estadosOferta.estado}, 'nueva')`;

function escaparPatronLike(texto: string): string {
  return texto.replace(/[\\%_]/g, (caracter) => `\\${caracter}`);
}

function normalizarLimite(limite: number | undefined): number {
  if (typeof limite !== "number" || !Number.isFinite(limite)) {
    return LIMITE_OFERTAS_POR_DEFECTO;
  }
  const entero = Math.trunc(limite);
  if (entero < 1) {
    return LIMITE_OFERTAS_POR_DEFECTO;
  }
  return Math.min(entero, LIMITE_OFERTAS_MAXIMO);
}

function normalizarDesplazamiento(desplazamiento: number | undefined): number {
  if (typeof desplazamiento !== "number" || !Number.isFinite(desplazamiento)) {
    return 0;
  }
  return Math.max(0, Math.trunc(desplazamiento));
}

function construirCondiciones(
  filtro: Pick<FiltroListaOfertas, "estado" | "incluirDescartadas" | "busqueda"> & {
    soloOcultas?: boolean;
  },
): SQL | undefined {
  const condiciones: SQL[] = [eq(ofertas.desaparecida, false)];
  if (filtro.soloOcultas) {
    condiciones.push(sql`${estadoEfectivo} in ('descartada', 'rechazada_por_agente')`);
  } else if (filtro.estado) {
    condiciones.push(sql`${estadoEfectivo} = ${filtro.estado}`);
  } else if (!filtro.incluirDescartadas) {
    condiciones.push(sql`${estadoEfectivo} not in ('descartada', 'rechazada_por_agente')`);
  }
  const busquedaLimpia = filtro.busqueda?.trim() ?? "";
  if (busquedaLimpia !== "") {
    const patron = `%${escaparPatronLike(busquedaLimpia)}%`;
    const coincideTexto = or(
      sql`${ofertas.titulo} ilike ${patron} escape '\\'`,
      sql`${empresas.nombre} ilike ${patron} escape '\\'`,
    );
    if (coincideTexto) {
      condiciones.push(coincideTexto);
    }
  }
  return and(...condiciones);
}

// Ofertas no desaparecidas. Sin filtro de estado ocultan las descartadas y las rechazadas por el
// agente, salvo con incluirDescartadas; con estado devuelven solo ese estado. Orden: puntuacion
// descendente (nulas al final) y luego id descendente.
export async function listarOfertas(
  db: Db,
  filtro: FiltroListaOfertas = {},
): Promise<FilaListaOfertas[]> {
  const limite = normalizarLimite(filtro.limite);
  const desplazamiento = normalizarDesplazamiento(filtro.desplazamiento);

  const consulta = db
    .select({
      id: ofertas.id,
      titulo: ofertas.titulo,
      empresa: empresas.nombre,
      ubicacion: ofertas.ubicacion,
      sueldo: ofertas.sueldo,
      puntuacion: puntuacionReciente,
      resumen: resumenReciente,
      estado: estadoEfectivo,
      // Solo para calcular la modalidad; no se devuelve.
      texto: ofertas.texto,
    })
    .from(ofertas)
    .innerJoin(empresas, eq(empresas.id, ofertas.empresaId))
    .leftJoin(estadosOferta, eq(estadosOferta.ofertaId, ofertas.id))
    .where(construirCondiciones(filtro))
    .orderBy(sql`${puntuacionReciente} desc nulls last`, sql`${ofertas.id} desc`);

  // La modalidad no es una columna: con filtro se consultan todas las filas que cumplen
  // las demas condiciones, se filtra en TypeScript y se pagina en memoria. Si el volumen
  // crece conviene una columna `modalidad` con migracion y filtrar en SQL.
  const filas = filtro.modalidad
    ? await consulta
    : await consulta.limit(limite).offset(desplazamiento);

  const conModalidad = filas.map(({ texto, ...fila }) => ({
    ...fila,
    modalidad: detectarModalidad({ ubicacion: fila.ubicacion, titulo: fila.titulo, texto }),
  }));

  if (!filtro.modalidad) {
    return conModalidad;
  }
  return conModalidad
    .filter((fila) => fila.modalidad === filtro.modalidad)
    .slice(desplazamiento, desplazamiento + limite);
}

// Total de ofertas visibles que coinciden con el filtro y busqueda actuales.
export async function contarOfertas(
  db: Db,
  filtro: Pick<
    FiltroListaOfertas,
    "estado" | "incluirDescartadas" | "busqueda" | "modalidad"
  > = {},
): Promise<number> {
  if (filtro.modalidad) {
    // Sin columna de modalidad se cuenta en TypeScript (ver listarOfertas).
    const filas = await db
      .select({ titulo: ofertas.titulo, ubicacion: ofertas.ubicacion, texto: ofertas.texto })
      .from(ofertas)
      .innerJoin(empresas, eq(empresas.id, ofertas.empresaId))
      .leftJoin(estadosOferta, eq(estadosOferta.ofertaId, ofertas.id))
      .where(construirCondiciones(filtro));
    return filas.filter((fila) => detectarModalidad(fila) === filtro.modalidad).length;
  }

  const [fila] = await db
    .select({ total: count() })
    .from(ofertas)
    .innerJoin(empresas, eq(empresas.id, ofertas.empresaId))
    .leftJoin(estadosOferta, eq(estadosOferta.ofertaId, ofertas.id))
    .where(construirCondiciones(filtro));

  return Number(fila?.total ?? 0);
}

// Total de ofertas no desaparecidas ocultadas por defecto (descartadas o rechazadas por el agente).
export async function contarOfertasOcultas(
  db: Db,
  filtro: Pick<FiltroListaOfertas, "busqueda" | "modalidad"> = {},
): Promise<number> {
  const condiciones = construirCondiciones({
    busqueda: filtro.busqueda,
    soloOcultas: true,
  });

  if (filtro.modalidad) {
    const filas = await db
      .select({ titulo: ofertas.titulo, ubicacion: ofertas.ubicacion, texto: ofertas.texto })
      .from(ofertas)
      .innerJoin(empresas, eq(empresas.id, ofertas.empresaId))
      .leftJoin(estadosOferta, eq(estadosOferta.ofertaId, ofertas.id))
      .where(condiciones);
    return filas.filter((fila) => detectarModalidad(fila) === filtro.modalidad).length;
  }

  const [fila] = await db
    .select({ total: count() })
    .from(ofertas)
    .innerJoin(empresas, eq(empresas.id, ofertas.empresaId))
    .leftJoin(estadosOferta, eq(estadosOferta.ofertaId, ofertas.id))
    .where(condiciones);

  return Number(fila?.total ?? 0);
}
