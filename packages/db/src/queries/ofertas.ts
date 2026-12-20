import { sql } from "drizzle-orm";
import type { Db } from "../client.js";
import { ofertas } from "../schema.js";
import type { EstadoExtraccion } from "./extraccion.js";

export interface EntradaOferta {
  empresaId: number;
  ats: string;
  atsSlug: string;
  idExterno: string;
  titulo: string;
  texto: string;
  ubicacion?: string | null;
  sueldo?: string | null;
  url: string;
  // Instante de la pasada que ha visto la oferta. Si no se pasa, se usa el actual.
  visto?: Date;
  // Estado de extraccion con el que nace la oferta. Solo aplica al alta: en una
  // re-visita la oferta conserva el suyo.
  estadoExtraccionInicial?: EstadoExtraccion;
}

export interface ResultadoUpsertOferta {
  id: number;
  // true si la fila se ha insertado en esta llamada, false si ya existia.
  creada: boolean;
}

// Inserta la oferta o, si ya existe por (ats, atsSlug, idExterno), actualiza
// sus datos y avanza ultimaVez. primeraVez solo se fija en el alta.
export async function upsertOferta(db: Db, entrada: EntradaOferta): Promise<ResultadoUpsertOferta> {
  const instante = entrada.visto ?? new Date();

  const [fila] = await db
    .insert(ofertas)
    .values({
      empresaId: entrada.empresaId,
      ats: entrada.ats,
      atsSlug: entrada.atsSlug,
      idExterno: entrada.idExterno,
      titulo: entrada.titulo,
      texto: entrada.texto,
      ubicacion: entrada.ubicacion ?? null,
      sueldo: entrada.sueldo ?? null,
      url: entrada.url,
      primeraVez: instante,
      ultimaVez: instante,
      // Solo en el alta: el onConflictDoUpdate de abajo no lo toca.
      estadoExtraccion: entrada.estadoExtraccionInicial ?? null,
    })
    .onConflictDoUpdate({
      target: [ofertas.ats, ofertas.atsSlug, ofertas.idExterno],
      set: {
        titulo: entrada.titulo,
        texto: entrada.texto,
        ubicacion: entrada.ubicacion ?? null,
        sueldo: entrada.sueldo ?? null,
        url: entrada.url,
        ultimaVez: instante,
        desaparecida: false,
      },
    })
    .returning({
      id: ofertas.id,
      // En un INSERT ... ON CONFLICT, xmax vale 0 solo en las filas insertadas.
      creada: sql<boolean>`(xmax = 0)`.as("creada"),
    });

  if (!fila) {
    throw new Error("[ERROR] upsertOferta no devolvio ninguna fila");
  }
  return { id: fila.id, creada: fila.creada };
}
