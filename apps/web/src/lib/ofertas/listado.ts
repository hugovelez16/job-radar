import {
  estadoOfertaEnum,
  MODALIDADES_FILTRABLES,
  type EstadoListaOferta,
  type FiltroListaOfertas,
  type ModalidadFiltrable,
  type ModalidadOferta,
} from "@job-radar/db";

export const ESTADOS_OFERTA = estadoOfertaEnum.enumValues;
export const MODALIDADES_OFERTA = MODALIDADES_FILTRABLES;
export const ESTADO_FILTRO_TODAS = "todas" as const;
export const ETIQUETA_FILTRO_POR_DEFECTO = "Todas excepto descartadas y rechazadas";
export const MAX_BUSQUEDA = 120;
export const UMBRAL_PUNTUACION_ALTA = 80;
export const UMBRAL_PUNTUACION_MEDIA = 50;

export type FiltroEstadoOfertas = EstadoListaOferta | typeof ESTADO_FILTRO_TODAS;

export interface ParametrosListaRaw {
  estado?: string | string[];
  q?: string | string[];
  modalidad?: string | string[];
  pagina?: string | string[];
}

export interface FiltrosListaOfertas {
  estado?: FiltroEstadoOfertas;
  q: string;
  modalidad?: ModalidadFiltrable;
  pagina: number;
}

export type NivelPuntuacion = "alta" | "media" | "baja" | "ninguna";

export interface ClasificacionPuntuacion {
  nivel: NivelPuntuacion;
  texto: string;
}

const ETIQUETAS_ESTADO: Record<EstadoListaOferta, string> = {
  nueva: "Nueva",
  interesa: "Interesa",
  aplicada: "Aplicada",
  entrevista: "Entrevista",
  descartada: "Descartada",
  rechazada_por_agente: "Rechazada por el agente",
};

function cadenaSimple(valor: string | string[] | undefined): string | undefined {
  return typeof valor === "string" ? valor : undefined;
}

function parsearEstado(valor: string | string[] | undefined): FiltroEstadoOfertas | undefined {
  const texto = cadenaSimple(valor);
  if (texto === ESTADO_FILTRO_TODAS) {
    return ESTADO_FILTRO_TODAS;
  }
  return ESTADOS_OFERTA.find((estado) => estado === texto);
}

function parsearModalidad(valor: string | string[] | undefined): ModalidadFiltrable | undefined {
  const texto = cadenaSimple(valor);
  return MODALIDADES_OFERTA.find((modalidad) => modalidad === texto);
}

function parsearPagina(valor: string | string[] | undefined): number {
  const texto = cadenaSimple(valor)?.trim();
  if (!texto || !/^\d+$/.test(texto)) {
    return 1;
  }
  const numero = Number(texto);
  if (!Number.isSafeInteger(numero) || numero < 1) {
    return 1;
  }
  return numero;
}

export function parsearFiltrosOfertas(params: ParametrosListaRaw): FiltrosListaOfertas {
  const qRaw = cadenaSimple(params.q) ?? "";
  return {
    estado: parsearEstado(params.estado),
    q: qRaw.trim().slice(0, MAX_BUSQUEDA),
    modalidad: parsearModalidad(params.modalidad),
    pagina: parsearPagina(params.pagina),
  };
}

export function construirFiltroConsultaOfertas(
  filtros: Pick<FiltrosListaOfertas, "estado" | "q" | "modalidad">,
): Pick<FiltroListaOfertas, "estado" | "incluirDescartadas" | "busqueda" | "modalidad"> {
  const busqueda = filtros.q || undefined;
  if (filtros.estado === ESTADO_FILTRO_TODAS) {
    return {
      incluirDescartadas: true,
      busqueda,
      modalidad: filtros.modalidad,
    };
  }
  return {
    estado: filtros.estado,
    busqueda,
    modalidad: filtros.modalidad,
  };
}

export function construirUrlOfertas(opciones: {
  estado?: FiltroEstadoOfertas;
  q?: string;
  modalidad?: ModalidadFiltrable;
  pagina?: number;
}): string {
  const search = new URLSearchParams();
  if (opciones.estado) {
    search.set("estado", opciones.estado);
  }
  const q = opciones.q?.trim() ?? "";
  if (q !== "") {
    search.set("q", q);
  }
  if (opciones.modalidad) {
    search.set("modalidad", opciones.modalidad);
  }
  if (opciones.pagina && opciones.pagina > 1) {
    search.set("pagina", String(opciones.pagina));
  }
  const query = search.toString();
  return query === "" ? "/ofertas" : `/ofertas?${query}`;
}

export function clasificarPuntuacion(puntuacion: number | null): ClasificacionPuntuacion {
  if (puntuacion === null) {
    return { nivel: "ninguna", texto: "Sin puntuar" };
  }
  if (puntuacion >= UMBRAL_PUNTUACION_ALTA) {
    return { nivel: "alta", texto: String(puntuacion) };
  }
  if (puntuacion >= UMBRAL_PUNTUACION_MEDIA) {
    return { nivel: "media", texto: String(puntuacion) };
  }
  return { nivel: "baja", texto: String(puntuacion) };
}

export function etiquetaEstado(estado: EstadoListaOferta): string {
  return ETIQUETAS_ESTADO[estado];
}

const ETIQUETAS_MODALIDAD: Record<ModalidadFiltrable, string> = {
  remoto: "Remoto",
  hibrido: "Hibrido",
  presencial: "Presencial",
};

export function etiquetaModalidad(modalidad: ModalidadOferta): string | null {
  return modalidad === "desconocida" ? null : ETIQUETAS_MODALIDAD[modalidad];
}

export function etiquetaFiltroEstado(estado: FiltroEstadoOfertas): string {
  if (estado === ESTADO_FILTRO_TODAS) {
    return "Todas incluidas descartadas y rechazadas";
  }
  return ETIQUETAS_ESTADO[estado];
}

const SUFIJO_RESUMEN = "...";

// Colapsa los espacios y recorta el resumen. Si no cabe en el maximo, corta en el ultimo espacio
// de la segunda mitad del limite (o corta duro) y anade "...". Se cuenta por caracteres, no por
// unidades de codigo, para no partir pares sustitutos.
export function acortarResumen(resumen: string | null, maximo = 140): string | null {
  if (resumen === null) {
    return null;
  }
  const texto = resumen.replace(/\s+/g, " ").trim();
  if (texto === "") {
    return null;
  }
  const caracteres = Array.from(texto);
  if (caracteres.length <= maximo) {
    return texto;
  }
  const limite = Math.max(0, maximo - SUFIJO_RESUMEN.length);
  const candidatos = caracteres.slice(0, limite);
  const ultimoEspacio = candidatos.lastIndexOf(" ");
  const corte = ultimoEspacio >= limite / 2 ? ultimoEspacio : limite;
  return `${candidatos.slice(0, corte).join("")}${SUFIJO_RESUMEN}`;
}
