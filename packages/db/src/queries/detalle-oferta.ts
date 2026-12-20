import { desc, eq, sql } from "drizzle-orm";
import type { Db } from "../client.js";
import { detectarModalidad, type ModalidadOferta } from "../modalidad.js";
import {
  empresas,
  estadoOfertaEnum,
  estadosOferta,
  ofertas,
  puntuaciones,
  type DesglosePuntuacion,
} from "../schema.js";

export type EstadoDetalleOferta = (typeof estadoOfertaEnum.enumValues)[number];

export interface DetalleOferta {
  id: number;
  titulo: string;
  empresa: string;
  ubicacion: string | null;
  modalidad: ModalidadOferta;
  sueldo: string | null;
  url: string;
  texto: string;
  primeraVez: Date;
  ultimaVez: Date;
  desaparecida: boolean;
  estado: EstadoDetalleOferta;
  notas: string | null;
  puntuacion: number | null;
  motivo: string | null;
  modelo: string | null;
  // Desglose de la puntuacion mas reciente; null si no hay puntuacion o es anterior al baremo.
  desglose: DesglosePuntuacion | null;
  // Resumen de la puntuacion mas reciente; null si no hay puntuacion o no tiene resumen.
  resumen: string | null;
}

export interface EstadoYNotas {
  estado: EstadoDetalleOferta;
  notas: string | null;
}

// Una oferta sin fila en estados_oferta cuenta como 'nueva'.
const estadoEfectivo = sql<EstadoDetalleOferta>`coalesce(${estadosOferta.estado}, 'nueva')`;

/**
 * Datos completos de una oferta para la pagina de detalle, o null si no existe.
 * La puntuacion es la mas reciente (creada_en desc, id desc).
 */
export async function obtenerDetalleOferta(db: Db, id: number): Promise<DetalleOferta | null> {
  const [fila] = await db
    .select({
      id: ofertas.id,
      titulo: ofertas.titulo,
      empresa: empresas.nombre,
      ubicacion: ofertas.ubicacion,
      sueldo: ofertas.sueldo,
      url: ofertas.url,
      texto: ofertas.texto,
      primeraVez: ofertas.primeraVez,
      ultimaVez: ofertas.ultimaVez,
      desaparecida: ofertas.desaparecida,
      estado: estadoEfectivo,
      notas: estadosOferta.notas,
    })
    .from(ofertas)
    .innerJoin(empresas, eq(empresas.id, ofertas.empresaId))
    .leftJoin(estadosOferta, eq(estadosOferta.ofertaId, ofertas.id))
    .where(eq(ofertas.id, id))
    .limit(1);
  if (!fila) {
    return null;
  }

  const [puntuacion] = await db
    .select({
      puntuacion: puntuaciones.puntuacion,
      motivo: puntuaciones.motivo,
      modelo: puntuaciones.modelo,
      desglose: puntuaciones.desglose,
      resumen: puntuaciones.resumen,
    })
    .from(puntuaciones)
    .where(eq(puntuaciones.ofertaId, id))
    .orderBy(desc(puntuaciones.creadaEn), desc(puntuaciones.id))
    .limit(1);

  return {
    ...fila,
    modalidad: detectarModalidad({
      ubicacion: fila.ubicacion,
      titulo: fila.titulo,
      texto: fila.texto,
    }),
    puntuacion: puntuacion?.puntuacion ?? null,
    motivo: puntuacion?.motivo ?? null,
    modelo: puntuacion?.modelo ?? null,
    desglose: puntuacion?.desglose ?? null,
    resumen: puntuacion?.resumen ?? null,
  };
}

/**
 * Crea o actualiza el estado y las notas de la oferta.
 * Devuelve false sin escribir nada si la oferta no existe.
 */
export async function guardarEstadoYNotas(
  db: Db,
  ofertaId: number,
  datos: EstadoYNotas,
): Promise<boolean> {
  const [oferta] = await db
    .select({ id: ofertas.id })
    .from(ofertas)
    .where(eq(ofertas.id, ofertaId))
    .limit(1);
  if (!oferta) {
    return false;
  }

  await db
    .insert(estadosOferta)
    .values({
      ofertaId,
      estado: datos.estado,
      notas: datos.notas,
      actualizadoEn: new Date(),
    })
    .onConflictDoUpdate({
      target: estadosOferta.ofertaId,
      set: {
        estado: datos.estado,
        notas: datos.notas,
        actualizadoEn: new Date(),
      },
    });
  return true;
}
