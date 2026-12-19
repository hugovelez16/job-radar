import type { CodigoErrorEjecucion, ResultadoEjecucion } from "@job-radar/db";

export interface ParametrosListaEjecucionesRaw {
  pagina?: string | string[];
}

export interface FiltrosListaEjecuciones {
  pagina: number;
}

const ETIQUETAS_RESULTADO: Record<ResultadoEjecucion, string> = {
  ok: "OK",
  parcial: "Parcial",
  error: "Error",
};

const TEXTOS_ERROR: Record<CodigoErrorEjecucion, string> = {
  sin_conector: "ATS sin conector disponible",
  error_conector: "Error al consultar el portal",
  sin_ofertas: "Sin ofertas recientes",
  error_puntuacion: "Error al puntuar ofertas",
  tope_diario: "Tope diario de puntuacion alcanzado",
  error_general: "Error general en la pasada",
};

const FORMATEADOR_FECHA = new Intl.DateTimeFormat("es-ES", {
  timeZone: "Europe/Madrid",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

function cadenaSimple(valor: string | string[] | undefined): string | undefined {
  return typeof valor === "string" ? valor : undefined;
}

export function parsearFiltrosEjecuciones(
  params: ParametrosListaEjecucionesRaw,
): FiltrosListaEjecuciones {
  const texto = cadenaSimple(params.pagina)?.trim();
  if (!texto || !/^\d+$/.test(texto)) {
    return { pagina: 1 };
  }
  const numero = Number(texto);
  if (!Number.isSafeInteger(numero) || numero < 1) {
    return { pagina: 1 };
  }
  return { pagina: numero };
}

export function construirUrlEjecuciones(pagina: number): string {
  if (pagina <= 1) {
    return "/ejecuciones";
  }
  return `/ejecuciones?pagina=${pagina}`;
}

export function formatearDuracion(duracionMs: number | null): string {
  if (duracionMs === null) {
    return "En curso";
  }
  if (duracionMs < 1000) {
    return "< 1 s";
  }
  const segundosTotales = Math.round(duracionMs / 1000);
  if (segundosTotales < 60) {
    return `${segundosTotales} s`;
  }
  const horas = Math.floor(segundosTotales / 3600);
  const minutos = Math.floor((segundosTotales % 3600) / 60);
  const segundos = segundosTotales % 60;
  if (horas > 0) {
    return minutos > 0 ? `${horas} h ${minutos} min` : `${horas} h`;
  }
  return segundos > 0 ? `${minutos} min ${segundos} s` : `${minutos} min`;
}

export function formatearFechaEjecucion(fecha: Date): string {
  return FORMATEADOR_FECHA.format(fecha);
}

export function etiquetaResultadoEjecucion(resultado: ResultadoEjecucion | null): string {
  if (resultado === null) {
    return "En curso";
  }
  return ETIQUETAS_RESULTADO[resultado];
}

export function textoErrorEjecucion(codigo: CodigoErrorEjecucion): string {
  return TEXTOS_ERROR[codigo];
}
