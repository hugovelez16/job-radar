import type { Db } from "../client.js";
import { empresas } from "../schema.js";

export interface EntradaCandidata {
  nombre: string;
  ats: string | null;
  atsSlug: string | null;
  urlEmpleo: string;
}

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
