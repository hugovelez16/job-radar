import { and, asc, eq, gte } from "drizzle-orm";
import type { Db } from "../client.js";
import { empresas } from "../schema.js";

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
