import {
  estadoOfertaEnum,
  type EstadoListaOferta,
  type FiltroListaOfertas,
} from "@job-radar/db";

export const ESTADOS_OFERTA = estadoOfertaEnum.enumValues;
export const ESTADO_FILTRO_TODAS = "todas" as const;
export const MAX_BUSQUEDA = 120;
export const UMBRAL_PUNTUACION_ALTA = 80;
export const UMBRAL_PUNTUACION_MEDIA = 50;

export type FiltroEstadoOfertas = EstadoListaOferta | typeof ESTADO_FILTRO_TODAS;

export interface ParametrosListaRaw {
  estado?: string | string[];
  q?: string | string[];
  pagina?: string | string[];
}

export interface FiltrosListaOfertas {
  estado?: FiltroEstadoOfertas;
  q: string;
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
    pagina: parsearPagina(params.pagina),
  };
}

export function construirFiltroConsultaOfertas(
  filtros: Pick<FiltrosListaOfertas, "estado" | "q">,
): Pick<FiltroListaOfertas, "estado" | "incluirDescartadas" | "busqueda"> {
  const busqueda = filtros.q || undefined;
  if (filtros.estado === ESTADO_FILTRO_TODAS) {
    return {
      incluirDescartadas: true,
      busqueda,
    };
  }
  return {
    estado: filtros.estado,
    busqueda,
  };
}

export function construirUrlOfertas(opciones: {
  estado?: FiltroEstadoOfertas;
  q?: string;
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

export function etiquetaFiltroEstado(estado: FiltroEstadoOfertas): string {
  if (estado === ESTADO_FILTRO_TODAS) {
    return "Todas incluidas descartadas";
  }
  return ETIQUETAS_ESTADO[estado];
}
