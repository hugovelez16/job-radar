import {
  estadoOfertaEnum,
  MODALIDADES_FILTRABLES,
  ORDENES_OFERTAS,
  ZONAS_UBICACION,
  type EstadoListaOferta,
  type FiltroListaOfertas,
  type ModalidadFiltrable,
  type ModalidadOferta,
  type OrdenOfertas,
  type ZonaUbicacion,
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
  zona?: string | string[];
  sueldo?: string | string[];
  orden?: string | string[];
  pagina?: string | string[];
}

export const ORDEN_POR_DEFECTO: OrdenOfertas = "puntuacion";
export const MAX_SUELDO_MINIMO = 10_000_000;

export interface FiltrosListaOfertas {
  estado?: FiltroEstadoOfertas;
  q: string;
  modalidad?: ModalidadFiltrable;
  zona?: ZonaUbicacion;
  sueldoMinimo?: number;
  orden: OrdenOfertas;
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

function parsearZona(valor: string | string[] | undefined): ZonaUbicacion | undefined {
  const texto = cadenaSimple(valor);
  return ZONAS_UBICACION.find((zona) => zona === texto);
}

function parsearSueldoMinimo(valor: string | string[] | undefined): number | undefined {
  const texto = cadenaSimple(valor);
  if (texto === undefined || !/^\d+$/.test(texto)) {
    return undefined;
  }
  const numero = Number(texto);
  if (!Number.isSafeInteger(numero) || numero < 1 || numero > MAX_SUELDO_MINIMO) {
    return undefined;
  }
  return numero;
}

function parsearOrden(valor: string | string[] | undefined): OrdenOfertas {
  const texto = cadenaSimple(valor);
  return ORDENES_OFERTAS.find((orden) => orden === texto) ?? ORDEN_POR_DEFECTO;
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
    zona: parsearZona(params.zona),
    sueldoMinimo: parsearSueldoMinimo(params.sueldo),
    orden: parsearOrden(params.orden),
    pagina: parsearPagina(params.pagina),
  };
}

export function construirFiltroConsultaOfertas(
  filtros: Pick<FiltrosListaOfertas, "estado" | "q" | "modalidad" | "zona" | "sueldoMinimo"> &
    Partial<Pick<FiltrosListaOfertas, "orden">>,
): Pick<
  FiltroListaOfertas,
  "estado" | "incluirDescartadas" | "busqueda" | "modalidad" | "zona" | "sueldoMinimo" | "orden"
> {
  const comunes = {
    busqueda: filtros.q || undefined,
    modalidad: filtros.modalidad,
    zona: filtros.zona,
    sueldoMinimo: filtros.sueldoMinimo,
    orden: filtros.orden ?? ORDEN_POR_DEFECTO,
  };
  if (filtros.estado === ESTADO_FILTRO_TODAS) {
    return { incluirDescartadas: true, ...comunes };
  }
  return { estado: filtros.estado, ...comunes };
}

export function construirUrlOfertas(opciones: {
  estado?: FiltroEstadoOfertas;
  q?: string;
  modalidad?: ModalidadFiltrable;
  zona?: ZonaUbicacion;
  sueldoMinimo?: number;
  orden?: OrdenOfertas;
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
  if (opciones.zona) {
    search.set("zona", opciones.zona);
  }
  if (opciones.sueldoMinimo) {
    search.set("sueldo", String(opciones.sueldoMinimo));
  }
  if (opciones.orden && opciones.orden !== ORDEN_POR_DEFECTO) {
    search.set("orden", opciones.orden);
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

const ETIQUETAS_ZONA: Record<ZonaUbicacion, string> = {
  granada: "Granada",
  andalucia: "Andalucia",
  espana: "Espana",
  europa: "Europa",
  remoto_espana: "Remoto desde Espana",
  remoto_europa: "Remoto desde Europa",
  remoto_global: "Remoto global",
  fuera_de_europa: "Fuera de Europa",
  remoto_fuera_de_europa: "Remoto fuera de Europa",
};

export function etiquetaZona(zona: string | null): string | null {
  if (zona === null) {
    return null;
  }
  const etiqueta = (ETIQUETAS_ZONA as Record<string, string | undefined>)[zona];
  return etiqueta ?? null;
}

const ETIQUETAS_ORDEN: Record<OrdenOfertas, string> = {
  puntuacion: "Puntuacion",
  sueldo: "Sueldo",
  zona: "Zona",
  modalidad: "Modalidad",
};

export function etiquetaOrden(orden: OrdenOfertas): string {
  return ETIQUETAS_ORDEN[orden];
}

export const ORDENES_LISTA = ORDENES_OFERTAS;
export const ZONAS_LISTA = ZONAS_UBICACION;

// Separador de millar con punto, independiente de la configuracion regional del entorno.
export function formatearCifra(numero: number): string {
  return String(Math.trunc(numero)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

export function formatearSueldoEstructurado(sueldo: {
  sueldoMin: number | null;
  sueldoMax: number | null;
  sueldoMoneda: string | null;
  sueldoPeriodo: string | null;
}): string | null {
  const { sueldoMin, sueldoMax, sueldoMoneda, sueldoPeriodo } = sueldo;
  if (sueldoMin === null && sueldoMax === null) {
    return null;
  }
  let cifras: string;
  if (sueldoMin !== null && sueldoMax !== null && sueldoMin !== sueldoMax) {
    cifras = `${formatearCifra(sueldoMin)}-${formatearCifra(sueldoMax)}`;
  } else {
    cifras = formatearCifra((sueldoMin ?? sueldoMax) as number);
  }
  const moneda = sueldoMoneda ? ` ${sueldoMoneda}` : "";
  const periodo = sueldoPeriodo ? `/${sueldoPeriodo}` : "";
  return `${cifras}${moneda}${periodo}`;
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
