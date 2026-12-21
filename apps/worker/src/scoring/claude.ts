import { spawn, type ChildProcess } from "node:child_process";
import { tmpdir } from "node:os";
import type { DesglosePuntuacion } from "@job-radar/db";
import type { OfertaNormalizada } from "../connectors/types.js";
import { calcularPuntuacion, type ResultadoBaremo } from "./baremo.js";
import {
  salidaExtraccionSchema,
  verificarEvidencias,
  type DatosExtraidos,
} from "./extraccion.js";
import type { Perfil } from "./perfil.js";
import {
  ESQUEMA_SALIDA_JSON,
  construirPromptOferta,
  construirPromptSistema,
  extraerResumen,
  extraerVeredicto,
  type Veredicto,
} from "./prompt.js";
import { evaluarFiltroDuro, evaluarRechazoExperiencia, type ResultadoReglas } from "./reglas.js";

export type RazonSinPuntuar =
  | "tope_diario"
  | "fallo_ejecucion"
  | "error_api"
  | "salida_invalida"
  | "timeout";

export type ResultadoPuntuacion =
  | {
      estado: "puntuada";
      puntuacion: number;
      desglose: DesglosePuntuacion;
      motivos: string[];
      datosExtraidos: DatosExtraidos;
      // Citas de evidencia que no aparecen en la oferta; informativo, no descarta datos.
      avisosEvidencia: string[];
      filtroDuro: ResultadoReglas;
      // Motivo del rechazo por anos de experiencia o nivel del puesto, o null si no aplica.
      rechazoExperiencia: string | null;
      modelo: string;
      veredicto: Veredicto;
      motivoVeredicto: string | null;
      // Solo presente si el veredicto no era valido y se trato como aceptar.
      avisoVeredicto?: string;
      // Resumen de la oferta en espanol, o null si el modelo no dio uno valido.
      resumen: string | null;
      // Solo presente si el resumen no era valido; la oferta se guarda sin resumen.
      avisoResumen?: string;
    }
  | { estado: "sin_puntuar"; razon: RazonSinPuntuar; detalle: string };

export interface ConfigClaude {
  ejecutable: string;
  modelo: string;
  maxLlamadasDia: number;
  timeoutMs: number;
  maxTurnos: number;
}

export interface OpcionesPuntuacion {
  config: ConfigClaude;
  tope: TopeDiario;
  // Entorno del hijo. Por defecto entornoMinimo(process.env).
  entorno?: NodeJS.ProcessEnv;
}

const MAX_TURNOS = 3;
const MAX_LLAMADAS_DIA_DEFECTO = 60;
const TIMEOUT_MS_DEFECTO = 120000;
// Techos codificados: una variable de entorno no puede subirlos por encima de estos valores.
const MAX_LLAMADAS_DIA_MAXIMO = 1000;
const TIMEOUT_MS_MAXIMO = 600000;
const LONGITUD_DETALLE = 300;
const VARIABLES_ENTORNO = ["PATH", "HOME", "LANG", "CLAUDE_CODE_OAUTH_TOKEN"] as const;
const MAX_BYTES_SALIDA = 1024 * 1024;

// Lee un entero del entorno. Lanza con el nombre de la variable si no es valido.
export function leerEntero(
  env: NodeJS.ProcessEnv,
  nombre: string,
  defecto: number,
  minimo: number,
  maximo: number,
): number {
  const valor = env[nombre];
  if (valor === undefined || valor === "") {
    return defecto;
  }
  const numero = Number(valor);
  if (
    !/^\d+$/.test(valor) ||
    !Number.isSafeInteger(numero) ||
    numero < minimo ||
    numero > maximo
  ) {
    throw new Error(`${nombre} debe ser un entero entre ${minimo} y ${maximo}`);
  }
  return numero;
}

export function leerConfigClaude(env: NodeJS.ProcessEnv): ConfigClaude {
  return {
    ejecutable: env.CLAUDE_EJECUTABLE || "claude",
    modelo: env.CLAUDE_MODELO || "sonnet",
    maxLlamadasDia: leerEntero(
      env,
      "CLAUDE_MAX_LLAMADAS_DIA",
      MAX_LLAMADAS_DIA_DEFECTO,
      0,
      MAX_LLAMADAS_DIA_MAXIMO,
    ),
    timeoutMs: leerEntero(env, "CLAUDE_TIMEOUT_MS", TIMEOUT_MS_DEFECTO, 1, TIMEOUT_MS_MAXIMO),
    maxTurnos: MAX_TURNOS,
  };
}

// Nunca se anade --bare: ignora CLAUDE_CODE_OAUTH_TOKEN. La oferta va por stdin.
export function construirArgumentos(opts: {
  modelo: string;
  maxTurnos: number;
  promptSistema: string;
}): string[] {
  return [
    "-p",
    "--output-format",
    "json",
    "--json-schema",
    JSON.stringify(ESQUEMA_SALIDA_JSON),
    "--tools",
    "",
    "--disallowedTools",
    "mcp__*",
    "--strict-mcp-config",
    "--no-session-persistence",
    "--max-turns",
    String(opts.maxTurnos),
    "--model",
    opts.modelo,
    "--system-prompt",
    opts.promptSistema,
  ];
}

// Siempre se anaden dos valores fijos: el Dockerfile fija DISABLE_AUTOUPDATER,
// pero esta lista blanca no lo heredaria. El CLI no debe actualizarse ni
// generar trafico no esencial.
export function entornoMinimo(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const minimo: NodeJS.ProcessEnv = {
    DISABLE_AUTOUPDATER: "1",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  };
  for (const variable of VARIABLES_ENTORNO) {
    const valor = env[variable];
    if (valor !== undefined) {
      minimo[variable] = valor;
    }
  }
  return minimo;
}

function diaUtc(fecha: Date): string {
  return fecha.toISOString().slice(0, 10);
}

// Tope de llamadas por dia UTC. Se reinicia al cambiar de dia.
// LIMITACION (issue 49): tras un reinicio, el contador inicial se toma de las
// extracciones persistidas (ver scoring/tope.ts). Las llamadas fallidas
// (sin_puntuar) no dejan rastro y no cuentan, por lo que un crash-loop con
// fallos puede superar el tope diario.
export class TopeDiario {
  private readonly maximo: number;
  private readonly ahora: () => Date;
  private dia: string;
  private usadas: number;

  constructor(maximo: number, ahora: () => Date = () => new Date(), usadasHoy = 0) {
    this.maximo = maximo;
    this.ahora = ahora;
    this.dia = diaUtc(ahora());
    this.usadas = usadasHoy;
  }

  consumir(): boolean {
    this.actualizarDia();
    if (this.usadas >= this.maximo) {
      return false;
    }
    this.usadas += 1;
    return true;
  }

  restantes(): number {
    this.actualizarDia();
    return Math.max(0, this.maximo - this.usadas);
  }

  private actualizarDia(): void {
    const hoy = diaUtc(this.ahora());
    if (hoy !== this.dia) {
      this.dia = hoy;
      this.usadas = 0;
    }
  }
}

export type Ejecucion =
  | { estado: "timeout" }
  | { estado: "fallo"; detalle: string }
  | { estado: "terminada"; stdout: string };

function mensajeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// Lanza el proceso sin shell, escribe la entrada y espera. Nunca rechaza.
export function ejecutar(
  ejecutable: string,
  argumentos: string[],
  entrada: string,
  entorno: NodeJS.ProcessEnv,
  timeoutMs: number,
): Promise<Ejecucion> {
  return new Promise<Ejecucion>((resolver) => {
    let hijo: ChildProcess;
    try {
      hijo = spawn(ejecutable, argumentos, {
        env: entorno,
        cwd: tmpdir(),
        shell: false,
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch (error) {
      resolver({ estado: "fallo", detalle: mensajeError(error) });
      return;
    }

    let stdout = "";
    let stderr = "";
    let bytesStdout = 0;
    let bytesStderr = 0;
    let terminado = false;

    const terminar = (ejecucion: Ejecucion): void => {
      if (terminado) {
        return;
      }
      terminado = true;
      clearTimeout(temporizador);
      resolver(ejecucion);
    };

    const temporizador = setTimeout(() => {
      hijo.kill("SIGKILL");
      terminar({ estado: "timeout" });
    }, timeoutMs);

    // EPIPE: el hijo cerro stdin antes de leer la oferta. El resultado lo
    // decide el codigo de salida o la salida, no este error.
    hijo.stdin?.on("error", () => undefined);
    hijo.stdin?.end(entrada);

    hijo.stdout?.setEncoding("utf8");
    hijo.stdout?.on("data", (trozo: string) => {
      if (terminado) {
        return;
      }
      bytesStdout += Buffer.byteLength(trozo, "utf8");
      if (bytesStdout > MAX_BYTES_SALIDA) {
        hijo.kill("SIGKILL");
        terminar({ estado: "fallo", detalle: "Salida del CLI demasiado grande" });
        return;
      }
      stdout += trozo;
    });
    hijo.stderr?.setEncoding("utf8");
    hijo.stderr?.on("data", (trozo: string) => {
      // Al llegar al tope deja de acumular; el detalle se recorta de todos modos.
      if (bytesStderr >= MAX_BYTES_SALIDA) {
        return;
      }
      bytesStderr += Buffer.byteLength(trozo, "utf8");
      stderr += trozo;
    });

    hijo.on("error", (error) => {
      terminar({ estado: "fallo", detalle: mensajeError(error) });
    });
    hijo.on("close", (codigo) => {
      if (codigo === 0) {
        terminar({ estado: "terminada", stdout });
      } else {
        terminar({
          estado: "fallo",
          detalle: `Codigo de salida ${String(codigo)}. ${stderr.trim()}`,
        });
      }
    });
  });
}

function limitarDetalle(texto: string): string {
  return texto.slice(0, LONGITUD_DETALLE);
}

function sinPuntuar(razon: RazonSinPuntuar, detalle: string): ResultadoPuntuacion {
  return { estado: "sin_puntuar", razon, detalle: limitarDetalle(detalle) };
}

// Quita el veredicto y el resumen de la valoracion: el esquema de baremo no los conoce.
const CLAVES_AUXILIARES = ["veredicto", "motivo_veredicto", "resumen"];

function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === "object" && valor !== null && !Array.isArray(valor);
}

function valoracionDe(salida: unknown): unknown {
  return esObjeto(salida) ? salida.valoracion : undefined;
}

function sinCamposAuxiliares(salida: unknown): unknown {
  if (!esObjeto(salida) || !esObjeto(salida.valoracion)) {
    return salida;
  }
  return {
    ...salida,
    valoracion: Object.fromEntries(
      Object.entries(salida.valoracion).filter(([clave]) => !CLAVES_AUXILIARES.includes(clave)),
    ),
  };
}

// Nunca lanza. Todo fallo se devuelve como sin_puntuar.
export async function puntuarOferta(
  oferta: OfertaNormalizada,
  perfil: Perfil,
  opciones: OpcionesPuntuacion,
): Promise<ResultadoPuntuacion> {
  if (!opciones.tope.consumir()) {
    return sinPuntuar("tope_diario", "Tope diario de llamadas alcanzado");
  }

  const { config } = opciones;
  const entorno = opciones.entorno ?? entornoMinimo(process.env);
  const token = entorno.CLAUDE_CODE_OAUTH_TOKEN;
  // Oculta el token en cualquier texto que pueda salir al detalle.
  const redactar = (texto: string): string =>
    token ? texto.split(token).join("[redactado]") : texto;

  const argumentos = construirArgumentos({
    modelo: config.modelo,
    maxTurnos: config.maxTurnos,
    promptSistema: construirPromptSistema(perfil),
  });

  const ejecucion = await ejecutar(
    config.ejecutable,
    argumentos,
    construirPromptOferta(oferta),
    entorno,
    config.timeoutMs,
  );

  if (ejecucion.estado === "timeout") {
    return sinPuntuar("timeout", "Tiempo de espera agotado");
  }
  if (ejecucion.estado === "fallo") {
    return sinPuntuar("fallo_ejecucion", redactar(ejecucion.detalle));
  }

  let sobre: unknown;
  try {
    sobre = JSON.parse(ejecucion.stdout.trim());
  } catch {
    return sinPuntuar("salida_invalida", "La salida del CLI no es JSON");
  }
  if (typeof sobre !== "object" || sobre === null) {
    return sinPuntuar("salida_invalida", "La salida del CLI no es un objeto JSON");
  }

  const campos = sobre as { is_error?: unknown; result?: unknown; structured_output?: unknown };
  if (campos.is_error === true) {
    const motivo = typeof campos.result === "string" ? campos.result : "error reportado por el CLI";
    return sinPuntuar("error_api", redactar(motivo));
  }

  const validado = salidaExtraccionSchema.safeParse(sinCamposAuxiliares(campos.structured_output));
  if (!validado.success) {
    return sinPuntuar("salida_invalida", "La salida estructurada no cumple el esquema");
  }

  // Un veredicto ausente o invalido no invalida la salida: se trata como aceptar.
  const veredicto = extraerVeredicto(valoracionDe(campos.structured_output));
  // Un resumen ausente o invalido tampoco invalida la salida: se guarda sin resumen.
  const resumen = extraerResumen(valoracionDe(campos.structured_output));

  const datosExtraidos = validado.data.datos_extraidos;
  const avisosEvidencia = verificarEvidencias(datosExtraidos, oferta);
  const { motivos, ...juicio } = validado.data.valoracion;
  let calculo: ResultadoBaremo;
  try {
    calculo = calcularPuntuacion(oferta, perfil, datosExtraidos, juicio);
  } catch (error) {
    return sinPuntuar("salida_invalida", redactar(`No se pudo calcular el baremo: ${mensajeError(error)}`));
  }

  return {
    estado: "puntuada",
    puntuacion: calculo.puntuacion,
    desglose: calculo.desglose,
    motivos,
    datosExtraidos,
    avisosEvidencia,
    filtroDuro: evaluarFiltroDuro(datosExtraidos, perfil),
    rechazoExperiencia: evaluarRechazoExperiencia(
      datosExtraidos.experiencia_anos_min,
      datosExtraidos.nivel_puesto,
      perfil,
    ),
    modelo: config.modelo,
    veredicto: veredicto.veredicto,
    motivoVeredicto: veredicto.motivo,
    ...(veredicto.aviso !== undefined ? { avisoVeredicto: veredicto.aviso } : {}),
    resumen: resumen.resumen,
    ...(resumen.aviso !== undefined ? { avisoResumen: resumen.aviso } : {}),
  };
}

// Secuencial. Un fallo no corta el lote; al agotar el tope, el resto queda en tope_diario.
export async function puntuarLote(
  ofertas: OfertaNormalizada[],
  perfil: Perfil,
  opciones: OpcionesPuntuacion,
): Promise<ResultadoPuntuacion[]> {
  const resultados: ResultadoPuntuacion[] = [];
  for (const oferta of ofertas) {
    resultados.push(await puntuarOferta(oferta, perfil, opciones));
  }
  return resultados;
}
