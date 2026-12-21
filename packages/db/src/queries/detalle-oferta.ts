import { desc, eq, sql } from "drizzle-orm";
import type { Db } from "../client.js";
import { detectarModalidad, type ModalidadOferta } from "../modalidad.js";
import {
  empresas,
  estadoExtraccionOfertaEnum,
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
  estadoExtraccion: EstadoExtraccionOferta | null;
  // Motivo con el que el worker descarto la oferta; null si no consta.
  motivoDescarte: string | null;
  // Ficha estructurada; null salvo que estadoExtraccion sea 'extraida'.
  ficha: FichaExtraccion | null;
}

export type EstadoExtraccionOferta = (typeof estadoExtraccionOfertaEnum.enumValues)[number];

export const CLAVES_EVIDENCIA = [
  "ubicacion",
  "modalidad",
  "sueldo",
  "experiencia",
  "idiomas",
  "contrato",
  "requisitos",
] as const;
export type ClaveEvidencia = (typeof CLAVES_EVIDENCIA)[number];

export interface IdiomaExigido {
  idioma: string;
  nivel: string | null;
  obligatorio: boolean;
}

export interface FichaExtraccion {
  extraidaEn: Date | null;
  modelo: string | null;
  zonaUbicacion: string | null;
  ubicacionNormalizada: string | null;
  modalidad: string | null;
  sueldoMin: number | null;
  sueldoMax: number | null;
  sueldoMoneda: string | null;
  sueldoPeriodo: string | null;
  experienciaAnosMin: number | null;
  experienciaAnosMax: number | null;
  contrato: string | null;
  idiomas: IdiomaExigido[];
  requisitosObligatorios: string[];
  requisitosDeseables: string[];
  evidencias: Partial<Record<ClaveEvidencia, string>>;
}

function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === "object" && valor !== null && !Array.isArray(valor);
}

// Lectura defensiva de los jsonb: una forma inesperada da vacio y los elementos mal formados se descartan.
function leerIdiomas(valor: unknown): IdiomaExigido[] {
  if (!Array.isArray(valor)) {
    return [];
  }
  const resultado: IdiomaExigido[] = [];
  for (const elemento of valor) {
    if (!esObjeto(elemento) || typeof elemento.idioma !== "string" || elemento.idioma === "") {
      continue;
    }
    resultado.push({
      idioma: elemento.idioma,
      nivel: typeof elemento.nivel === "string" ? elemento.nivel : null,
      obligatorio: elemento.obligatorio === true,
    });
  }
  return resultado;
}

function leerListaTextos(valor: unknown): string[] {
  if (!Array.isArray(valor)) {
    return [];
  }
  return valor.filter((elemento): elemento is string => typeof elemento === "string");
}

function leerEvidencias(valor: unknown): Partial<Record<ClaveEvidencia, string>> {
  const resultado: Partial<Record<ClaveEvidencia, string>> = {};
  if (!esObjeto(valor)) {
    return resultado;
  }
  for (const clave of CLAVES_EVIDENCIA) {
    const cita = valor[clave];
    if (typeof cita === "string" && cita !== "") {
      resultado[clave] = cita;
    }
  }
  return resultado;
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
      estadoExtraccion: ofertas.estadoExtraccion,
      motivoDescarte: ofertas.motivoDescarte,
      extraccion: {
        extraidaEn: ofertas.extraidaEn,
        modelo: ofertas.modeloExtraccion,
        zonaUbicacion: ofertas.zonaUbicacion,
        ubicacionNormalizada: ofertas.ubicacionNormalizada,
        modalidad: ofertas.modalidad,
        sueldoMin: ofertas.sueldoMin,
        sueldoMax: ofertas.sueldoMax,
        sueldoMoneda: ofertas.sueldoMoneda,
        sueldoPeriodo: ofertas.sueldoPeriodo,
        experienciaAnosMin: ofertas.experienciaAnosMin,
        experienciaAnosMax: ofertas.experienciaAnosMax,
        contrato: ofertas.contrato,
        idiomas: ofertas.idiomasExigidos,
        requisitosObligatorios: ofertas.requisitosObligatorios,
        requisitosDeseables: ofertas.requisitosDeseables,
        evidencias: ofertas.evidenciasExtraccion,
      },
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

  const { extraccion, ...base } = fila;
  const guardada = extraccion.modalidad;
  const ficha: FichaExtraccion | null =
    base.estadoExtraccion === "extraida"
      ? {
          extraidaEn: extraccion.extraidaEn,
          modelo: extraccion.modelo,
          zonaUbicacion: extraccion.zonaUbicacion,
          ubicacionNormalizada: extraccion.ubicacionNormalizada,
          modalidad: guardada,
          sueldoMin: extraccion.sueldoMin,
          sueldoMax: extraccion.sueldoMax,
          sueldoMoneda: extraccion.sueldoMoneda,
          sueldoPeriodo: extraccion.sueldoPeriodo,
          experienciaAnosMin: extraccion.experienciaAnosMin,
          experienciaAnosMax: extraccion.experienciaAnosMax,
          contrato: extraccion.contrato,
          idiomas: leerIdiomas(extraccion.idiomas),
          requisitosObligatorios: leerListaTextos(extraccion.requisitosObligatorios),
          requisitosDeseables: leerListaTextos(extraccion.requisitosDeseables),
          evidencias: leerEvidencias(extraccion.evidencias),
        }
      : null;

  return {
    ...base,
    ficha,
    modalidad:
      guardada === "remoto" || guardada === "hibrido" || guardada === "presencial"
        ? guardada
        : detectarModalidad({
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
