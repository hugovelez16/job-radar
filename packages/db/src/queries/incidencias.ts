import { createHash } from "node:crypto";
import { and, asc, count, eq, getTableColumns, gte, isNull, sql } from "drizzle-orm";
import type { Db } from "../client.js";
import {
  ajustes,
  incidencias,
  incidenciasEventos,
  type EstadoIncidencia,
  type Incidencia,
  type IncidenciaEvento,
} from "../schema.js";

/** Clave del ajuste que activa o apaga el agente de incidencias. */
export const AJUSTE_INCIDENCIAS_ACTIVO = "incidencias_activo";

/** Tamano maximo, en bytes, del paquete saneado de una incidencia. */
const TAMANO_MAXIMO_PAQUETE = 16384;

export const ESTADOS_INCIDENCIA: readonly EstadoIncidencia[] = [
  "nuevo",
  "diagnosticando",
  "explicado",
  "issue_creada",
  "en_pr",
  "observando",
  "resuelta",
  "escalada",
  "ignorada",
];

// Maquina de estados cerrada. `resuelta` desde `explicado` o `escalada` es el cierre de
// incidencias sin PR (externo, configuracion, catalogo fijo); la exigencia de PR fusionado
// para el camino por `observando` la aplica la API de incidencias (ADR-0007, issue 3).
export const TRANSICIONES_INCIDENCIA: Readonly<
  Record<EstadoIncidencia, readonly EstadoIncidencia[]>
> = {
  nuevo: ["diagnosticando", "escalada", "ignorada"],
  diagnosticando: ["explicado", "nuevo", "escalada"],
  explicado: ["issue_creada", "resuelta", "escalada", "ignorada"],
  issue_creada: ["en_pr", "escalada", "ignorada"],
  en_pr: ["observando", "issue_creada", "escalada", "ignorada"],
  observando: ["resuelta", "issue_creada", "escalada", "ignorada"],
  resuelta: [],
  escalada: ["resuelta", "ignorada"],
  ignorada: [],
};

export interface EntradaHuella {
  componente: string;
  tipo: string;
  codigo?: string | null;
  mensaje: string;
}

/**
 * Normaliza un mensaje para que dos errores que solo difieren en rutas, ids,
 * fechas o numeros den el mismo texto.
 */
export function normalizarMensaje(mensaje: string): string {
  return mensaje
    .toLowerCase()
    .replace(/[a-z]:\\[^\s]*|(?:[\w.~@-]*\/)+[\w.~@-]+/g, "<ruta>")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g, "<id>")
    .replace(
      /\d{4}-\d{2}-\d{2}(?:[t ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:z|[+-]\d{2}:?\d{2})?)?/g,
      "<fecha>",
    )
    .replace(/\b[0-9a-f]{8,}\b/g, "<id>")
    .replace(/\d+/g, "<n>")
    .replace(/\s+/g, " ")
    .trim();
}

/** Huella sha256 (hex) de la incidencia a partir de componente, tipo, codigo y mensaje normalizado. */
export function calcularHuella(entrada: EntradaHuella): string {
  const base = [
    entrada.componente,
    entrada.tipo,
    entrada.codigo ?? "",
    normalizarMensaje(entrada.mensaje),
  ].join("\n");
  return createHash("sha256").update(base).digest("hex");
}

export interface DatosIncidencia {
  componente: string;
  tipo: string;
  codigo?: string | null;
  mensaje: string;
  paquete: unknown;
  ahora?: Date;
}

/**
 * Registra una incidencia deduplicada por huella en un solo statement: si ya existe
 * suma una aparicion y actualiza ultima_vez sin tocar estado, paquete ni intentos.
 */
export async function registrarIncidencia(
  db: Db,
  datos: DatosIncidencia,
): Promise<{ incidencia: Incidencia; nueva: boolean }> {
  const serializado = JSON.stringify(datos.paquete);
  if (serializado === undefined) {
    throw new Error("[ERROR] el paquete de la incidencia no es serializable");
  }
  if (Buffer.byteLength(serializado, "utf8") > TAMANO_MAXIMO_PAQUETE) {
    throw new Error(
      `[ERROR] el paquete de la incidencia supera el maximo de ${TAMANO_MAXIMO_PAQUETE} bytes`,
    );
  }

  const ahora = datos.ahora ?? new Date();
  const huella = calcularHuella(datos);
  const [fila] = await db
    .insert(incidencias)
    .values({
      huella,
      componente: datos.componente,
      tipo: datos.tipo,
      codigo: datos.codigo ?? null,
      paquete: datos.paquete,
      primeraVez: ahora,
      ultimaVez: ahora,
      creadaEn: ahora,
      actualizadaEn: ahora,
    })
    .onConflictDoUpdate({
      target: incidencias.huella,
      set: {
        apariciones: sql`${incidencias.apariciones} + 1`,
        ultimaVez: ahora,
        actualizadaEn: ahora,
      },
    })
    .returning({ ...getTableColumns(incidencias), esNueva: sql<boolean>`(xmax = 0)` });
  if (!fila) {
    throw new Error("[ERROR] registrarIncidencia no devolvio ninguna fila");
  }
  const { esNueva, ...incidencia } = fila;
  return { incidencia, nueva: esNueva };
}

export async function obtenerIncidencia(db: Db, id: number): Promise<Incidencia | null> {
  const [fila] = await db.select().from(incidencias).where(eq(incidencias.id, id)).limit(1);
  return fila ?? null;
}

export async function listarIncidenciasPorEstado(
  db: Db,
  estado: EstadoIncidencia,
  limite = 50,
): Promise<Incidencia[]> {
  return db
    .select()
    .from(incidencias)
    .where(eq(incidencias.estado, estado))
    .orderBy(asc(incidencias.ultimaVez), asc(incidencias.id))
    .limit(limite);
}

export async function contarIncidenciasNuevasDesde(db: Db, desde: Date): Promise<number> {
  const [fila] = await db
    .select({ total: count() })
    .from(incidencias)
    .where(gte(incidencias.primeraVez, desde));
  return fila?.total ?? 0;
}

/** Suma los intentos de todas las incidencias con el mismo componente y codigo. */
export async function contarIntentosCausa(
  db: Db,
  causa: { componente: string; codigo: string | null },
): Promise<number> {
  const [fila] = await db
    .select({ total: sql<number>`coalesce(sum(${incidencias.intentos}), 0)::int` })
    .from(incidencias)
    .where(
      and(
        eq(incidencias.componente, causa.componente),
        causa.codigo === null ? isNull(incidencias.codigo) : eq(incidencias.codigo, causa.codigo),
      ),
    );
  return fila?.total ?? 0;
}

/** Unica via para subir `intentos`: incremento atomico. */
export async function registrarIntento(
  db: Db,
  id: number,
  ahora: Date = new Date(),
): Promise<Incidencia> {
  const [fila] = await db
    .update(incidencias)
    .set({ intentos: sql`${incidencias.intentos} + 1`, actualizadaEn: ahora })
    .where(eq(incidencias.id, id))
    .returning();
  if (!fila) {
    throw new Error(`[ERROR] la incidencia ${id} no existe`);
  }
  return fila;
}

export interface TransicionIncidencia {
  id: number;
  a: EstadoIncidencia;
  issueNumero?: number;
  prNumero?: number;
  shaArreglo?: string;
  resultado?: string;
  causaProbable?: string;
  clasificacion?: Incidencia["clasificacion"];
  ahora?: Date;
}

export class TransicionIncidenciaInvalidaError extends Error {
  constructor(
    mensaje: string,
    readonly motivo: "inexistente" | "transicion" | "requisito" | "concurrencia",
  ) {
    super(mensaje);
    this.name = "TransicionIncidenciaInvalidaError";
  }
}

/**
 * Cambia el estado de una incidencia validando la tabla de transiciones y los
 * requisitos de cada estado. Usa compare-and-set sobre el estado previo y nunca
 * modifica `intentos` ni `apariciones`.
 */
export async function transicionarIncidencia(
  db: Db,
  t: TransicionIncidencia,
): Promise<Incidencia> {
  return db.transaction(async (tx) => {
    const [actual] = await tx.select().from(incidencias).where(eq(incidencias.id, t.id)).limit(1);
    if (!actual) {
      throw new TransicionIncidenciaInvalidaError(
        `[ERROR] la incidencia ${t.id} no existe`,
        "inexistente",
      );
    }
    if (!TRANSICIONES_INCIDENCIA[actual.estado].includes(t.a)) {
      throw new TransicionIncidenciaInvalidaError(
        `[ERROR] transicion no permitida: ${actual.estado} -> ${t.a}`,
        "transicion",
      );
    }
    const issueNumero = t.issueNumero ?? actual.issueNumero;
    const prNumero = t.prNumero ?? actual.prNumero;
    if (t.a === "issue_creada" && issueNumero === null) {
      throw new TransicionIncidenciaInvalidaError(
        "[ERROR] issue_creada exige issue_numero",
        "requisito",
      );
    }
    if ((t.a === "en_pr" || t.a === "observando") && prNumero === null) {
      throw new TransicionIncidenciaInvalidaError(`[ERROR] ${t.a} exige pr_numero`, "requisito");
    }

    const [fila] = await tx
      .update(incidencias)
      .set({
        estado: t.a,
        actualizadaEn: t.ahora ?? new Date(),
        ...(t.issueNumero !== undefined && { issueNumero: t.issueNumero }),
        ...(t.prNumero !== undefined && { prNumero: t.prNumero }),
        ...(t.shaArreglo !== undefined && { shaArreglo: t.shaArreglo }),
        ...(t.resultado !== undefined && { resultado: t.resultado }),
        ...(t.causaProbable !== undefined && { causaProbable: t.causaProbable }),
        ...(t.clasificacion !== undefined && { clasificacion: t.clasificacion }),
      })
      .where(and(eq(incidencias.id, t.id), eq(incidencias.estado, actual.estado)))
      .returning();
    if (!fila) {
      throw new TransicionIncidenciaInvalidaError(
        `[ERROR] la incidencia ${t.id} cambio de estado durante la transicion`,
        "concurrencia",
      );
    }
    return fila;
  });
}

export async function registrarEventoIncidencia(
  db: Db,
  e: { incidenciaId: number; tipo: IncidenciaEvento["tipo"]; texto: string; ahora?: Date },
): Promise<IncidenciaEvento> {
  const [fila] = await db
    .insert(incidenciasEventos)
    .values({
      incidenciaId: e.incidenciaId,
      tipo: e.tipo,
      texto: e.texto,
      ...(e.ahora !== undefined && { creadoEn: e.ahora }),
    })
    .returning();
  if (!fila) {
    throw new Error("[ERROR] registrarEventoIncidencia no devolvio ninguna fila");
  }
  return fila;
}

export async function listarEventosIncidencia(
  db: Db,
  incidenciaId: number,
): Promise<IncidenciaEvento[]> {
  return db
    .select()
    .from(incidenciasEventos)
    .where(eq(incidenciasEventos.incidenciaId, incidenciaId))
    .orderBy(asc(incidenciasEventos.creadoEn), asc(incidenciasEventos.id));
}

export async function obtenerAjuste(db: Db, clave: string): Promise<string | null> {
  const [fila] = await db.select().from(ajustes).where(eq(ajustes.clave, clave)).limit(1);
  return fila?.valor ?? null;
}

export async function guardarAjuste(
  db: Db,
  clave: string,
  valor: string,
  ahora: Date = new Date(),
): Promise<void> {
  await db
    .insert(ajustes)
    .values({ clave, valor, actualizadoEn: ahora })
    .onConflictDoUpdate({ target: ajustes.clave, set: { valor, actualizadoEn: ahora } });
}
