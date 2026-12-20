import { and, count, desc, eq, gte, isNull, sql } from "drizzle-orm";
import type { Db, Ejecutor } from "../client.js";
import {
  estadoExtraccionOfertaEnum,
  ofertas,
  puntuaciones,
  type NuevaOferta,
} from "../schema.js";

// Numero de fallos tras el que una oferta pasa a 'fallida' y deja de reintentarse.
export const MAX_INTENTOS_EXTRACCION = 3;

const DIAS_PENDIENTES_POR_DEFECTO = 7;
const LIMITE_POR_DEFECTO = 50;
const MILISEGUNDOS_DIA = 24 * 60 * 60 * 1000;

export type EstadoExtraccion = (typeof estadoExtraccionOfertaEnum.enumValues)[number];

// Campos extraidos por el agente. Los que no se pasan se guardan a null: una
// extraccion nueva sustituye a la anterior por completo.
export type DatosExtraccion = Partial<
  Pick<
    NuevaOferta,
    | "zonaUbicacion"
    | "ubicacionNormalizada"
    | "modalidad"
    | "sueldoMin"
    | "sueldoMax"
    | "sueldoMoneda"
    | "sueldoPeriodo"
    | "experienciaAnosMin"
    | "experienciaAnosMax"
    | "nivelPuesto"
    | "contrato"
    | "idiomasExigidos"
    | "requisitosObligatorios"
    | "requisitosDeseables"
    | "evidenciasExtraccion"
  >
>;

export interface MetadatosExtraccion {
  modelo: string;
  version: number;
  // Si no se pasa, se usa el instante actual.
  extraidaEn?: Date;
}

export interface ResultadoFalloExtraccion {
  intentos: number;
  estado: EstadoExtraccion;
}

export interface OfertaPendienteExtraccion {
  id: number;
  titulo: string;
  texto: string;
  ubicacion: string | null;
  sueldo: string | null;
  extraccionIntentos: number;
}

export interface OpcionesListarPendientes {
  // Instante de referencia para la ventana de dias. Por defecto, el actual.
  ahora?: Date;
  diasPendientes?: number;
  limite?: number;
}

const columnasExtraccion = {
  estadoExtraccion: ofertas.estadoExtraccion,
  extraidaEn: ofertas.extraidaEn,
  modeloExtraccion: ofertas.modeloExtraccion,
  versionExtraccion: ofertas.versionExtraccion,
  extraccionIntentos: ofertas.extraccionIntentos,
  zonaUbicacion: ofertas.zonaUbicacion,
  ubicacionNormalizada: ofertas.ubicacionNormalizada,
  modalidad: ofertas.modalidad,
  sueldoMin: ofertas.sueldoMin,
  sueldoMax: ofertas.sueldoMax,
  sueldoMoneda: ofertas.sueldoMoneda,
  sueldoPeriodo: ofertas.sueldoPeriodo,
  experienciaAnosMin: ofertas.experienciaAnosMin,
  experienciaAnosMax: ofertas.experienciaAnosMax,
  nivelPuesto: ofertas.nivelPuesto,
  contrato: ofertas.contrato,
  idiomasExigidos: ofertas.idiomasExigidos,
  requisitosObligatorios: ofertas.requisitosObligatorios,
  requisitosDeseables: ofertas.requisitosDeseables,
  evidenciasExtraccion: ofertas.evidenciasExtraccion,
};

// Guarda una extraccion correcta. No toca titulo, texto, ubicacion ni sueldo, ni
// el contador de intentos.
export async function guardarExtraccion(
  db: Ejecutor,
  ofertaId: number,
  datos: DatosExtraccion,
  metadatos: MetadatosExtraccion,
): Promise<void> {
  await db
    .update(ofertas)
    .set({
      estadoExtraccion: "extraida",
      extraidaEn: metadatos.extraidaEn ?? new Date(),
      modeloExtraccion: metadatos.modelo,
      versionExtraccion: metadatos.version,
      zonaUbicacion: datos.zonaUbicacion ?? null,
      ubicacionNormalizada: datos.ubicacionNormalizada ?? null,
      modalidad: datos.modalidad ?? null,
      sueldoMin: datos.sueldoMin ?? null,
      sueldoMax: datos.sueldoMax ?? null,
      sueldoMoneda: datos.sueldoMoneda ?? null,
      sueldoPeriodo: datos.sueldoPeriodo ?? null,
      experienciaAnosMin: datos.experienciaAnosMin ?? null,
      experienciaAnosMax: datos.experienciaAnosMax ?? null,
      nivelPuesto: datos.nivelPuesto ?? null,
      contrato: datos.contrato ?? null,
      idiomasExigidos: datos.idiomasExigidos ?? null,
      requisitosObligatorios: datos.requisitosObligatorios ?? null,
      requisitosDeseables: datos.requisitosDeseables ?? null,
      evidenciasExtraccion: datos.evidenciasExtraccion ?? null,
    })
    .where(eq(ofertas.id, ofertaId));
}

// Marca una oferta que ya existia en una pasada anterior y no se extrae.
export async function marcarDescartadaPrevio(db: Db, ofertaId: number): Promise<void> {
  await db
    .update(ofertas)
    .set({ estadoExtraccion: "descartada_previo" })
    .where(eq(ofertas.id, ofertaId));
}

// Devuelve a 'pendiente' una oferta, sin tocar el contador de intentos.
export async function marcarExtraccionPendiente(db: Db, ofertaId: number): Promise<void> {
  await db
    .update(ofertas)
    .set({ estadoExtraccion: "pendiente" })
    .where(eq(ofertas.id, ofertaId));
}

// Suma un fallo y calcula el estado en la misma sentencia UPDATE: la fila queda
// bloqueada durante el cambio, asi que los fallos concurrentes no se pierden.
export async function registrarFalloExtraccion(
  db: Db,
  ofertaId: number,
): Promise<ResultadoFalloExtraccion> {
  const [fila] = await db
    .update(ofertas)
    .set({
      extraccionIntentos: sql`${ofertas.extraccionIntentos} + 1`,
      estadoExtraccion: sql`CASE WHEN ${ofertas.extraccionIntentos} + 1 >= ${MAX_INTENTOS_EXTRACCION} THEN 'fallida'::estado_extraccion_oferta ELSE 'pendiente'::estado_extraccion_oferta END`,
    })
    .where(eq(ofertas.id, ofertaId))
    .returning({
      intentos: ofertas.extraccionIntentos,
      estado: ofertas.estadoExtraccion,
    });

  if (!fila || fila.estado === null) {
    throw new Error(`[ERROR] registrarFalloExtraccion no actualizo la oferta ${ofertaId}`);
  }
  return { intentos: fila.intentos, estado: fila.estado };
}

// Ofertas pendientes de extraer, no desaparecidas y vistas por primera vez dentro
// de la ventana. Ordenadas de la mas reciente a la mas antigua.
export async function listarOfertasPendientesExtraccion(
  db: Db,
  opciones: OpcionesListarPendientes = {},
): Promise<OfertaPendienteExtraccion[]> {
  const ahora = opciones.ahora ?? new Date();
  const dias = opciones.diasPendientes ?? DIAS_PENDIENTES_POR_DEFECTO;
  const limite = opciones.limite ?? LIMITE_POR_DEFECTO;
  const desde = new Date(ahora.getTime() - dias * MILISEGUNDOS_DIA);

  return db
    .select({
      id: ofertas.id,
      titulo: ofertas.titulo,
      texto: ofertas.texto,
      ubicacion: ofertas.ubicacion,
      sueldo: ofertas.sueldo,
      extraccionIntentos: ofertas.extraccionIntentos,
    })
    .from(ofertas)
    .where(
      and(
        eq(ofertas.estadoExtraccion, "pendiente"),
        eq(ofertas.desaparecida, false),
        gte(ofertas.primeraVez, desde),
      ),
    )
    .orderBy(desc(ofertas.primeraVez), desc(ofertas.id))
    .limit(limite);
}

// Llamadas a claude -p por extraccion desde el instante indicado (incluido). Cuenta una
// llamada por oferta extraida desde `desde` y una por puntuacion legacy (oferta sin
// extraccion, extraida_en NULL). Una oferta con extraccion y puntuacion cuenta una sola vez:
// la puntuacion de una oferta extraida no entra en la segunda consulta.
export async function contarLlamadasExtraccionDesde(db: Db, desde: Date): Promise<number> {
  const [extraidas, legacy] = await Promise.all([
    db
      .select({ total: count() })
      .from(ofertas)
      .where(gte(ofertas.extraidaEn, desde)),
    db
      .select({ total: count() })
      .from(puntuaciones)
      .innerJoin(ofertas, eq(puntuaciones.ofertaId, ofertas.id))
      .where(and(gte(puntuaciones.creadaEn, desde), isNull(ofertas.extraidaEn))),
  ]);

  return (extraidas[0]?.total ?? 0) + (legacy[0]?.total ?? 0);
}

export interface OfertaReextraible {
  id: number;
  ats: string;
  atsSlug: string;
  idExterno: string;
  titulo: string;
  texto: string;
  ubicacion: string | null;
  sueldo: string | null;
  url: string;
}

// Datos guardados de una oferta para volver a extraerla, o null si no existe. No filtra por
// estado de extraccion ni por desaparecida.
export async function obtenerOfertaReextraible(
  db: Db,
  ofertaId: number,
): Promise<OfertaReextraible | null> {
  const [fila] = await db
    .select({
      id: ofertas.id,
      ats: ofertas.ats,
      atsSlug: ofertas.atsSlug,
      idExterno: ofertas.idExterno,
      titulo: ofertas.titulo,
      texto: ofertas.texto,
      ubicacion: ofertas.ubicacion,
      sueldo: ofertas.sueldo,
      url: ofertas.url,
    })
    .from(ofertas)
    .where(eq(ofertas.id, ofertaId));
  return fila ?? null;
}

// Columnas de extraccion de una oferta, o null si no existe.
export async function obtenerExtraccionOferta(db: Db, ofertaId: number) {
  const [fila] = await db
    .select(columnasExtraccion)
    .from(ofertas)
    .where(eq(ofertas.id, ofertaId));
  return fila ?? null;
}
