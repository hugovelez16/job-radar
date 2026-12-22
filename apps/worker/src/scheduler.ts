// Planificador de pasadas: horas fijas al dia en una zona horaria.
// Regla 9: el tope diario de pasadas es configurable con PASADAS_MAX_DIA (1 a 10, por defecto 2).
import { describirError } from "./incidencias/paquete.js";
import { secretosDeEntorno } from "./incidencias/sanear.js";

export const HORAS_POR_DEFECTO: readonly string[] = ["08:00", "20:00"];
export const ZONA_POR_DEFECTO = "Europe/Madrid";

export const PASADAS_MAX_DIA_POR_DEFECTO = 2;
export const PASADAS_MAX_DIA_LIMITE = 10;
// Limite de setTimeout en Node: 2^31-1 ms. Esperas mayores se reprograman por tramos.
const MAX_TIMEOUT_MS = 2_147_483_647;
const HORA_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;
const ENTERO_REGEX = /^\d+$/;

export interface Temporizador {
  set(fn: () => void, ms: number): unknown;
  clear(manejador: unknown): void;
}

const temporizadorPorDefecto: Temporizador = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (manejador) => clearTimeout(manejador as ReturnType<typeof setTimeout>),
};

export interface OpcionesPlanificador {
  horas?: readonly string[];
  zona?: string;
  ejecutar: () => Promise<void>;
  ahora?: () => Date;
  temporizador?: Temporizador;
  onError?: (error: unknown) => void;
}

export interface Planificador {
  proximaEjecucion(): Date;
  detener(): void;
}

/**
 * Convierte PASADAS_MAX_DIA en el tope diario de pasadas. Sin valor usa
 * PASADAS_MAX_DIA_POR_DEFECTO; un valor que no sea un entero entre 1 y
 * PASADAS_MAX_DIA_LIMITE lanza Error con prefijo [ERROR].
 */
export function parsearMaxPasadas(texto: string | undefined): number {
  if (texto === undefined || texto.trim() === "") {
    return PASADAS_MAX_DIA_POR_DEFECTO;
  }

  const valor = texto.trim();
  const numero = Number(valor);
  if (!ENTERO_REGEX.test(valor) || numero < 1 || numero > PASADAS_MAX_DIA_LIMITE) {
    throw new Error(
      `[ERROR] PASADAS_MAX_DIA debe ser un entero entre 1 y ${PASADAS_MAX_DIA_LIMITE}; se ha indicado "${valor}"`,
    );
  }
  return numero;
}

/**
 * Convierte el texto de configuracion (p. ej. "08:00,20:00") en una lista
 * ordenada de horas HH:MM, con como mucho `maximo` horas. Sin texto usa las
 * primeras `maximo` horas de HORAS_POR_DEFECTO.
 */
export function parsearHoras(
  texto: string | undefined,
  maximo: number = PASADAS_MAX_DIA_POR_DEFECTO,
): string[] {
  if (texto === undefined || texto.trim() === "") {
    return HORAS_POR_DEFECTO.slice(0, maximo);
  }

  const horas = texto.split(",").map((hora) => hora.trim());

  for (const hora of horas) {
    if (!HORA_REGEX.test(hora)) {
      throw new Error(`Hora no valida (se espera HH:MM): "${hora}"`);
    }
  }
  if (horas.length > maximo) {
    throw new Error(
      `[ERROR] Como mucho ${maximo} horas (PASADAS_MAX_DIA); se han indicado ${horas.length}`,
    );
  }
  if (new Set(horas).size !== horas.length) {
    throw new Error(`Horas duplicadas en "${texto}"`);
  }

  return horas.sort();
}

interface PartesFecha {
  anio: number;
  mes: number;
  dia: number;
  hora: number;
  minuto: number;
  segundo: number;
}

const formateadores = new Map<string, Intl.DateTimeFormat>();

function formateador(zona: string): Intl.DateTimeFormat {
  let formato = formateadores.get(zona);
  if (!formato) {
    formato = new Intl.DateTimeFormat("en-US", {
      timeZone: zona,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formateadores.set(zona, formato);
  }
  return formato;
}

function partesEnZona(instante: number, zona: string): PartesFecha {
  const valores: Record<string, number> = {};
  for (const parte of formateador(zona).formatToParts(new Date(instante))) {
    if (parte.type !== "literal") {
      valores[parte.type] = Number(parte.value);
    }
  }
  return {
    anio: valores.year ?? 0,
    mes: valores.month ?? 1,
    dia: valores.day ?? 1,
    hora: valores.hour ?? 0,
    minuto: valores.minute ?? 0,
    segundo: valores.second ?? 0,
  };
}

// Desfase en ms de la zona respecto a UTC en el instante dado (UTC+1 -> 3600000).
function desfaseMs(instante: number, zona: string): number {
  const p = partesEnZona(instante, zona);
  const comoUtc = Date.UTC(p.anio, p.mes - 1, p.dia, p.hora, p.minuto, p.segundo);
  return comoUtc - Math.floor(instante / 1000) * 1000;
}

// Instante UTC de una hora local. Se corrige el desfase en el instante resultante
// para que los cambios de hora (DST) no desplacen la ejecucion.
function instanteLocal(
  anio: number,
  mes: number,
  dia: number,
  hora: number,
  minuto: number,
  zona: string,
): number {
  const nominal = Date.UTC(anio, mes - 1, dia, hora, minuto);
  const primera = nominal - desfaseMs(nominal, zona);
  return nominal - desfaseMs(primera, zona);
}

/** Instante UTC de las 00:00 locales del dia al que pertenece `ahora` en la zona dada. */
export function inicioDelDia(ahora: Date, zona: string = ZONA_POR_DEFECTO): Date {
  const local = partesEnZona(ahora.getTime(), zona);
  return new Date(instanteLocal(local.anio, local.mes, local.dia, 0, 0, zona));
}

function parsearHora(hora: string): { hh: number; mm: number } {
  const coincidencia = HORA_REGEX.exec(hora);
  if (!coincidencia) {
    throw new Error(`Hora no valida (se espera HH:MM): "${hora}"`);
  }
  return { hh: Number(coincidencia[1]), mm: Number(coincidencia[2]) };
}

/**
 * Devuelve el siguiente instante UTC estrictamente posterior a `ahora` en el que
 * toca ejecutar, para las horas (HH:MM) indicadas en la zona dada.
 */
export function siguienteEjecucion(
  ahora: Date,
  horas: readonly string[],
  zona: string = ZONA_POR_DEFECTO,
): Date {
  if (horas.length === 0) {
    throw new Error("Se necesita al menos una hora de ejecucion");
  }

  const actual = ahora.getTime();
  const local = partesEnZona(actual, zona);
  let mejor = Number.POSITIVE_INFINITY;

  // Hoy, manana y pasado cubren siempre la siguiente ejecucion.
  for (let desplazamiento = 0; desplazamiento <= 2; desplazamiento++) {
    const dia = new Date(Date.UTC(local.anio, local.mes - 1, local.dia + desplazamiento));
    for (const hora of horas) {
      const { hh, mm } = parsearHora(hora);
      const candidato = instanteLocal(
        dia.getUTCFullYear(),
        dia.getUTCMonth() + 1,
        dia.getUTCDate(),
        hh,
        mm,
        zona,
      );
      if (candidato > actual && candidato < mejor) {
        mejor = candidato;
      }
    }
  }

  if (!Number.isFinite(mejor)) {
    throw new Error("No se pudo calcular la siguiente ejecucion");
  }
  return new Date(mejor);
}

/**
 * Arranca el planificador con un unico temporizador pendiente. Si una pasada
 * sigue en curso cuando llega el disparo, se omite y se reprograma.
 */
export function iniciarPlanificador(opciones: OpcionesPlanificador): Planificador {
  const horas = opciones.horas ?? HORAS_POR_DEFECTO;
  const zona = opciones.zona ?? ZONA_POR_DEFECTO;
  const ahora = opciones.ahora ?? (() => new Date());
  const temporizador = opciones.temporizador ?? temporizadorPorDefecto;
  const onError =
    opciones.onError ??
    ((error: unknown) => {
      const mensaje = describirError(error, secretosDeEntorno(process.env));
      console.error(`[ERROR] Fallo en la pasada programada: ${mensaje}`);
    });

  let proxima = siguienteEjecucion(ahora(), horas, zona);
  let pendiente: unknown;
  let enCurso = false;
  let detenido = false;

  function armar(): void {
    const restante = proxima.getTime() - ahora().getTime();
    const tramo = Math.min(Math.max(restante, 0), MAX_TIMEOUT_MS);
    pendiente = temporizador.set(alVencer, tramo);
  }

  function lanzar(): void {
    if (enCurso) {
      console.warn("[WARNING] Pasada omitida: la anterior sigue en curso");
      return;
    }
    // La marca se fija de forma sincrona, antes de cualquier await.
    enCurso = true;
    const pasada = (async () => opciones.ejecutar())();
    pasada
      .catch((error: unknown) => {
        onError(error);
      })
      .finally(() => {
        enCurso = false;
      });
  }

  function alVencer(): void {
    if (detenido) {
      return;
    }
    // Tramo intermedio de una espera larga: aun no es la hora.
    if (ahora().getTime() < proxima.getTime()) {
      armar();
      return;
    }
    proxima = siguienteEjecucion(ahora(), horas, zona);
    armar();
    lanzar();
  }

  armar();

  return {
    proximaEjecucion: () => new Date(proxima.getTime()),
    detener: () => {
      detenido = true;
      temporizador.clear(pendiente);
    },
  };
}
