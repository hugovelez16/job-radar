import type { OfertaNormalizada } from "../connectors/types.js";
import type { Perfil } from "./perfil.js";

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

function normalizarTexto(texto: string): string {
  return texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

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
  const partes = oferta.ubicacion
    .split(/[;|\r\n]/)
    .map((parte) => normalizarTexto(parte).trim())
    .filter((parte) => parte.length > 0);
  if (partes.length === 0) {
    return [];
  }

  const aceptaRemoto = perfil.ubicacion.aceptadas.some((u) => u.startsWith("remoto_"));
  const aceptaGranada = perfil.ubicacion.aceptadas.includes("granada_presencial_o_hibrido");
  const alguna = partes.some((parte) => {
    if (/\b(remoto|remote|teletrabajo|anywhere|worldwide)\b/.test(parte)) {
      return aceptaRemoto;
    }
    if (/\bgranada\b/.test(parte)) {
      return aceptaGranada;
    }
    return false;
  });

  return alguna ? [] : [`ubicacion: no aceptada (${oferta.ubicacion})`];
}

const PATRON_SUELDO = /^\s*(\d+)\s*-\s*(\d+)\s*([A-Za-z]{3})(?:\/(.+?))?\s*$/;

function evaluarSueldo(oferta: OfertaNormalizada, perfil: Perfil): string[] {
  if (oferta.sueldo === undefined) {
    return [];
  }
  const coincidencia = PATRON_SUELDO.exec(oferta.sueldo);
  if (!coincidencia) {
    return [];
  }
  const [, minTexto, maxTexto, monedaTexto, periodoTexto] = coincidencia;
  if (minTexto === undefined || maxTexto === undefined || monedaTexto === undefined) {
    return [];
  }

  const periodo = periodoTexto === undefined ? "ano" : normalizarTexto(periodoTexto).trim();
  const moneda = monedaTexto.toUpperCase();
  if (moneda !== perfil.sueldo.moneda.toUpperCase() || periodo !== "ano") {
    return [];
  }

  const maximo = Number(maxTexto);
  if (maximo < perfil.sueldo.minimo_orientativo) {
    return [
      `sueldo: maximo anual ${maximo} ${moneda} por debajo del minimo orientativo ${perfil.sueldo.minimo_orientativo}`,
    ];
  }
  return [];
}

const PATRON_ANOS = /(\d+)\s*(?:\+\s*)?(?:anos|ano|years|year|yrs|yr)\b/g;
const PATRON_EXPERIENCIA = /experiencia|experience/;

function evaluarExperiencia(oferta: OfertaNormalizada, perfil: Perfil): string[] {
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
