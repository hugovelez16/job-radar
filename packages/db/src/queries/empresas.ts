import { and, asc, count, desc, eq, gte, isNotNull, isNull, sql } from "drizzle-orm";
import type { Db } from "../client.js";
import {
  ejecuciones,
  empresas,
  estadoEmpresaEnum,
  estadosOferta,
  ofertas,
  type ErrorEjecucion,
} from "../schema.js";
import { clasificarErrorEjecucion, type CodigoErrorEjecucion } from "./ejecuciones.js";
import type { EstadoListaOferta } from "./lista-ofertas.js";
import type { ResultadoEjecucion } from "./pasada.js";

export type EstadoEmpresa = (typeof estadoEmpresaEnum.enumValues)[number];
export type ResultadoUltimaPasadaEmpresa = ResultadoEjecucion | null;

export const LIMITE_EMPRESAS_POR_DEFECTO = 50;
export const LIMITE_EMPRESAS_MAXIMO = 200;

export interface FiltroListaEmpresas {
  estado?: EstadoEmpresa;
  limite?: number;
  desplazamiento?: number;
}

export interface FilaListaEmpresas {
  id: number;
  nombre: string;
  ats: string | null;
  atsSlug: string | null;
  estado: EstadoEmpresa;
  ofertasActivas: number;
  ultimaPasadaFecha: Date | null;
  ultimaPasadaResultado: ResultadoUltimaPasadaEmpresa;
}

export interface EntradaCandidata {
  nombre: string;
  ats: string | null;
  atsSlug: string | null;
  urlEmpleo: string;
}

export interface CandidataListada {
  id: number;
  nombre: string;
  urlEmpleo: string | null;
  ats: string | null;
}

export type EstadoDecisionEmpresa = "aprobada" | "descartada";

/** Nombres de todas las empresas, en cualquier estado. */
export async function listarNombresEmpresas(db: Db): Promise<string[]> {
  const filas = await db.select({ nombre: empresas.nombre }).from(empresas);
  return filas.map((f) => f.nombre);
}

/** Inserta una empresa candidata. Devuelve false si ya existia (conflicto ats + slug). */
export async function insertarEmpresaCandidata(
  db: Db,
  entrada: EntradaCandidata,
): Promise<boolean> {
  const filas = await db
    .insert(empresas)
    .values({
      nombre: entrada.nombre,
      estado: "candidata",
      ats: entrada.ats,
      atsSlug: entrada.atsSlug,
      urlEmpleo: entrada.urlEmpleo,
    })
    .onConflictDoNothing({ target: [empresas.ats, empresas.atsSlug] })
    .returning({ id: empresas.id });
  return filas.length > 0;
}

export interface EntradaSemilla {
  nombre: string;
  estado: "aprobada" | "candidata";
  ats: string | null;
  atsSlug: string | null;
  urlEmpleo: string | null;
}

/** Inserta una empresa semilla. Devuelve false si ya existia (conflicto ats + slug). */
export async function insertarEmpresaSemilla(db: Db, entrada: EntradaSemilla): Promise<boolean> {
  const filas = await db
    .insert(empresas)
    .values({
      nombre: entrada.nombre,
      estado: entrada.estado,
      ats: entrada.ats,
      atsSlug: entrada.atsSlug,
      urlEmpleo: entrada.urlEmpleo,
    })
    .onConflictDoNothing({ target: [empresas.ats, empresas.atsSlug] })
    .returning({ id: empresas.id });
  return filas.length > 0;
}

export interface EmpresaSinAts {
  id: number;
  nombre: string;
  estado: string;
}

/** Empresas sin ATS (ats nulo), en cualquier estado. */
export async function listarEmpresasSinAts(db: Db): Promise<EmpresaSinAts[]> {
  return db
    .select({ id: empresas.id, nombre: empresas.nombre, estado: empresas.estado })
    .from(empresas)
    .where(isNull(empresas.ats))
    .orderBy(asc(empresas.id));
}

export interface DatosCompletarAts {
  ats: string;
  atsSlug: string;
  urlEmpleo: string | null;
  estado: "aprobada" | null;
}

// Drizzle envuelve el error de pg en `cause`: se recorre la cadena buscando el codigo.
function esConflictoUnico(error: unknown): boolean {
  let actual: unknown = error;
  for (let i = 0; i < 5 && typeof actual === "object" && actual !== null; i++) {
    if ((actual as { code?: unknown }).code === "23505") {
      return true;
    }
    actual = (actual as { cause?: unknown }).cause;
  }
  return false;
}

/**
 * Completa el ATS de una empresa que no lo tiene. Solo actua si ats y ats_slug estan vacios.
 * Con estado "aprobada" pasa a aprobada unicamente una candidata; una descartada no cambia.
 * Devuelve false si no habia fila que completar o si ats + slug ya pertenece a otra empresa.
 */
export async function completarAts(
  db: Db,
  id: number,
  datos: DatosCompletarAts,
): Promise<boolean> {
  try {
    const filas = await db
      .update(empresas)
      .set({
        ats: datos.ats,
        atsSlug: datos.atsSlug,
        // Una URL ya guardada no se pisa con una semilla sin URL.
        urlEmpleo: sql<string | null>`coalesce(${datos.urlEmpleo}, ${empresas.urlEmpleo})`,
        ...(datos.estado === "aprobada"
          ? {
              estado: sql<EstadoEmpresa>`case when ${empresas.estado} = 'candidata' then 'aprobada'::estado_empresa else ${empresas.estado} end`,
            }
          : {}),
      })
      .where(and(eq(empresas.id, id), isNull(empresas.ats), isNull(empresas.atsSlug)))
      .returning({ id: empresas.id });
    return filas.length > 0;
  } catch (error) {
    if (esConflictoUnico(error)) {
      return false;
    }
    throw error;
  }
}

/** Candidatas creadas desde la fecha indicada (inclusive), ordenadas por id. */
export async function listarCandidatasDesde(db: Db, desde: Date): Promise<CandidataListada[]> {
  return db
    .select({
      id: empresas.id,
      nombre: empresas.nombre,
      urlEmpleo: empresas.urlEmpleo,
      ats: empresas.ats,
    })
    .from(empresas)
    .where(and(eq(empresas.estado, "candidata"), gte(empresas.creadaEn, desde)))
    .orderBy(asc(empresas.id));
}

/**
 * Cambia el estado de una empresa candidata a aprobada o descartada. Devuelve false si
 * la empresa no existe o ya tenia otra decision (solo se actua sobre candidatas).
 */
export async function actualizarEstadoEmpresa(
  db: Db,
  empresaId: number,
  estado: EstadoDecisionEmpresa,
): Promise<boolean> {
  const filas = await db
    .update(empresas)
    .set({ estado })
    .where(and(eq(empresas.id, empresaId), eq(empresas.estado, "candidata")))
    .returning({ id: empresas.id });
  return filas.length > 0;
}

// Nombre calificado de tabla para evitar colision con ofertas.id cuando la consulta solo tiene una tabla en FROM.
const ofertasActivasSubconsulta = sql<number>`(
  select count(*)::int from ofertas o
  where o.empresa_id = "empresas"."id" and o.desaparecida = false
)`;

const ordenEstado = sql<number>`case ${empresas.estado}
  when 'candidata' then 0
  when 'aprobada' then 1
  else 2
end`;

function normalizarLimiteEmpresas(limite: number | undefined): number {
  if (typeof limite !== "number" || !Number.isFinite(limite)) {
    return LIMITE_EMPRESAS_POR_DEFECTO;
  }
  const entero = Math.trunc(limite);
  if (entero < 1) {
    return LIMITE_EMPRESAS_POR_DEFECTO;
  }
  return Math.min(entero, LIMITE_EMPRESAS_MAXIMO);
}

function normalizarDesplazamientoEmpresas(desplazamiento: number | undefined): number {
  if (typeof desplazamiento !== "number" || !Number.isFinite(desplazamiento)) {
    return 0;
  }
  return Math.max(0, Math.trunc(desplazamiento));
}

function esErrorDeConectorEmpresa(error: ErrorEjecucion): boolean {
  if (typeof error.mensaje !== "string") {
    return true;
  }
  if (error.mensaje.startsWith("[WARNING]")) {
    return false;
  }
  if (
    error.mensaje.startsWith("Oferta ") ||
    error.mensaje.startsWith("Pendientes sin consultar")
  ) {
    return false;
  }
  return true;
}

interface UltimaEjecucionFinalizada {
  inicio: Date;
  fin: Date | null;
  resultado: ResultadoEjecucion;
  errores: ErrorEjecucion[];
}

function calcularUltimaPasada(
  empresa: { id: number; estado: EstadoEmpresa; creadaEn: Date },
  ultimaEjecucion: UltimaEjecucionFinalizada | null,
): { fecha: Date | null; resultado: ResultadoUltimaPasadaEmpresa } {
  if (empresa.estado !== "aprobada" || ultimaEjecucion === null) {
    return { fecha: null, resultado: null };
  }

  const referenciaFin = ultimaEjecucion.fin ?? ultimaEjecucion.inicio;
  if (empresa.creadaEn.getTime() > referenciaFin.getTime()) {
    return { fecha: null, resultado: null };
  }

  if (ultimaEjecucion.resultado === "error") {
    return { fecha: ultimaEjecucion.inicio, resultado: "error" };
  }
  if (ultimaEjecucion.resultado === "ok") {
    return { fecha: ultimaEjecucion.inicio, resultado: "ok" };
  }

  // En una pasada parcial, la empresa tiene error solo si hay un fallo de conector para ella.
  const falloEmpresa = ultimaEjecucion.errores.some(
    (err) => err.empresaId === empresa.id && esErrorDeConectorEmpresa(err),
  );
  return {
    fecha: ultimaEjecucion.inicio,
    resultado: falloEmpresa ? "error" : "ok",
  };
}

/**
 * Lista empresas con su numero de ofertas activas y el resultado de la ultima pasada
 * finalizada para cada empresa aprobada. Orden: candidatas, aprobadas, descartadas y nombre.
 */
export async function listarEmpresas(
  db: Db,
  filtro: FiltroListaEmpresas = {},
): Promise<FilaListaEmpresas[]> {
  const limite = normalizarLimiteEmpresas(filtro.limite);
  const desplazamiento = normalizarDesplazamientoEmpresas(filtro.desplazamiento);

  const condicion = filtro.estado ? eq(empresas.estado, filtro.estado) : undefined;

  const filas = await db
    .select({
      id: empresas.id,
      nombre: empresas.nombre,
      ats: empresas.ats,
      atsSlug: empresas.atsSlug,
      estado: empresas.estado,
      creadaEn: empresas.creadaEn,
      ofertasActivas: ofertasActivasSubconsulta,
    })
    .from(empresas)
    .where(condicion)
    .orderBy(ordenEstado, sql`lower(${empresas.nombre}) asc`, asc(empresas.id))
    .limit(limite)
    .offset(desplazamiento);

  if (filas.length === 0) {
    return [];
  }

  const [ultimaFila] = await db
    .select({
      inicio: ejecuciones.inicio,
      fin: ejecuciones.fin,
      resultado: ejecuciones.resultado,
      errores: ejecuciones.errores,
    })
    .from(ejecuciones)
    .where(isNotNull(ejecuciones.resultado))
    .orderBy(desc(ejecuciones.inicio), desc(ejecuciones.id))
    .limit(1);

  const ultimaEjecucion: UltimaEjecucionFinalizada | null =
    ultimaFila && ultimaFila.resultado !== null
      ? {
          inicio: ultimaFila.inicio,
          fin: ultimaFila.fin,
          resultado: ultimaFila.resultado,
          errores: Array.isArray(ultimaFila.errores) ? ultimaFila.errores : [],
        }
      : null;

  return filas.map((fila) => {
    const ultima = calcularUltimaPasada(fila, ultimaEjecucion);
    return {
      id: fila.id,
      nombre: fila.nombre,
      ats: fila.ats,
      atsSlug: fila.atsSlug,
      estado: fila.estado,
      ofertasActivas: Number(fila.ofertasActivas ?? 0),
      ultimaPasadaFecha: ultima.fecha,
      ultimaPasadaResultado: ultima.resultado,
    };
  });
}

/** Total de empresas que coinciden con el filtro de estado (o todas si no se indica). */
export async function contarEmpresas(
  db: Db,
  filtro: Pick<FiltroListaEmpresas, "estado"> = {},
): Promise<number> {
  const condicion = filtro.estado ? eq(empresas.estado, filtro.estado) : undefined;
  const [fila] = await db.select({ total: count() }).from(empresas).where(condicion);
  return Number(fila?.total ?? 0);
}

export const LIMITE_PASADAS_DETALLE_EMPRESA = 20;
export const LIMITE_OFERTAS_DETALLE_EMPRESA = 200;

export interface OfertaEmpresaDetalle {
  id: number;
  titulo: string;
  ubicacion: string | null;
  sueldo: string | null;
  puntuacion: number | null;
  estado: EstadoListaOferta;
  desaparecida: boolean;
  primeraVez: Date;
  ultimaVez: Date;
}

export interface ErrorPasadaEmpresa {
  ejecucionId: number;
  fecha: Date;
  resultadoEjecucion: ResultadoEjecucion | null;
  codigo: CodigoErrorEjecucion;
  esAviso: boolean;
  ocurrencias: number;
}

export interface PasadaConErrores {
  id: number;
  inicio: Date;
  resultado: ResultadoEjecucion | null;
  errores: unknown;
}

export interface DetalleEmpresa {
  id: number;
  nombre: string;
  estado: EstadoEmpresa;
  ats: string | null;
  atsSlug: string | null;
  urlEmpleo: string | null;
  creadaEn: Date;
  ofertasActivas: number;
  ofertas: OfertaEmpresaDetalle[];
  erroresRecientes: ErrorPasadaEmpresa[];
}

const puntuacionRecienteOferta = sql<number | null>`(
  select p.puntuacion from puntuaciones p
  where p.oferta_id = ${ofertas.id}
  order by p.creada_en desc, p.id desc
  limit 1
)`;

const estadoEfectivoOferta = sql<EstadoListaOferta>`coalesce(${estadosOferta.estado}, 'nueva')`;

/**
 * Extrae y sanea los errores de una empresa a partir de las ultimas pasadas.
 * Nunca conserva el mensaje crudo: solo el codigo cerrado devuelto por clasificarErrorEjecucion.
 */
export function extraerErroresPasadasEmpresa(
  empresaId: number,
  pasadas: readonly PasadaConErrores[],
): ErrorPasadaEmpresa[] {
  const resultado: ErrorPasadaEmpresa[] = [];

  for (const pasada of pasadas) {
    if (!Array.isArray(pasada.errores)) {
      continue;
    }

    const porCodigo = new Map<CodigoErrorEjecucion, ErrorPasadaEmpresa>();
    for (const item of pasada.errores) {
      if (!item || typeof item !== "object") {
        continue;
      }
      const candidato = item as { empresaId?: unknown; mensaje?: unknown };
      if (candidato.empresaId !== empresaId) {
        continue;
      }

      const { codigo, esAviso } = clasificarErrorEjecucion({
        empresaId,
        mensaje: typeof candidato.mensaje === "string" ? candidato.mensaje : "",
      });

      const existente = porCodigo.get(codigo);
      if (existente) {
        existente.ocurrencias += 1;
      } else {
        porCodigo.set(codigo, {
          ejecucionId: pasada.id,
          fecha: pasada.inicio,
          resultadoEjecucion: pasada.resultado,
          codigo,
          esAviso,
          ocurrencias: 1,
        });
      }
    }

    for (const entry of porCodigo.values()) {
      resultado.push(entry);
    }
  }

  return resultado;
}

/**
 * Datos completos de una empresa para la pagina de detalle, o null si no existe.
 * Incluye sus ofertas (activas primero, luego desaparecidas) y errores saneados de las ultimas pasadas.
 */
export async function obtenerDetalleEmpresa(
  db: Db,
  id: number,
): Promise<DetalleEmpresa | null> {
  const [empresa] = await db
    .select({
      id: empresas.id,
      nombre: empresas.nombre,
      estado: empresas.estado,
      ats: empresas.ats,
      atsSlug: empresas.atsSlug,
      urlEmpleo: empresas.urlEmpleo,
      creadaEn: empresas.creadaEn,
      ofertasActivas: ofertasActivasSubconsulta,
    })
    .from(empresas)
    .where(eq(empresas.id, id))
    .limit(1);

  if (!empresa) {
    return null;
  }

  const filasOfertas = await db
    .select({
      id: ofertas.id,
      titulo: ofertas.titulo,
      ubicacion: ofertas.ubicacion,
      sueldo: ofertas.sueldo,
      puntuacion: puntuacionRecienteOferta,
      estado: estadoEfectivoOferta,
      desaparecida: ofertas.desaparecida,
      primeraVez: ofertas.primeraVez,
      ultimaVez: ofertas.ultimaVez,
    })
    .from(ofertas)
    .leftJoin(estadosOferta, eq(estadosOferta.ofertaId, ofertas.id))
    .where(eq(ofertas.empresaId, id))
    .orderBy(
      asc(ofertas.desaparecida),
      sql`${puntuacionRecienteOferta} desc nulls last`,
      desc(ofertas.id),
    )
    .limit(LIMITE_OFERTAS_DETALLE_EMPRESA);

  const pasadasRecientes = await db
    .select({
      id: ejecuciones.id,
      inicio: ejecuciones.inicio,
      resultado: ejecuciones.resultado,
      errores: ejecuciones.errores,
    })
    .from(ejecuciones)
    .orderBy(desc(ejecuciones.inicio), desc(ejecuciones.id))
    .limit(LIMITE_PASADAS_DETALLE_EMPRESA);

  return {
    id: empresa.id,
    nombre: empresa.nombre,
    estado: empresa.estado,
    ats: empresa.ats,
    atsSlug: empresa.atsSlug,
    urlEmpleo: empresa.urlEmpleo,
    creadaEn: empresa.creadaEn,
    ofertasActivas: Number(empresa.ofertasActivas ?? 0),
    ofertas: filasOfertas,
    erroresRecientes: extraerErroresPasadasEmpresa(id, pasadasRecientes),
  };
}
