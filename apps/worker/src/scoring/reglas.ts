import type { OfertaNormalizada } from "../connectors/types.js";
import type { DatosExtraidos } from "./extraccion.js";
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

// Sueldo anual en EUR a partir de los datos extraidos por el modelo. Null si falta cifra,
// moneda o periodo anual/mensual, o si la moneda no tiene tipo de cambio en el perfil.
export function sueldoAnualEurDeDatos(datos: DatosExtraidos, perfil: Perfil): SueldoAnualEur | null {
  const { sueldo_min: min, sueldo_max: max, sueldo_moneda: monedaDato, sueldo_periodo: periodo } = datos;
  if (min === null && max === null) {
    return null;
  }
  if (monedaDato === null) {
    return null;
  }

  let multiplicador: number;
  if (periodo === "ano") {
    multiplicador = 1;
  } else if (periodo === "mes") {
    multiplicador = 12;
  } else {
    return null;
  }

  const moneda = monedaDato.toUpperCase();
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
  const minimo = min ?? max;
  const maximo = max ?? min;
  if (minimo === null || maximo === null) {
    return null;
  }
  return { minimo: minimo * factor, maximo: maximo * factor };
}

// Filtro duro sobre los datos extraidos: misma politica que evaluarOferta, sin reclasificar
// la ubicacion. Pura: sin red ni hora.
export function evaluarFiltroDuro(datos: DatosExtraidos, perfil: Perfil): ResultadoReglas {
  const motivos: string[] = [];
  const zona = datos.zona_ubicacion;

  if (zona === null) {
    motivos.push(`${PREFIJO_SENAL_DEBIL} ubicacion sin zona`);
  } else if (zona === "fuera_de_europa") {
    motivos.push("ubicacion: presencial o hibrido fuera de Europa");
  } else if (zona === "remoto_fuera_de_europa") {
    motivos.push("ubicacion: remoto limitado a una region fuera de Europa");
  } else if (!perfil.ubicacion.aceptadas.includes(zona)) {
    motivos.push(`ubicacion: zona ${zona} no aceptada`);
  }

  const sueldo = sueldoAnualEurDeDatos(datos, perfil);
  const minimoOrientativo = perfil.sueldo.minimo_orientativo;
  if (
    sueldo !== null &&
    sueldo.maximo < minimoOrientativo &&
    zona !== null &&
    (NIVELES_QUE_DESCARTAN_POR_SUELDO as readonly string[]).includes(zona)
  ) {
    motivos.push(
      `sueldo: maximo anual ${Math.round(sueldo.maximo)} ${perfil.sueldo.moneda} por debajo del minimo orientativo ${minimoOrientativo}`,
    );
  }

  const experiencia = datos.experiencia_anos_min;
  const aviso = perfil.experiencia_pedida.aviso_sobre_anos;
  if (experiencia !== null && experiencia > aviso) {
    motivos.push(
      `${PREFIJO_SENAL_DEBIL} pide ${experiencia} anos de experiencia (aviso del perfil: ${aviso})`,
    );
  }

  const descarta = motivos.some((motivo) => !motivo.startsWith(PREFIJO_SENAL_DEBIL));
  return { decision: descarta ? "descartar" : "pasar", motivos };
}

// Rechazo por experiencia o nivel del puesto. Aparte del filtro duro: no descarta la oferta,
// la rechaza tras puntuarla. Manda la experiencia; si no alcanza el umbral, decide el nivel.
export function evaluarRechazoExperiencia(
  experienciaAnosMin: number | null,
  nivelPuesto: string | null,
  perfil: Perfil,
): string | null {
  const { descartar_desde_anos: desde, niveles_descartados: niveles } = perfil.experiencia_pedida;
  if (experienciaAnosMin !== null && experienciaAnosMin >= desde) {
    return `pide ${experienciaAnosMin} anos de experiencia (se rechaza desde ${desde})`;
  }
  if (nivelPuesto !== null && (niveles as readonly string[]).includes(nivelPuesto)) {
    return `nivel ${nivelPuesto}`;
  }
  return null;
}

// Filtro previo a la llamada de extraccion (ADR-0008): descarta solo por descartes del
// titulo y por ubicacion claramente fuera de Europa. Sueldo, experiencia y ubicacion
// desconocida o no aceptada se deciden despues, con los datos extraidos.
export function evaluarFiltroPrevio(oferta: OfertaNormalizada, perfil: Perfil): ResultadoReglas {
  const motivos = evaluarDescartes(oferta, perfil);
  const { nivel, parte } = clasificarUbicacion(oferta.ubicacion, perfil);
  if (nivel === "fuera_de_europa") {
    motivos.push(`ubicacion: presencial o hibrido fuera de Europa (${parte})`);
  } else if (nivel === "remoto_fuera_de_europa") {
    motivos.push(`ubicacion: remoto limitado a una region fuera de Europa (${parte})`);
  }
  return { decision: motivos.length > 0 ? "descartar" : "pasar", motivos };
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
