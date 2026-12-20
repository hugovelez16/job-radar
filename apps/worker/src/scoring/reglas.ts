import type { OfertaNormalizada } from "../connectors/types.js";
import type { NivelUbicacion, Perfil } from "./perfil.js";
import { normalizarTexto } from "./texto.js";
import { clasificarUbicacion } from "./ubicacion.js";

export type Decision = "pasar" | "descartar";

export interface ResultadoReglas {
  decision: Decision;
  motivos: string[];
}

const PREFIJO_SENAL_DEBIL = "senal_debil:";

// Palabras clave para entradas de descarte conocidas. Las entradas fuera de
// esta tabla se comparan como frase literal contra el titulo.
const PALABRAS_CLAVE_DESCARTE: ReadonlyMap<string, readonly string[]> = new Map([
  ["Helpdesk de usuarios como tarea principal", ["helpdesk", "help desk", "service desk"]],
  ["Desarrollo frontend a mano", ["frontend", "front-end", "front end"]],
]);

const VENTANA_EXPERIENCIA = 40;

// Niveles en los que un sueldo anual maximo por debajo del minimo descarta la oferta.
const NIVELES_QUE_DESCARTAN_POR_SUELDO: readonly NivelUbicacion[] = [
  "andalucia",
  "espana",
  "europa",
];

function palabrasClaveDe(entrada: string): readonly string[] {
  return PALABRAS_CLAVE_DESCARTE.get(entrada) ?? [normalizarTexto(entrada)];
}

function evaluarDescartes(oferta: OfertaNormalizada, perfil: Perfil): string[] {
  const titulo = normalizarTexto(oferta.titulo);
  return perfil.descartes
    .filter((entrada) => palabrasClaveDe(entrada).some((clave) => titulo.includes(clave)))
    .map((entrada) => `descarte: ${entrada}`);
}

function evaluarUbicacion(oferta: OfertaNormalizada, perfil: Perfil): string[] {
  const clasificacion = clasificarUbicacion(oferta.ubicacion, perfil);
  const { nivel, parte } = clasificacion;

  if (nivel === "desconocida" && parte === "") {
    return [];
  }
  if (nivel === "fuera_de_europa") {
    return [`ubicacion: presencial o hibrido fuera de Europa (${parte})`];
  }
  if (nivel === "remoto_fuera_de_europa") {
    return [`ubicacion: remoto limitado a una region fuera de Europa (${parte})`];
  }
  if (nivel === "desconocida") {
    return [`${PREFIJO_SENAL_DEBIL} ubicacion no reconocida (${oferta.ubicacion})`];
  }
  if (!perfil.ubicacion.aceptadas.includes(nivel)) {
    return [`ubicacion: nivel ${nivel} no aceptado (${parte})`];
  }
  return [];
}

export interface SueldoAnualEur {
  minimo: number;
  maximo: number;
}

// Cotas en los cuantificadores: el texto de la oferta no es confiable (ReDoS).
const PATRON_SUELDO =
  /^\s*(\d{1,9}(?:\.\d{1,2})?)\s*-\s*(\d{1,9}(?:\.\d{1,2})?)\s*([A-Za-z]{3})(?:\/([A-Za-z]{1,10}))?\s*$/;

// Convierte un rango de sueldo a EUR anuales. Null si no es un rango reconocible,
// si el periodo no es ano ni mes, o si la moneda no es la del perfil ni esta en su tabla de cambios.
export function parsearSueldoAnualEur(
  sueldo: string | undefined | null,
  perfil: Perfil,
): SueldoAnualEur | null {
  if (sueldo === undefined || sueldo === null) {
    return null;
  }
  const coincidencia = PATRON_SUELDO.exec(sueldo);
  if (!coincidencia) {
    return null;
  }
  const [, minTexto, maxTexto, monedaTexto, periodoTexto] = coincidencia;
  if (minTexto === undefined || maxTexto === undefined || monedaTexto === undefined) {
    return null;
  }

  const periodo = periodoTexto === undefined ? "ano" : normalizarTexto(periodoTexto).trim();
  let multiplicador: number;
  if (periodo === "ano") {
    multiplicador = 1;
  } else if (periodo === "mes") {
    multiplicador = 12;
  } else {
    return null;
  }

  const moneda = monedaTexto.toUpperCase();
  let cambio: number;
  if (moneda === perfil.sueldo.moneda.toUpperCase()) {
    cambio = 1;
  } else {
    const tipo = perfil.baremo.sueldo.tipos_de_cambio[moneda];
    if (tipo === undefined) {
      return null;
    }
    cambio = tipo;
  }

  const factor = multiplicador * cambio;
  return { minimo: Number(minTexto) * factor, maximo: Number(maxTexto) * factor };
}

function evaluarSueldo(oferta: OfertaNormalizada, perfil: Perfil): string[] {
  const sueldo = parsearSueldoAnualEur(oferta.sueldo, perfil);
  if (sueldo === null) {
    return [];
  }

  const minimo = perfil.sueldo.minimo_orientativo;
  if (sueldo.maximo >= minimo) {
    return [];
  }
  const { nivel } = clasificarUbicacion(oferta.ubicacion, perfil);
  if (!NIVELES_QUE_DESCARTAN_POR_SUELDO.includes(nivel)) {
    return [];
  }
  return [
    `sueldo: maximo anual ${Math.round(sueldo.maximo)} ${perfil.sueldo.moneda} por debajo del minimo orientativo ${minimo}`,
  ];
}

// Empieza en \b para no arrancar dentro de una cadena de digitos (ReDoS).
const PATRON_ANOS = /\b(\d{1,2})\s*(?:\+\s*)?(?:anos|ano|years|year|yrs|yr)\b/g;
const PATRON_EXPERIENCIA = /experiencia|experience/;

// Maximo de anos de experiencia pedidos en la oferta (titulo y texto). 0 si no hay ninguno.
export function anosExperienciaPedidos(oferta: OfertaNormalizada): number {
  const texto = normalizarTexto(`${oferta.titulo} ${oferta.texto}`);
  let maximo = 0;

  for (const coincidencia of texto.matchAll(PATRON_ANOS)) {
    const [completa, numeroTexto] = coincidencia;
    if (numeroTexto === undefined || completa === undefined) {
      continue;
    }
    const inicio = coincidencia.index ?? 0;
    const antes = texto.slice(Math.max(0, inicio - VENTANA_EXPERIENCIA), inicio);
    const despues = texto.slice(inicio + completa.length, inicio + completa.length + VENTANA_EXPERIENCIA);
    if (PATRON_EXPERIENCIA.test(antes) || PATRON_EXPERIENCIA.test(despues)) {
      maximo = Math.max(maximo, Number(numeroTexto));
    }
  }
  return maximo;
}

function evaluarExperiencia(oferta: OfertaNormalizada, perfil: Perfil): string[] {
  const maximo = anosExperienciaPedidos(oferta);
  const aviso = perfil.experiencia_pedida.aviso_sobre_anos;
  if (maximo > aviso) {
    return [
      `${PREFIJO_SENAL_DEBIL} pide ${maximo} anos de experiencia (aviso del perfil: ${aviso})`,
    ];
  }
  return [];
}

export function evaluarOferta(oferta: OfertaNormalizada, perfil: Perfil): ResultadoReglas {
  const motivos = [
    ...evaluarDescartes(oferta, perfil),
    ...evaluarUbicacion(oferta, perfil),
    ...evaluarSueldo(oferta, perfil),
    ...evaluarExperiencia(oferta, perfil),
  ];
  const descarta = motivos.some((motivo) => !motivo.startsWith(PREFIJO_SENAL_DEBIL));
  return { decision: descarta ? "descartar" : "pasar", motivos };
}
