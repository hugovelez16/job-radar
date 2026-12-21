import type { OfertaReextraible } from "@job-radar/db";
import type { Ats, OfertaNormalizada } from "./connectors/types.js";
import {
  aDatosExtraccion,
  esRechazada,
  motivoDePuntuacion,
  motivoDescarte,
  type DependenciasPuntuacion,
  type Logger,
  type PuntuacionAGuardar,
  type RepositorioPasada,
} from "./run.js";
import {
  puntuarOferta,
  type OpcionesPuntuacion,
  type RazonSinPuntuar,
  type ResultadoPuntuacion,
} from "./scoring/claude.js";
import { VERSION_EXTRACCION } from "./scoring/extraccion.js";
import type { Perfil } from "./scoring/perfil.js";

// Maximo de ofertas por lote: cada una consume una llamada a claude -p.
export const MAX_LOTE_REEXTRACCION = 10;

export type FuncionPuntuarOferta = (
  oferta: OfertaNormalizada,
  perfil: Perfil,
  opciones: OpcionesPuntuacion,
) => Promise<ResultadoPuntuacion>;

export interface DependenciasReextraccion {
  obtenerOferta: (ofertaId: number) => Promise<OfertaReextraible | null>;
  repositorio: Pick<RepositorioPasada, "guardarExtraccionYPuntuar" | "guardarExtraccionYDescartar">;
  puntuacion: Pick<DependenciasPuntuacion, "perfil" | "opciones">;
  // Por defecto, la puntuacion real con claude -p.
  puntuar?: FuncionPuntuarOferta;
  ahora?: () => Date;
  log?: Pick<Logger, "info" | "warn">;
}

export type ResultadoReextraccion =
  | { estado: "no_encontrada"; ofertaId: number }
  | {
      estado: "reextraida";
      ofertaId: number;
      version: number;
      modelo: string;
      puntuacionPuntuada: boolean;
      descartada: boolean;
      avisos: string[];
    }
  | { estado: "sin_reextraer"; ofertaId: number; razon: RazonSinPuntuar; detalle: string };

const LOG_POR_DEFECTO: Pick<Logger, "info" | "warn"> = {
  info: (mensaje) => console.info(mensaje),
  warn: (mensaje) => console.warn(mensaje),
};

function aOfertaNormalizada(fila: OfertaReextraible): OfertaNormalizada {
  return {
    // El ats se guardo desde un conector, asi que es uno de los valores de Ats.
    ats: fila.ats as Ats,
    slug: fila.atsSlug,
    idExterno: fila.idExterno,
    titulo: fila.titulo,
    texto: fila.texto,
    ubicacion: fila.ubicacion ?? "",
    url: fila.url,
    ...(fila.sueldo !== null ? { sueldo: fila.sueldo } : {}),
  };
}

// Vuelve a extraer y puntuar una oferta ya guardada con su texto almacenado: ninguna peticion
// HTTP, una llamada a claude -p que consume el tope diario. Un fallo no escribe nada: no suma
// intentos ni cambia el estado de la oferta. Los errores de base de datos al guardar se propagan.
export async function reextraerOferta(
  ofertaId: number,
  deps: DependenciasReextraccion,
): Promise<ResultadoReextraccion> {
  const log = deps.log ?? LOG_POR_DEFECTO;
  const ahora = deps.ahora ?? (() => new Date());
  const puntuar = deps.puntuar ?? puntuarOferta;

  const fila = await deps.obtenerOferta(ofertaId);
  if (fila === null) {
    log.info(`[INFO] Oferta ${ofertaId} no encontrada, no se reextrae`);
    return { estado: "no_encontrada", ofertaId };
  }

  const resultado = await puntuar(aOfertaNormalizada(fila), deps.puntuacion.perfil, deps.puntuacion.opciones);
  if (resultado.estado === "sin_puntuar") {
    log.info(`[INFO] Oferta ${ofertaId} sin reextraer: ${resultado.razon}`);
    return { estado: "sin_reextraer", ofertaId, razon: resultado.razon, detalle: resultado.detalle };
  }

  for (const aviso of resultado.avisosEvidencia) {
    log.warn(`[WARNING] Oferta ${ofertaId} con aviso de evidencia: ${aviso}`);
  }

  const datos = aDatosExtraccion(resultado.datosExtraidos);
  const metadatos = { modelo: resultado.modelo, version: VERSION_EXTRACCION, extraidaEn: ahora() };

  if (resultado.filtroDuro.decision === "descartar") {
    await deps.repositorio.guardarExtraccionYDescartar(
      ofertaId,
      datos,
      metadatos,
      motivoDescarte(resultado.filtroDuro.motivos),
    );
    log.info(`[INFO] Oferta ${ofertaId} reextraida y descartada por el filtro duro`);
    return {
      estado: "reextraida",
      ofertaId,
      version: VERSION_EXTRACCION,
      modelo: resultado.modelo,
      puntuacionPuntuada: false,
      descartada: true,
      avisos: resultado.avisosEvidencia,
    };
  }

  const rechazada = esRechazada(resultado);
  const puntuacion: PuntuacionAGuardar = {
    puntuacion: resultado.puntuacion,
    motivo: motivoDePuntuacion(resultado),
    modelo: resultado.modelo,
    desglose: resultado.desglose,
    ...(rechazada ? { rechazada: true } : {}),
    ...(resultado.resumen !== undefined ? { resumen: resultado.resumen } : {}),
  };
  // La puntuacion solo se inserta si la oferta no tenia una: una existente no se sobrescribe.
  await deps.repositorio.guardarExtraccionYPuntuar(ofertaId, datos, metadatos, puntuacion);
  log.info(`[INFO] Oferta ${ofertaId} reextraida (version ${VERSION_EXTRACCION}, modelo ${resultado.modelo})`);
  return {
    estado: "reextraida",
    ofertaId,
    version: VERSION_EXTRACCION,
    modelo: resultado.modelo,
    puntuacionPuntuada: true,
    descartada: false,
    avisos: resultado.avisosEvidencia,
  };
}

// Procesa los ids en orden y de uno en uno. Valida todo el lote antes de llamar a nadie.
export async function reextraerLote(
  ids: number[],
  deps: DependenciasReextraccion,
): Promise<ResultadoReextraccion[]> {
  if (ids.length > MAX_LOTE_REEXTRACCION) {
    throw new Error(`[ERROR] Lote de ${ids.length} ofertas: el maximo es ${MAX_LOTE_REEXTRACCION}`);
  }
  if (ids.some((id) => !Number.isInteger(id) || id <= 0)) {
    throw new Error("[ERROR] Los ids de oferta deben ser enteros positivos");
  }
  if (new Set(ids).size !== ids.length) {
    throw new Error("[ERROR] Hay ids de oferta repetidos");
  }

  const resultados: ResultadoReextraccion[] = [];
  for (const id of ids) {
    resultados.push(await reextraerOferta(id, deps));
  }
  return resultados;
}
