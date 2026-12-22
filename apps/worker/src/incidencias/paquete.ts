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
const MARCA_CONSULTA = "Failed query";
const CLAVES_DE_BASE_DE_DATOS = ["query", "params", "severity"];
const PROFUNDIDAD_MAXIMA = 10;

function propiedad(valor: unknown, clave: string): unknown {
  if (typeof valor === "object" && valor !== null && clave in valor) {
    return (valor as Record<string, unknown>)[clave];
  }
  return undefined;
}

function tienePropiedad(valor: unknown, clave: string): boolean {
  return typeof valor === "object" && valor !== null && clave in valor;
}

function mensajeDe(valor: unknown): string {
  const mensaje = propiedad(valor, "message");
  return typeof mensaje === "string" ? mensaje : "";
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

// Code del error o de su causa, si es un identificador seguro.
function codigoPropio(error: unknown, secretos: readonly string[]): string | null {
  const causa = propiedad(error, "cause");
  return (
    codigoSeguro(propiedad(causa, "code"), secretos) ??
    codigoSeguro(propiedad(error, "code"), secretos)
  );
}

// Codigo, status y clase del error. Nunca se usan el mensaje ni el stack.
function datosDelError(
  error: unknown,
  secretos: readonly string[],
): { codigo: string | null; status: number | null; clase: string | null } {
  const status = statusDe(error);
  const clase = claseDelError(error, secretos);

  const codigoHttp = status === null ? null : `HTTP_${status}`;

  return { codigo: codigoPropio(error, secretos) ?? codigoHttp ?? clase, status, clase };
}

// Error y los anidados por cause o por errors (AggregateError). Cada nodo se visita una vez,
// para no caer en ciclos, y la profundidad se acota a PROFUNDIDAD_MAXIMA.
function cadenaDeErrores(
  valor: unknown,
  profundidad = 0,
  visitados: Set<unknown> = new Set(),
): unknown[] {
  if (
    typeof valor !== "object" ||
    valor === null ||
    visitados.has(valor) ||
    profundidad > PROFUNDIDAD_MAXIMA
  ) {
    return [];
  }
  visitados.add(valor);
  const anidados = [propiedad(valor, "cause"), ...listaDe(propiedad(valor, "errors"))];
  return [
    valor,
    ...anidados.flatMap((anidado) => cadenaDeErrores(anidado, profundidad + 1, visitados)),
  ];
}

function listaDe(valor: unknown): unknown[] {
  return Array.isArray(valor) ? valor : [];
}

// Un error es de base de datos si algun nodo de su cadena lleva campos de la consulta o del
// driver, o si su texto muestra una consulta fallida.
function esErrorDeBaseDeDatos(error: unknown): boolean {
  return cadenaDeErrores(error).some(
    (nodo) =>
      CLAVES_DE_BASE_DE_DATOS.some((clave) => tienePropiedad(nodo, clave)) ||
      mensajeDe(nodo).includes(MARCA_CONSULTA),
  );
}

// Clase y, si existe, code o status HTTP. Nunca el mensaje.
function etiquetaDelError(error: unknown, secretos: readonly string[]): string {
  const clase = claseDelError(error, secretos) ?? NOMBRE_GENERICO;
  const status = statusDe(error);
  const marca = codigoPropio(error, secretos) ?? (status === null ? null : `HTTP ${status}`);
  return marca === null ? clase : `${clase} ${marca}`;
}

// Solo la clase y, si existe, el code. Se usa para los errores cuyo mensaje puede copiar
// consultas, parametros o fragmentos del cuerpo HTTP.
function soloClaseYCodigo(error: unknown, secretos: readonly string[]): string {
  const clase = claseDelError(error, secretos) ?? NOMBRE_GENERICO;
  const codigo = codigoPropio(error, secretos);
  return codigo === null ? clase : `${clase} ${codigo}`;
}

// Descripcion corta de un error para la consola de arranque; no es el detalle del paquete de
// incidencias, que lo construye construirPaquete. Los errores de base de datos y los
// SyntaxError (su mensaje de JSON.parse copia fragmentos del cuerpo) no muestran su mensaje.
export function describirError(error: unknown, secretos: readonly string[]): string {
  if (!(error instanceof Error)) {
    const texto = typeof error === "string" ? error : mensajeDe(error);
    if (texto.includes(MARCA_CONSULTA) || esErrorDeBaseDeDatos(error)) {
      return NOMBRE_GENERICO;
    }
    return `${NOMBRE_GENERICO}: ${sanearTexto(texto, secretos)}`;
  }
  if (esErrorDeBaseDeDatos(error) || error instanceof SyntaxError) {
    return soloClaseYCodigo(error, secretos);
  }
  return `${etiquetaDelError(error, secretos)}: ${sanearTexto(mensajeDe(error), secretos)}`;
}

// Detalle de un fallo para consola o registro: si lleva una consulta fallida se reduce a NOMBRE_GENERICO.
export function sanearDetalle(texto: string, secretos: readonly string[]): string {
  return texto.includes(MARCA_CONSULTA) ? NOMBRE_GENERICO : sanearTexto(texto, secretos);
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
