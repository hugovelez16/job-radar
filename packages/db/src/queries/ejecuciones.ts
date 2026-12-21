import { and, count, desc, eq, gte, inArray, lte, notExists, sql } from "drizzle-orm";
import type { Db } from "../client.js";
import {
  ejecuciones,
  empresas,
  estadosOferta,
  ofertas,
  puntuaciones,
  type ErrorEjecucion,
  type EstadoOferta,
} from "../schema.js";
import { MARCA_PUNTUAR_PENDIENTES, type ResultadoEjecucion } from "./pasada.js";

export const LIMITE_EJECUCIONES_POR_DEFECTO = 50;
export const LIMITE_EJECUCIONES_MAXIMO = 200;
export const MAX_LONGITUD_MENSAJE_ERROR = 500;
export const LIMITE_OFERTAS_DETALLE_EJECUCION = 200;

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
  // 'puntuacion' si se lanzo a mano solo para puntuar pendientes; 'pasada' en el resto.
  tipo: "pasada" | "puntuacion";
  inicio: Date;
  fin: Date | null;
  duracionMs: number | null;
  resultado: ResultadoEjecucion | null;
  ofertasNuevas: number;
  errores: ErrorEjecucionListado[];
}

export interface ErrorDetalleEjecucion {
  empresaId: number;
  empresaNombre: string | null;
  codigo: CodigoErrorEjecucion;
  esAviso: boolean;
  mensaje: string;
}

export interface OfertaNuevaEjecucion {
  id: number;
  titulo: string;
  empresaNombre: string;
  ubicacion: string | null;
  puntuacion: number | null;
  estado: EstadoOferta["estado"];
  desaparecida: boolean;
}

export interface ResumenPuntuacionEjecucion {
  puntuadas: number;
  rechazadasPorAgente: number;
  nuevasSinPuntuar: number;
}

export interface DetalleEjecucion {
  id: number;
  inicio: Date;
  fin: Date | null;
  duracionMs: number | null;
  resultado: ResultadoEjecucion | null;
  errores: ErrorDetalleEjecucion[];
  ofertasNuevasTotal: number;
  ofertasNuevas: OfertaNuevaEjecucion[];
  puntuacion: ResumenPuntuacionEjecucion;
}

// Ofertas creadas dentro de la ventana de la ejecucion (primera_vez se fija al inicio de la pasada).
// Se califican las columnas de ejecuciones explicitamente para evitar ambiguedad en subconsultas correlacionadas.
const ofertasNuevasSubconsulta = sql<number>`(
  select count(*)::int from ofertas o
  where o.primera_vez >= "ejecuciones"."inicio"
    and o.primera_vez <= coalesce(greatest("ejecuciones"."fin", "ejecuciones"."inicio"), "ejecuciones"."inicio")
)`;

const puntuacionReciente = sql<number | null>`(
  select p.puntuacion from puntuaciones p
  where p.oferta_id = ${ofertas.id}
  order by p.creada_en desc, p.id desc
  limit 1
)`;

const estadoEfectivo = sql<EstadoOferta["estado"]>`coalesce(${estadosOferta.estado}, 'nueva')`;

function esMarca(error: ErrorEjecucion): boolean {
  return error.empresaId === 0 && error.mensaje === MARCA_PUNTUAR_PENDIENTES;
}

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

/**
 * Sanea un mensaje de error de ejecucion eliminando posibles secretos, trazas de pila
 * y caracteres de control, y acotando la longitud para mostrarlo en la web.
 */
export function sanearMensajeErrorEjecucion(mensaje: string): string {
  let limpio = mensaje
    .replace(
      /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
      "[clave privada redactada]",
    )
    .replace(/\r?\n\s*at\s+[^\r\n]+/g, "")
    .replace(/([a-z][a-z0-9+.-]*:\/\/)([^/\s:@]+:[^/\s@]+@)/gi, "$1***@")
    .replace(/\bbot\d{5,}:[A-Za-z0-9_-]{20,}/g, "bot***")
    .replace(
      /\b(?:sk-ant-[A-Za-z0-9_-]{10,}|gh[pous]_[A-Za-z0-9_]{10,}|github_pat_[A-Za-z0-9_]{10,})/g,
      "***",
    )
    .replace(/\b(authorization\s*:\s*bearer\s+)[^\s,;]+/gi, "$1***")
    .replace(/\b(authorization\s*:\s*)[^|\r\n;]+/gi, "$1***")
    .replace(/\b(cookie\s*:\s*)[^|\r\n]+/gi, "$1***")
    .replace(/\b(x-api-key\s*:\s*)[^\s,;|]+/gi, "$1***")
    .replace(/\bbearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer ***")
    .replace(
      /"(token|password|passwd|pass|secret|api_key|apikey|smtp_pass|access_token|refresh_token)"\s*:\s*"[^"]*"/gi,
      '"$1":"***"',
    )
    .replace(
      /\b(token|password|passwd|pass|secret|api_key|apikey|smtp_pass|access_token|refresh_token)\s*=\s*[^\s&"'`,;)}\]]+/gi,
      "$1=***",
    )
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (limpio === "") {
    return "Sin detalle del error";
  }
  if (limpio.length > MAX_LONGITUD_MENSAJE_ERROR) {
    limpio = `${limpio.slice(0, MAX_LONGITUD_MENSAJE_ERROR - 3)}...`;
  }
  return limpio;
}

async function cargarNombresEmpresas(
  db: Db,
  idsEmpresas: ReadonlySet<number>,
): Promise<Map<number, string>> {
  const nombresEmpresas = new Map<number, string>();
  if (idsEmpresas.size === 0) {
    return nombresEmpresas;
  }
  const empresasEncontradas = await db
    .select({ id: empresas.id, nombre: empresas.nombre })
    .from(empresas)
    .where(inArray(empresas.id, Array.from(idsEmpresas)));
  for (const emp of empresasEncontradas) {
    nombresEmpresas.set(emp.id, emp.nombre);
  }
  return nombresEmpresas;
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

  const nombresEmpresas = await cargarNombresEmpresas(db, idsEmpresas);

  return filas.map((fila) => {
    const todosErrores = Array.isArray(fila.errores) ? fila.errores : [];
    const listaErrores = todosErrores.filter((error) => !esMarca(error));
    const duracionMs =
      fila.fin === null ? null : Math.max(0, fila.fin.getTime() - fila.inicio.getTime());

    return {
      id: fila.id,
      tipo: todosErrores.some(esMarca) ? ("puntuacion" as const) : ("pasada" as const),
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

/** Detalle completo de una ejecucion por id, con errores saneados, ofertas nuevas y resumen de puntuacion. */
export async function obtenerDetalleEjecucion(
  db: Db,
  id: number,
): Promise<DetalleEjecucion | null> {
  if (!Number.isInteger(id) || id <= 0) {
    return null;
  }

  const [fila] = await db
    .select({
      id: ejecuciones.id,
      inicio: ejecuciones.inicio,
      fin: ejecuciones.fin,
      resultado: ejecuciones.resultado,
      errores: ejecuciones.errores,
    })
    .from(ejecuciones)
    .where(eq(ejecuciones.id, id))
    .limit(1);

  if (!fila) {
    return null;
  }

  const listaErrores = (Array.isArray(fila.errores) ? fila.errores : []).filter(
    (error) => !esMarca(error),
  );
  const idsEmpresas = new Set<number>();
  for (const error of listaErrores) {
    if (Number.isInteger(error.empresaId) && error.empresaId > 0) {
      idsEmpresas.add(error.empresaId);
    }
  }
  const nombresEmpresas = await cargarNombresEmpresas(db, idsEmpresas);

  const errores: ErrorDetalleEjecucion[] = listaErrores.map((error) => {
    const empresaId = Number.isInteger(error.empresaId) && error.empresaId > 0 ? error.empresaId : 0;
    const mensajeCrudo = typeof error.mensaje === "string" ? error.mensaje : "";
    const { codigo, esAviso } = clasificarErrorEjecucion({
      empresaId,
      mensaje: mensajeCrudo,
    });
    return {
      empresaId,
      empresaNombre: empresaId > 0 ? (nombresEmpresas.get(empresaId) ?? null) : null,
      codigo,
      esAviso,
      mensaje: sanearMensajeErrorEjecucion(mensajeCrudo),
    };
  });

  const finEfectivo =
    fila.fin !== null && fila.fin.getTime() >= fila.inicio.getTime() ? fila.fin : fila.inicio;

  const condicionNuevas = and(
    gte(ofertas.primeraVez, fila.inicio),
    lte(ofertas.primeraVez, finEfectivo),
  );

  const [totalRow] = await db
    .select({ total: count() })
    .from(ofertas)
    .where(condicionNuevas);

  const [sinPuntuarRow] = await db
    .select({ total: count() })
    .from(ofertas)
    .where(
      and(
        condicionNuevas,
        notExists(
          db
            .select({ id: puntuaciones.id })
            .from(puntuaciones)
            .where(eq(puntuaciones.ofertaId, ofertas.id)),
        ),
      ),
    );

  const ofertasNuevas = await db
    .select({
      id: ofertas.id,
      titulo: ofertas.titulo,
      empresaNombre: empresas.nombre,
      ubicacion: ofertas.ubicacion,
      puntuacion: puntuacionReciente,
      estado: estadoEfectivo,
      desaparecida: ofertas.desaparecida,
    })
    .from(ofertas)
    .innerJoin(empresas, eq(empresas.id, ofertas.empresaId))
    .leftJoin(estadosOferta, eq(estadosOferta.ofertaId, ofertas.id))
    .where(condicionNuevas)
    .orderBy(sql`${puntuacionReciente} desc nulls last`, desc(ofertas.id))
    .limit(LIMITE_OFERTAS_DETALLE_EJECUCION);

  const [puntuacionRow] = await db
    .select({
      puntuadas: count(),
      rechazadasPorAgente: sql<number>`count(*) filter (where ${estadosOferta.estado} = 'rechazada_por_agente' or ${puntuaciones.motivo} like 'Rechazada por el agente:%')::int`,
    })
    .from(puntuaciones)
    .leftJoin(estadosOferta, eq(estadosOferta.ofertaId, puntuaciones.ofertaId))
    .where(and(gte(puntuaciones.creadaEn, fila.inicio), lte(puntuaciones.creadaEn, finEfectivo)));

  const duracionMs =
    fila.fin === null ? null : Math.max(0, fila.fin.getTime() - fila.inicio.getTime());

  return {
    id: fila.id,
    inicio: fila.inicio,
    fin: fila.fin,
    duracionMs,
    resultado: fila.resultado,
    errores,
    ofertasNuevasTotal: Number(totalRow?.total ?? 0),
    ofertasNuevas,
    puntuacion: {
      puntuadas: Number(puntuacionRow?.puntuadas ?? 0),
      rechazadasPorAgente: Number(puntuacionRow?.rechazadasPorAgente ?? 0),
      nuevasSinPuntuar: Number(sinPuntuarRow?.total ?? 0),
    },
  };
}
