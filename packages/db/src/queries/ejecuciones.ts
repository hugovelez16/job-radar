import { count, desc, inArray, sql } from "drizzle-orm";
import type { Db } from "../client.js";
import { ejecuciones, empresas, type ErrorEjecucion } from "../schema.js";
import type { ResultadoEjecucion } from "./pasada.js";

export const LIMITE_EJECUCIONES_POR_DEFECTO = 50;
export const LIMITE_EJECUCIONES_MAXIMO = 200;

export type CodigoErrorEjecucion =
  | "sin_conector"
  | "error_conector"
  | "sin_ofertas"
  | "error_puntuacion"
  | "tope_diario"
  | "error_general";

export interface ClasificacionErrorEjecucion {
  codigo: CodigoErrorEjecucion;
  esAviso: boolean;
}

export interface ErrorEjecucionListado {
  empresaId: number;
  empresaNombre: string | null;
  codigo: CodigoErrorEjecucion;
  esAviso: boolean;
  ocurrencias: number;
}

export interface FiltroListaEjecuciones {
  limite?: number;
  desplazamiento?: number;
}

export interface FilaListaEjecuciones {
  id: number;
  inicio: Date;
  fin: Date | null;
  duracionMs: number | null;
  resultado: ResultadoEjecucion | null;
  ofertasNuevas: number;
  errores: ErrorEjecucionListado[];
}

// Ofertas creadas dentro de la ventana de la ejecucion (primera_vez se fija al inicio de la pasada).
// Se califican las columnas de ejecuciones explicitamente para evitar ambiguedad en subconsultas correlacionadas.
const ofertasNuevasSubconsulta = sql<number>`(
  select count(*)::int from ofertas o
  where o.primera_vez >= "ejecuciones"."inicio"
    and o.primera_vez <= coalesce(greatest("ejecuciones"."fin", "ejecuciones"."inicio"), "ejecuciones"."inicio")
)`;

function normalizarLimite(limite: number | undefined): number {
  if (typeof limite !== "number" || !Number.isFinite(limite)) {
    return LIMITE_EJECUCIONES_POR_DEFECTO;
  }
  const entero = Math.trunc(limite);
  if (entero < 1) {
    return LIMITE_EJECUCIONES_POR_DEFECTO;
  }
  return Math.min(entero, LIMITE_EJECUCIONES_MAXIMO);
}

function normalizarDesplazamiento(desplazamiento: number | undefined): number {
  if (typeof desplazamiento !== "number" || !Number.isFinite(desplazamiento)) {
    return 0;
  }
  return Math.max(0, Math.trunc(desplazamiento));
}

/**
 * Traduce un error crudo de ejecucion a un codigo cerrado sin conservar detalles internos
 * (trazas, SQL, URLs ni rutas del servidor).
 */
export function clasificarErrorEjecucion(error: ErrorEjecucion): ClasificacionErrorEjecucion {
  const mensaje = error.mensaje;
  if (/^Sin conector para ats\b/i.test(mensaje)) {
    return { codigo: "sin_conector", esAviso: false };
  }
  if (/^\[WARNING\]\s*Sin ofertas desde hace\b/i.test(mensaje)) {
    return { codigo: "sin_ofertas", esAviso: true };
  }
  if (/^\[WARNING\]\s*Tope diario\b/i.test(mensaje)) {
    return { codigo: "tope_diario", esAviso: true };
  }
  if (
    /sin puntuar|sin reglas evaluadas|guardar la puntuacion|Pendientes sin consultar/i.test(mensaje)
  ) {
    return { codigo: "error_puntuacion", esAviso: true };
  }
  if (error.empresaId <= 0) {
    return { codigo: "error_general", esAviso: false };
  }
  return { codigo: "error_conector", esAviso: false };
}

function agruparErrores(
  errores: readonly ErrorEjecucion[],
  nombresEmpresas: ReadonlyMap<number, string>,
): ErrorEjecucionListado[] {
  const mapa = new Map<string, ErrorEjecucionListado>();
  for (const error of errores) {
    const empresaId = Number.isInteger(error.empresaId) && error.empresaId > 0 ? error.empresaId : 0;
    const { codigo, esAviso } = clasificarErrorEjecucion({
      empresaId,
      mensaje: typeof error.mensaje === "string" ? error.mensaje : "",
    });
    const clave = `${empresaId}:${codigo}`;
    const existente = mapa.get(clave);
    if (existente) {
      existente.ocurrencias += 1;
    } else {
      mapa.set(clave, {
        empresaId,
        empresaNombre: empresaId > 0 ? (nombresEmpresas.get(empresaId) ?? null) : null,
        codigo,
        esAviso,
        ocurrencias: 1,
      });
    }
  }
  return Array.from(mapa.values());
}

/** Ultimas ejecuciones del worker con duracion, ofertas nuevas y errores saneados por empresa. */
export async function listarEjecuciones(
  db: Db,
  filtro: FiltroListaEjecuciones = {},
): Promise<FilaListaEjecuciones[]> {
  const limite = normalizarLimite(filtro.limite);
  const desplazamiento = normalizarDesplazamiento(filtro.desplazamiento);

  const filas = await db
    .select({
      id: ejecuciones.id,
      inicio: ejecuciones.inicio,
      fin: ejecuciones.fin,
      resultado: ejecuciones.resultado,
      errores: ejecuciones.errores,
      ofertasNuevas: ofertasNuevasSubconsulta,
    })
    .from(ejecuciones)
    .orderBy(desc(ejecuciones.inicio), desc(ejecuciones.id))
    .limit(limite)
    .offset(desplazamiento);

  if (filas.length === 0) {
    return [];
  }

  const idsEmpresas = new Set<number>();
  for (const fila of filas) {
    const listaErrores = Array.isArray(fila.errores) ? fila.errores : [];
    for (const error of listaErrores) {
      if (Number.isInteger(error.empresaId) && error.empresaId > 0) {
        idsEmpresas.add(error.empresaId);
      }
    }
  }

  const nombresEmpresas = new Map<number, string>();
  if (idsEmpresas.size > 0) {
    const empresasEncontradas = await db
      .select({ id: empresas.id, nombre: empresas.nombre })
      .from(empresas)
      .where(inArray(empresas.id, Array.from(idsEmpresas)));
    for (const emp of empresasEncontradas) {
      nombresEmpresas.set(emp.id, emp.nombre);
    }
  }

  return filas.map((fila) => {
    const listaErrores = Array.isArray(fila.errores) ? fila.errores : [];
    const duracionMs =
      fila.fin === null ? null : Math.max(0, fila.fin.getTime() - fila.inicio.getTime());

    return {
      id: fila.id,
      inicio: fila.inicio,
      fin: fila.fin,
      duracionMs,
      resultado: fila.resultado,
      ofertasNuevas: Number(fila.ofertasNuevas ?? 0),
      errores: agruparErrores(listaErrores, nombresEmpresas),
    };
  });
}

/** Total de ejecuciones registradas en la base de datos. */
export async function contarEjecuciones(db: Db): Promise<number> {
  const [fila] = await db.select({ total: count() }).from(ejecuciones);
  return Number(fila?.total ?? 0);
}
