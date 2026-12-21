import {
  estadoEmpresaEnum,
  type EstadoEmpresa,
  type ResultadoUltimaPasadaEmpresa,
} from "@job-radar/db";

export const ESTADOS_EMPRESA = estadoEmpresaEnum.enumValues;

// Debe coincidir con los conectores activos en apps/worker/src/conectores.ts.
export const ATS_CON_CONECTOR: ReadonlySet<string> = new Set([
  "greenhouse",
  "lever",
  "ashby",
  "workday",
  "successfactors",
  "smartrecruiters",
  "teamtailor",
  "oraclehcm",
  "factorial",
]);

export interface ParametrosListaEmpresasRaw {
  estado?: string | string[];
  pagina?: string | string[];
}

export interface FiltrosListaEmpresas {
  estado?: EstadoEmpresa;
  pagina: number;
}

const ETIQUETAS_ESTADO: Record<EstadoEmpresa, string> = {
  candidata: "Candidata",
  aprobada: "Aprobada",
  descartada: "Descartada",
};

const ETIQUETAS_ATS: Record<string, string> = {
  greenhouse: "Greenhouse",
  lever: "Lever",
  ashby: "Ashby",
  workday: "Workday",
  successfactors: "SuccessFactors",
  smartrecruiters: "SmartRecruiters",
  teamtailor: "Teamtailor",
  oraclehcm: "Oracle HCM",
  factorial: "Factorial",
  workable: "Workable",
  recruitee: "Recruitee",
  personio: "Personio",
};

const ETIQUETAS_RESULTADO: Record<NonNullable<ResultadoUltimaPasadaEmpresa>, string> = {
  ok: "OK",
  parcial: "Parcial",
  error: "Error",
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

function parsearEstado(valor: string | string[] | undefined): EstadoEmpresa | undefined {
  const texto = cadenaSimple(valor);
  return ESTADOS_EMPRESA.find((estado) => estado === texto);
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

export function parsearFiltrosEmpresas(
  params: ParametrosListaEmpresasRaw,
): FiltrosListaEmpresas {
  return {
    estado: parsearEstado(params.estado),
    pagina: parsearPagina(params.pagina),
  };
}

export function construirUrlEmpresas(opciones: {
  estado?: EstadoEmpresa;
  pagina?: number;
}): string {
  const search = new URLSearchParams();
  if (opciones.estado) {
    search.set("estado", opciones.estado);
  }
  if (opciones.pagina && opciones.pagina > 1) {
    search.set("pagina", String(opciones.pagina));
  }
  const query = search.toString();
  return query === "" ? "/empresas" : `/empresas?${query}`;
}

export interface AvisoConectorAts {
  titulo: string;
  mensaje: string;
}

export function tieneConectorAts(ats: string | null, atsSlug: string | null): boolean {
  if (!ats || !atsSlug || atsSlug.trim() === "") {
    return false;
  }
  return ATS_CON_CONECTOR.has(ats);
}

export function avisoConectorAts(
  ats: string | null,
  atsSlug: string | null,
): AvisoConectorAts {
  if (!ats) {
    return {
      titulo: "Sin conector",
      mensaje: "No se recogen ofertas: falta configurar el ATS y el slug.",
    };
  }
  if (ATS_CON_CONECTOR.has(ats) && (!atsSlug || atsSlug.trim() === "")) {
    return {
      titulo: "Falta slug",
      mensaje: `No se recogen ofertas: falta configurar el slug de ${etiquetaAts(ats)}.`,
    };
  }
  return {
    titulo: "Sin conector",
    mensaje: `No se recogen ofertas: ${etiquetaAts(ats)} no tiene conector todavia.`,
  };
}

export function etiquetaEstadoEmpresa(estado: EstadoEmpresa): string {
  return ETIQUETAS_ESTADO[estado];
}

export function etiquetaAts(ats: string | null): string {
  if (!ats) {
    return "Sin detectar";
  }
  return ETIQUETAS_ATS[ats] ?? ats;
}

export function etiquetaResultadoPasada(resultado: ResultadoUltimaPasadaEmpresa): string {
  if (resultado === null) {
    return "Sin pasadas";
  }
  return ETIQUETAS_RESULTADO[resultado];
}

export function formatearFechaPasada(fecha: Date): string {
  return FORMATEADOR_FECHA.format(fecha);
}

/**
 * Valida que una URL externa use esquema http o https. Devuelve la URL recortada o null.
 */
export function urlWebSegura(url: string | null | undefined): string | null {
  if (typeof url !== "string") {
    return null;
  }
  const limpia = url.trim();
  if (limpia === "" || !/^https?:\/\//i.test(limpia)) {
    return null;
  }
  try {
    const parsed = new URL(limpia);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return limpia;
  } catch {
    return null;
  }
}
