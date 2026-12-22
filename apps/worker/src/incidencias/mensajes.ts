// Mensajes de Telegram sobre las incidencias. Todo texto que venga del agente de incidencias
// o del registro (no confiable) se sanea y va entero dentro de una entidad `code`, para que
// Telegram no convierta comandos, menciones ni direcciones en enlaces.

import type { Incidencia, IncidenciaEvento } from "@job-radar/db";
import type { EntidadTelegram } from "../bot/telegram.js";
import { sanearTexto } from "./sanear.js";

export type { EntidadTelegram };

export interface MensajeTelegram {
  texto: string;
  entidades: EntidadTelegram[];
}

// Limite de Telegram para el texto de un mensaje, en unidades UTF-16.
const LONGITUD_MAXIMA_MENSAJE = 4096;
const MAX_NOMBRE = 200;
const MAX_CAUSA = 400;
const MAX_EXPLICACION = 800;
const MAX_ACCION = 400;
const MAX_EVENTO = 200;
const EVENTOS_DETALLE = 8;

function crearConstructor(secretos: readonly string[]) {
  let texto = "";
  const entidades: EntidadTelegram[] = [];
  const hueco = (): number => LONGITUD_MAXIMA_MENSAJE - texto.length - (texto === "" ? 0 : 1);
  const anadir = (linea: string): void => {
    texto += texto === "" ? linea : `\n${linea}`;
  };
  const plantilla = (linea: string): void => {
    if (linea.length <= hueco()) {
      anadir(linea);
    }
  };
  // Etiqueta fija y, en la linea siguiente, el texto no confiable marcado como `code`.
  const agente = (etiqueta: string, valor: string | null, maximo: number): void => {
    const disponible = Math.min(maximo, hueco() - etiqueta.length - 1);
    if (valor === null || disponible <= 0) {
      return;
    }
    const limpio = sanearTexto(valor, secretos, disponible);
    if (limpio === "") {
      return;
    }
    anadir(etiqueta);
    anadir(limpio);
    entidades.push({ type: "code", offset: texto.length - limpio.length, length: limpio.length });
  };
  return { plantilla, agente, mensaje: (): MensajeTelegram => ({ texto, entidades }) };
}

type Constructor = ReturnType<typeof crearConstructor>;

// `resultado` es el JSON {explicacion, accionPropietario}; si no lo es, se ignora.
function leerResultado(resultado: string | null): {
  explicacion: string | null;
  accion: string | null;
} {
  const vacio = { explicacion: null, accion: null };
  if (resultado === null) {
    return vacio;
  }
  try {
    const datos: unknown = JSON.parse(resultado);
    if (typeof datos !== "object" || datos === null) {
      return vacio;
    }
    const { explicacion, accionPropietario } = datos as Record<string, unknown>;
    return {
      explicacion: typeof explicacion === "string" ? explicacion : null,
      accion: typeof accionPropietario === "string" ? accionPropietario : null,
    };
  } catch {
    return vacio;
  }
}

const nombreIssue = (incidencia: Incidencia): string =>
  incidencia.issueNumero === null ? "la issue" : `la issue #${incidencia.issueNumero}`;

function queFalta(constructor: Constructor, incidencia: Incidencia): void {
  const { accion } = leerResultado(incidencia.resultado);
  if (accion === null || accion.trim() === "") {
    constructor.plantilla("Que falta: revisar a mano.");
  } else {
    constructor.agente("Que falta:", accion, MAX_ACCION);
  }
}

export function mensajeInforme(
  incidencia: Incidencia,
  secretos: readonly string[],
): MensajeTelegram {
  const constructor = crearConstructor(secretos);
  const { explicacion, accion } = leerResultado(incidencia.resultado);
  constructor.plantilla(`Incidencia ${incidencia.id}: diagnostico`);
  constructor.agente("Componente:", incidencia.componente, MAX_NOMBRE);
  constructor.agente("Causa probable:", incidencia.causaProbable, MAX_CAUSA);
  constructor.agente("Explicacion:", explicacion, MAX_EXPLICACION);
  constructor.plantilla(
    incidencia.clasificacion === "codigo"
      ? "El agente puede crear una issue y preparar el arreglo."
      : "El agente no lo arreglara.",
  );
  constructor.agente("Que tienes que hacer:", accion, MAX_ACCION);
  return constructor.mensaje();
}

export type EstadoAvisado = "issue_creada" | "en_pr" | "observando" | "resuelta";

export function mensajeCambioEstado(
  incidencia: Incidencia,
  cambio: { de: string; a: EstadoAvisado },
): MensajeTelegram {
  const issue = nombreIssue(incidencia);
  const arregloFallido = cambio.de === "en_pr" || cambio.de === "observando";
  const textos: Record<EstadoAvisado, string> = {
    issue_creada: arregloFallido
      ? `el arreglo anterior fallo; vuelve a ${issue}.`
      : `creada ${issue}.`,
    en_pr: `PR abierto para ${issue}.`,
    observando: `arreglo fusionado (${issue}). En observacion.`,
    resuelta: "resuelta.",
  };
  return { texto: `Incidencia ${incidencia.id}: ${textos[cambio.a]}`, entidades: [] };
}

/** Aviso unico de reaparicion: solo id, componente, apariciones y como ver el detalle. */
export function mensajeReaparicion(
  incidencia: Incidencia,
  secretos: readonly string[],
): MensajeTelegram {
  const constructor = crearConstructor(secretos);
  constructor.plantilla(`Incidencia ${incidencia.id}: reaparece despues de estar resuelta.`);
  constructor.agente("Componente:", incidencia.componente, MAX_NOMBRE);
  constructor.plantilla(`Apariciones: ${incidencia.apariciones}`);
  constructor.plantilla(`Detalle: /incidencia ${incidencia.id}`);
  return constructor.mensaje();
}

export function mensajeEscalada(
  incidencia: Incidencia,
  secretos: readonly string[],
): MensajeTelegram {
  const constructor = crearConstructor(secretos);
  constructor.plantilla(`Incidencia ${incidencia.id}: escalada.`);
  constructor.agente("Causa probable:", incidencia.causaProbable, MAX_CAUSA);
  constructor.plantilla(`Intentos de arreglo: ${incidencia.intentos}`);
  queFalta(constructor, incidencia);
  return constructor.mensaje();
}

export function mensajeApagado(incidencia: Incidencia): MensajeTelegram {
  const constructor = crearConstructor([]);
  constructor.plantilla(
    `Incidencia ${incidencia.id}: posible regresion de un arreglo en observacion.`,
  );
  constructor.plantilla("El agente de incidencias queda apagado.");
  constructor.plantilla("Que falta: revisar el arreglo y reactivarlo con /incidencias on");
  return constructor.mensaje();
}

/** Aviso agrupado: solo lleva el recuento, ningun texto de las incidencias. */
export function mensajeTope(total: number): MensajeTelegram {
  const constructor = crearConstructor([]);
  constructor.plantilla("Superado el tope de incidencias nuevas por hora.");
  constructor.plantilla(`Escaladas sin diagnosticar: ${total}`);
  constructor.plantilla("Que falta: revisarlas a mano.");
  return constructor.mensaje();
}

export function mensajeSinAtender(
  incidencia: Incidencia,
  secretos: readonly string[],
): MensajeTelegram {
  const constructor = crearConstructor(secretos);
  constructor.plantilla(`Incidencia ${incidencia.id}: sin atender. El agente no la ha recogido.`);
  constructor.agente("Componente:", incidencia.componente, MAX_NOMBRE);
  constructor.agente("Tipo:", incidencia.tipo, MAX_NOMBRE);
  constructor.plantilla("Que falta: revisar la maquina de desarrollo y su temporizador.");
  return constructor.mensaje();
}

export function mensajeSinAvance(
  incidencia: Incidencia,
  secretos: readonly string[],
): MensajeTelegram {
  const constructor = crearConstructor(secretos);
  constructor.plantilla(
    `Incidencia ${incidencia.id}: sin avance desde hace mas de 24 h (${incidencia.estado}, ${nombreIssue(incidencia)}).`,
  );
  constructor.agente("Causa probable:", incidencia.causaProbable, MAX_CAUSA);
  queFalta(constructor, incidencia);
  return constructor.mensaje();
}

const fecha = (valor: Date): string => `${valor.toISOString().slice(0, 16).replace("T", " ")} UTC`;

export function mensajeDetalle(
  incidencia: Incidencia,
  eventos: readonly IncidenciaEvento[],
  secretos: readonly string[],
): MensajeTelegram {
  const constructor = crearConstructor(secretos);
  const { explicacion, accion } = leerResultado(incidencia.resultado);
  constructor.plantilla(`Incidencia ${incidencia.id}`);
  constructor.agente("Componente:", incidencia.componente, MAX_NOMBRE);
  constructor.agente("Tipo:", incidencia.tipo, MAX_NOMBRE);
  constructor.plantilla(`Estado: ${incidencia.estado}`);
  constructor.plantilla(`Apariciones: ${incidencia.apariciones}`);
  constructor.plantilla(`Intentos: ${incidencia.intentos}`);
  constructor.plantilla(
    incidencia.issueNumero === null ? "Issue: ninguna" : `Issue: #${incidencia.issueNumero}`,
  );
  constructor.plantilla(`Primera vez: ${fecha(incidencia.primeraVez)}`);
  constructor.plantilla(`Ultima vez: ${fecha(incidencia.ultimaVez)}`);
  constructor.agente("Causa probable:", incidencia.causaProbable, MAX_CAUSA);
  constructor.agente("Explicacion:", explicacion, MAX_EXPLICACION);
  constructor.agente("Accion del propietario:", accion, MAX_ACCION);
  const ultimos = eventos.filter((evento) => evento.tipo !== "aviso").slice(-EVENTOS_DETALLE);
  if (ultimos.length > 0) {
    constructor.plantilla("Ultimos eventos:");
    for (const evento of ultimos) {
      constructor.agente(`${fecha(evento.creadoEn)} (${evento.tipo})`, evento.texto, MAX_EVENTO);
    }
  }
  return constructor.mensaje();
}
