import { sanearTexto } from "./sanear.js";

// Paquete de una incidencia: solo campos fijos y saneados. Nunca lleva el mensaje, la causa
// ni el stack de un error, ni texto de ofertas o de respuestas HTTP.
export interface PaqueteIncidencia {
  tipo: string;
  componente: string;
  mensaje: string;
  codigo: string | null;
  primeraVez: string;
  ultimaVez: string;
  apariciones: number;
  ejecucionId: number | null;
  shaImagen: string | null;
  contadores: { empresasConError: number | null; ofertasProcesadas: number | null };
}

export interface EntradaPaquete {
  tipo: string;
  componente: string;
  detalle: string;
  ahora: Date;
  error?: unknown;
  ejecucionId?: number | null;
  shaImagen?: string | null;
  contadores?: PaqueteIncidencia["contadores"];
}

const CODIGO_MAXIMO = 40;
const PATRON_CODIGO = /^[A-Za-z0-9_]+$/;
const PATRON_SHA = /^[0-9a-f]{7,40}$/;
const NOMBRE_GENERICO = "Error";
const CLASES_GENERICAS = ["", NOMBRE_GENERICO, "Object"];

function propiedad(valor: unknown, clave: string): unknown {
  if (typeof valor === "object" && valor !== null && clave in valor) {
    return (valor as Record<string, unknown>)[clave];
  }
  return undefined;
}

// Un codigo es un identificador corto sin secretos; cualquier otra cosa se descarta.
function codigoSeguro(valor: unknown, secretos: readonly string[]): string | null {
  let crudo: string;
  if (typeof valor === "number") {
    crudo = String(valor);
  } else if (typeof valor === "string") {
    crudo = valor;
  } else {
    return null;
  }
  if (crudo.length > CODIGO_MAXIMO || !PATRON_CODIGO.test(crudo)) {
    return null;
  }
  return sanearTexto(crudo, secretos) === crudo ? crudo : null;
}

function statusDe(error: unknown): number | null {
  const status = propiedad(error, "status");
  return typeof status === "number" && Number.isInteger(status) && status >= 100 && status <= 599
    ? status
    : null;
}

// Clase del error: la de su constructor y, si es generica, su name. Bibliotecas como Drizzle
// no fijan name, asi que solo el constructor las distingue.
function claseDelError(error: unknown, secretos: readonly string[]): string | null {
  if (typeof error !== "object" || error === null) {
    return null;
  }
  const constructor: unknown = (error as { constructor?: unknown }).constructor;
  const propia = typeof constructor === "function" ? constructor.name : "";
  const clase = CLASES_GENERICAS.includes(propia) ? propiedad(error, "name") : propia;
  return clase === NOMBRE_GENERICO ? null : codigoSeguro(clase, secretos);
}

// Codigo, status y clase del error. Nunca se usan el mensaje ni el stack.
function datosDelError(
  error: unknown,
  secretos: readonly string[],
): { codigo: string | null; status: number | null; clase: string | null } {
  const causa = propiedad(error, "cause");
  const status = statusDe(error);
  const clase = claseDelError(error, secretos);

  const codigoPropio =
    codigoSeguro(propiedad(causa, "code"), secretos) ??
    codigoSeguro(propiedad(error, "code"), secretos);
  const codigoHttp = status === null ? null : `HTTP_${status}`;

  return { codigo: codigoPropio ?? codigoHttp ?? clase, status, clase };
}

// Texto entre parentesis que acompana al detalle: "Clase CODIGO" o "Clase HTTP 500".
function sufijoDe({ codigo, status, clase }: ReturnType<typeof datosDelError>): string {
  if (status !== null) {
    return ` (${clase === null ? "" : `${clase} `}HTTP ${status})`;
  }
  if (codigo === null) {
    return "";
  }
  return codigo === clase ? ` (${clase})` : ` (${clase ?? NOMBRE_GENERICO} ${codigo})`;
}

function numeroONulo(valor: number | null | undefined): number | null {
  return typeof valor === "number" && Number.isInteger(valor) && valor >= 0 ? valor : null;
}

export function construirPaquete(
  entrada: EntradaPaquete,
  secretos: readonly string[],
): PaqueteIncidencia {
  const datos = datosDelError(entrada.error, secretos);
  const { codigo } = datos;
  const sufijo = sufijoDe(datos);

  const shaImagen = entrada.shaImagen ?? null;
  return {
    tipo: entrada.tipo,
    componente: entrada.componente,
    mensaje: sanearTexto(`${entrada.detalle}${sufijo}`, secretos),
    codigo,
    primeraVez: entrada.ahora.toISOString(),
    ultimaVez: entrada.ahora.toISOString(),
    apariciones: 1,
    ejecucionId: numeroONulo(entrada.ejecucionId),
    shaImagen: shaImagen !== null && PATRON_SHA.test(shaImagen) ? shaImagen : null,
    contadores: {
      empresasConError: numeroONulo(entrada.contadores?.empresasConError),
      ofertasProcesadas: numeroONulo(entrada.contadores?.ofertasProcesadas),
    },
  };
}
