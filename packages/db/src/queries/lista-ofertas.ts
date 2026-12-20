import { and, count, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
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

export const ZONAS_UBICACION = [
  "granada",
  "andalucia",
  "espana",
  "europa",
  "remoto_espana",
  "remoto_europa",
  "remoto_global",
  "fuera_de_europa",
  "remoto_fuera_de_europa",
] as const;
export type ZonaUbicacion = (typeof ZONAS_UBICACION)[number];

export const ORDENES_OFERTAS = ["puntuacion", "sueldo", "zona", "modalidad"] as const;
export type OrdenOfertas = (typeof ORDENES_OFERTAS)[number];

export interface FiltroListaOfertas {
  estado?: EstadoListaOferta;
  incluirDescartadas?: boolean;
  busqueda?: string;
  modalidad?: ModalidadFiltrable;
  zona?: ZonaUbicacion;
  // Sueldo anual minimo en EUR; se ignora si no es un numero finito mayor que cero.
  sueldoMinimo?: number;
  orden?: OrdenOfertas;
  limite?: number;
  desplazamiento?: number;
}

export interface FilaListaOfertas {
  id: number;
  titulo: string;
  empresa: string;
  ubicacion: string | null;
  sueldo: string | null;
  zonaUbicacion: ZonaUbicacion | null;
  sueldoMin: number | null;
  sueldoMax: number | null;
  sueldoMoneda: string | null;
  sueldoPeriodo: string | null;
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
  filtro: Pick<
    FiltroListaOfertas,
    "estado" | "incluirDescartadas" | "busqueda" | "zona" | "sueldoMinimo"
  > & {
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
  if (filtro.zona) {
    condiciones.push(sql`${ofertas.zonaUbicacion} = ${filtro.zona}`);
  }
  const minimo = filtro.sueldoMinimo;
  if (typeof minimo === "number" && Number.isFinite(minimo) && minimo > 0) {
    condiciones.push(sql`${sueldoAnualEur} >= ${minimo}`);
  }
  return and(...condiciones);
}

// Sueldo maximo anualizado en EUR; null si la moneda no es EUR o falta sueldo_max o periodo.
// Factores fijos: mes x 12, dia x 220, hora x 1760.
const sueldoAnualEur = sql<number | null>`(
  case when ${ofertas.sueldoMoneda} = 'EUR' and ${ofertas.sueldoMax} is not null then
    ${ofertas.sueldoMax}::bigint * case ${ofertas.sueldoPeriodo}
      when 'ano' then 1 when 'mes' then 12 when 'dia' then 220 when 'hora' then 1760 end
  end
)`;

// Ranking de zonas y de modalidades: listas cerradas del codigo, nunca entrada de usuario.
const RANKING_ZONAS: readonly ZonaUbicacion[] = [
  "granada",
  "andalucia",
  "espana",
  "remoto_espana",
  "europa",
  "remoto_europa",
  "remoto_global",
  "fuera_de_europa",
  "remoto_fuera_de_europa",
];
const RANKING_MODALIDADES: readonly ModalidadFiltrable[] = ["remoto", "hibrido", "presencial"];

function rankingSql(columna: SQL | AnyPgColumn, valores: readonly string[]): SQL {
  const ramas = valores.map((valor, i) => sql`when ${valor}::text then ${i + 1}`);
  return sql`(case ${columna} ${sql.join(ramas, sql` `)} end)`;
}

function ordenSql(orden: OrdenOfertas | undefined): SQL[] {
  const porPuntuacion = [sql`${puntuacionReciente} desc nulls last`, sql`${ofertas.id} desc`];
  switch (orden) {
    case "sueldo":
      return [sql`${sueldoAnualEur} desc nulls last`, ...porPuntuacion];
    case "zona":
      return [
        sql`${rankingSql(ofertas.zonaUbicacion, RANKING_ZONAS)} asc nulls last`,
        ...porPuntuacion,
      ];
    case "modalidad":
      return [
        sql`${rankingSql(ofertas.modalidad, RANKING_MODALIDADES)} asc nulls last`,
        ...porPuntuacion,
      ];
    default:
      return porPuntuacion;
  }
}

type FiltroCondiciones = Pick<
  FiltroListaOfertas,
  "estado" | "incluirDescartadas" | "busqueda" | "modalidad" | "zona" | "sueldoMinimo"
> & { soloOcultas?: boolean };

// Condicion de modalidad: la columna guardada, o la detectada si la columna es NULL. La
// deteccion usa texto libre, asi que se resuelve en TypeScript sobre las filas con modalidad
// NULL que cumplen el resto de condiciones y se vuelve a SQL como lista de ids.
async function condicionesCompletas(db: Db, filtro: FiltroCondiciones): Promise<SQL | undefined> {
  const base = construirCondiciones(filtro);
  const modalidad = filtro.modalidad;
  if (!modalidad) {
    return base;
  }
  const candidatas = await db
    .select({
      id: ofertas.id,
      ubicacion: ofertas.ubicacion,
      titulo: ofertas.titulo,
      texto: ofertas.texto,
    })
    .from(ofertas)
    .innerJoin(empresas, eq(empresas.id, ofertas.empresaId))
    .leftJoin(estadosOferta, eq(estadosOferta.ofertaId, ofertas.id))
    .where(and(base, isNull(ofertas.modalidad)));
  const ids = candidatas
    .filter((fila) => detectarModalidad(fila) === modalidad)
    .map((fila) => fila.id);

  const guardada = eq(ofertas.modalidad, modalidad);
  const coincide =
    ids.length > 0 ? or(guardada, and(isNull(ofertas.modalidad), inArray(ofertas.id, ids))) : guardada;
  return and(base, coincide);
}

// Ofertas no desaparecidas. Sin filtro de estado ocultan las descartadas y las rechazadas por el
// agente, salvo con incluirDescartadas; con estado devuelven solo ese estado. Orden por defecto:
// puntuacion descendente (nulas al final) y luego id descendente.
export async function listarOfertas(
  db: Db,
  filtro: FiltroListaOfertas = {},
): Promise<FilaListaOfertas[]> {
  const limite = normalizarLimite(filtro.limite);
  const desplazamiento = normalizarDesplazamiento(filtro.desplazamiento);
  const condiciones = await condicionesCompletas(db, filtro);

  const filas = await db
    .select({
      id: ofertas.id,
      titulo: ofertas.titulo,
      empresa: empresas.nombre,
      ubicacion: ofertas.ubicacion,
      sueldo: ofertas.sueldo,
      zonaUbicacion: ofertas.zonaUbicacion,
      sueldoMin: ofertas.sueldoMin,
      sueldoMax: ofertas.sueldoMax,
      sueldoMoneda: ofertas.sueldoMoneda,
      sueldoPeriodo: ofertas.sueldoPeriodo,
      puntuacion: puntuacionReciente,
      resumen: resumenReciente,
      estado: estadoEfectivo,
      modalidadGuardada: ofertas.modalidad,
      // Solo para detectar la modalidad cuando no esta guardada; no se devuelve.
      texto: sql<string | null>`case when ${ofertas.modalidad} is null then ${ofertas.texto} end`,
    })
    .from(ofertas)
    .innerJoin(empresas, eq(empresas.id, ofertas.empresaId))
    .leftJoin(estadosOferta, eq(estadosOferta.ofertaId, ofertas.id))
    .where(condiciones)
    .orderBy(...ordenSql(filtro.orden))
    .limit(limite)
    .offset(desplazamiento);

  return filas.map(({ texto, modalidadGuardada, zonaUbicacion, ...fila }) => ({
    ...fila,
    zonaUbicacion: zonaUbicacion as ZonaUbicacion | null,
    modalidad: esModalidadFiltrable(modalidadGuardada)
      ? modalidadGuardada
      : detectarModalidad({ ubicacion: fila.ubicacion, titulo: fila.titulo, texto }),
  }));
}

function esModalidadFiltrable(valor: string | null): valor is ModalidadFiltrable {
  return valor === "remoto" || valor === "hibrido" || valor === "presencial";
}

async function contarConCondiciones(db: Db, filtro: FiltroCondiciones): Promise<number> {
  const condiciones = await condicionesCompletas(db, filtro);
  const [fila] = await db
    .select({ total: count() })
    .from(ofertas)
    .innerJoin(empresas, eq(empresas.id, ofertas.empresaId))
    .leftJoin(estadosOferta, eq(estadosOferta.ofertaId, ofertas.id))
    .where(condiciones);

  return Number(fila?.total ?? 0);
}

// Total de ofertas visibles que coinciden con el filtro y busqueda actuales.
export async function contarOfertas(
  db: Db,
  filtro: Pick<
    FiltroListaOfertas,
    "estado" | "incluirDescartadas" | "busqueda" | "modalidad" | "zona" | "sueldoMinimo" | "orden"
  > = {},
): Promise<number> {
  return contarConCondiciones(db, filtro);
}

// Total de ofertas no desaparecidas ocultadas por defecto (descartadas o rechazadas por el agente).
export async function contarOfertasOcultas(
  db: Db,
  filtro: Pick<
    FiltroListaOfertas,
    "busqueda" | "modalidad" | "zona" | "sueldoMinimo" | "orden"
  > = {},
): Promise<number> {
  return contarConCondiciones(db, {
    busqueda: filtro.busqueda,
    modalidad: filtro.modalidad,
    zona: filtro.zona,
    sueldoMinimo: filtro.sueldoMinimo,
    soloOcultas: true,
  });
}
