import { spawn, type ChildProcess } from "node:child_process";
import { tmpdir } from "node:os";
import type { DesglosePuntuacion, FinalidadConsumo } from "@job-radar/db";
import type { OfertaNormalizada } from "../connectors/types.js";
import { calcularPuntuacion, type ResultadoBaremo } from "./baremo.js";
import { leerConsumoSalida, type ConsumoLlamada } from "./consumo.js";
import {
  salidaExtraccionSchema,
  verificarEvidencias,
  type DatosExtraidos,
} from "./extraccion.js";
import { secretosDeEntorno, sanearTexto } from "../incidencias/sanear.js";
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
  // Tope diario de tokens (entrada mas salida). Ausente: no limita por tokens.
  maxTokensDia?: number;
  timeoutMs: number;
  maxTurnos: number;
}

// Persiste el consumo de una llamada con su finalidad. Lo inyecta el worker.
export type RegistrarConsumo = (finalidad: FinalidadConsumo, consumo: ConsumoLlamada) => Promise<void>;

export interface OpcionesPuntuacion {
  config: ConfigClaude;
  tope: TopeDiario;
  // Entorno del hijo. Por defecto entornoMinimo(process.env).
  entorno?: NodeJS.ProcessEnv;
  // Finalidad del consumo de puntuar. Por defecto "extraccion".
  finalidad?: FinalidadConsumo;
  registrarConsumo?: RegistrarConsumo;
  // Al abortar (apagado del worker) se mata la llamada en curso y no se inician mas.
  senal?: AbortSignal;
}

export const DETALLE_CANCELADA = "Cancelada por el apagado";

const MAX_TURNOS = 3;
const MAX_LLAMADAS_DIA_DEFECTO = 60;
const TIMEOUT_MS_DEFECTO = 120000;
// Techos codificados: una variable de entorno no puede subirlos por encima de estos valores.
const MAX_LLAMADAS_DIA_MAXIMO = 1000;
const MAX_TOKENS_DIA_MAXIMO = 100000000;
const TIMEOUT_MS_MAXIMO = 600000;
const LONGITUD_DETALLE = 300;
const VARIABLES_ENTORNO = ["PATH", "HOME", "LANG", "CLAUDE_CODE_OAUTH_TOKEN"] as const;
const MAX_BYTES_SALIDA = 1024 * 1024;
// Tokens que se suman al tope cuando una llamada no trae usage valido: evita que un CLI
// que no informa el consumo deje el tope diario sin efecto.
export const TOKENS_ESTIMADOS_SIN_USAGE = 50_000;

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
  const config: ConfigClaude = {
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
  // Opcional: ausente o vacio no limita por tokens.
  if (env.CLAUDE_MAX_TOKENS_DIA !== undefined && env.CLAUDE_MAX_TOKENS_DIA !== "") {
    config.maxTokensDia = leerEntero(env, "CLAUDE_MAX_TOKENS_DIA", 0, 1, MAX_TOKENS_DIA_MAXIMO);
  }
  return config;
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

export interface TopesTokens {
  // Tope diario de tokens. Ausente: no limita por tokens, pero se siguen contando.
  maximo?: number;
  // Tokens ya consumidos hoy (persistidos) al crear el tope.
  usadosHoy?: number;
}

// Tope diario de llamadas y, opcionalmente, de tokens a claude -p, por dia UTC.
// Se reinicia al cambiar de dia.
// LIMITACION (issue 49): tras un reinicio, el contador de llamadas se toma de las
// extracciones y del asistente persistidos hoy (ver scoring/tope.ts), asi que una
// llamada fallida no cuenta como llamada. Sus tokens reales si se persisten en
// consumo_claude (con registrarConsumo) y vuelven a contar; la estimacion de
// tokens sin usage no se persiste y se pierde al reiniciar.
export class TopeDiario {
  private readonly maximo: number;
  private readonly maximoTokens: number | undefined;
  private readonly ahora: () => Date;
  private dia: string;
  private usadas: number;
  private tokens: number;

  constructor(
    maximo: number,
    ahora: () => Date = () => new Date(),
    usadasHoy = 0,
    tokens: TopesTokens = {},
  ) {
    this.maximo = maximo;
    this.maximoTokens = tokens.maximo;
    this.ahora = ahora;
    this.dia = diaUtc(ahora());
    this.usadas = usadasHoy;
    this.tokens = tokens.usadosHoy ?? 0;
  }

  // Falso si se han agotado las llamadas o los tokens del dia. No gasta una llamada si rechaza.
  consumir(): boolean {
    this.actualizarDia();
    if (this.usadas >= this.maximo) {
      return false;
    }
    if (this.maximoTokens !== undefined && this.tokens >= this.maximoTokens) {
      return false;
    }
    this.usadas += 1;
    return true;
  }

  // Indica si consumir() tendria exito (llamadas y tokens), sin gastar nada.
  disponible(): boolean {
    this.actualizarDia();
    if (this.usadas >= this.maximo) {
      return false;
    }
    return this.maximoTokens === undefined || this.tokens < this.maximoTokens;
  }

  // Suma tokens (entrada mas salida) consumidos por una llamada ya realizada.
  registrarTokens(cantidad: number): void {
    this.actualizarDia();
    this.tokens += cantidad;
  }

  tokensUsados(): number {
    this.actualizarDia();
    return this.tokens;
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
      this.tokens = 0;
    }
  }
}

// Suma el consumo de una llamada a los tokens del dia y, si se indica, lo persiste con su finalidad.
// Sin consumo (sobre sin usage valido) suma TOKENS_ESTIMADOS_SIN_USAGE para no subestimar el tope,
// no registra nada y avisa con un mensaje fijo. Nunca lanza: un fallo al persistir solo avisa,
// sin texto de la oferta ni datos sensibles.
export async function contabilizarConsumo(
  sumarTokens: (cantidad: number) => void,
  finalidad: FinalidadConsumo,
  consumo: ConsumoLlamada | null,
  registrar?: RegistrarConsumo,
): Promise<void> {
  if (consumo === null) {
    sumarTokens(TOKENS_ESTIMADOS_SIN_USAGE);
    console.warn("[WARNING] La llamada a claude no informo su consumo; se suma una estimacion");
    return;
  }
  sumarTokens(consumo.tokensEntrada + consumo.tokensSalida);
  if (registrar === undefined) {
    return;
  }
  try {
    await registrar(finalidad, consumo);
  } catch {
    console.warn("[WARNING] No se pudo registrar el consumo de tokens de una llamada a claude");
  }
}

// Resultado de un proceso lanzado. `stdout` es lo recibido hasta el final, aunque el estado sea
// de fallo o timeout: el sobre del CLI puede traer el uso de tokens de una llamada ya gastada.
// `sinProceso` es true solo si el proceso no llego a lanzarse (no hay consumo que contar).
// `detalle` es un motivo clasificado (ver motivoDelCli), nunca texto libre de stderr o de result.
export type Ejecucion =
  | { estado: "timeout"; stdout: string }
  | { estado: "fallo"; detalle: string; stdout: string; sinProceso: boolean }
  | { estado: "terminada"; stdout: string };

function mensajeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// Motivos cerrados de fallo del CLI. El texto libre de stderr o de result no sale nunca al
// detalle: solo se clasifica. Se comprueban en orden; sin coincidencia, "error no clasificado".
const MOTIVOS_CLI: [patron: RegExp, motivo: string][] = [
  [/rate limit|usage limit|429|quota/i, "limite de uso"],
  [/authentication|unauthorized|401|invalid api key|oauth/i, "autenticacion"],
  [/overloaded|529/i, "servicio sobrecargado"],
  [/max turns|max_turns/i, "limite de turnos"],
];
const MOTIVO_NO_CLASIFICADO = "error no clasificado";
const CODIGO_ERROR_SISTEMA = /^[A-Z0-9_]+$/;

export function motivoDelCli(texto: string): string {
  return MOTIVOS_CLI.find(([patron]) => patron.test(texto))?.[1] ?? MOTIVO_NO_CLASIFICADO;
}

// Detalle de un proceso que no se pudo lanzar. Solo lleva el codigo de sistema (p. ej. ENOENT).
function detalleDeLanzamiento(error: unknown): string {
  const codigo =
    typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
  return typeof codigo === "string" && CODIGO_ERROR_SISTEMA.test(codigo)
    ? `No se pudo lanzar el CLI (${codigo})`
    : "No se pudo lanzar el CLI";
}

// Lanza el proceso sin shell, escribe la entrada y espera. Nunca rechaza.
export function ejecutar(
  ejecutable: string,
  argumentos: string[],
  entrada: string,
  entorno: NodeJS.ProcessEnv,
  timeoutMs: number,
  senal?: AbortSignal,
): Promise<Ejecucion> {
  return new Promise<Ejecucion>((resolver) => {
    if (senal?.aborted) {
      resolver({ estado: "fallo", detalle: DETALLE_CANCELADA, stdout: "", sinProceso: true });
      return;
    }
    let hijo: ChildProcess;
    try {
      hijo = spawn(ejecutable, argumentos, {
        env: entorno,
        cwd: tmpdir(),
        shell: false,
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch (error) {
      resolver({ estado: "fallo", detalle: detalleDeLanzamiento(error), stdout: "", sinProceso: true });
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
      senal?.removeEventListener("abort", cancelar);
      resolver(ejecucion);
    };

    const cancelar = (): void => {
      hijo.kill("SIGKILL");
      terminar({ estado: "fallo", detalle: DETALLE_CANCELADA, stdout, sinProceso: false });
    };

    const temporizador = setTimeout(() => {
      hijo.kill("SIGKILL");
      terminar({ estado: "timeout", stdout });
    }, timeoutMs);
    senal?.addEventListener("abort", cancelar, { once: true });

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
        terminar({
          estado: "fallo",
          detalle: "Salida del CLI demasiado grande",
          stdout,
          sinProceso: false,
        });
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

    // Sin pid, el sistema no llego a crear el proceso (p. ej. ENOENT).
    hijo.on("error", (error) => {
      terminar({
        estado: "fallo",
        detalle: detalleDeLanzamiento(error),
        stdout,
        sinProceso: hijo.pid === undefined,
      });
    });
    hijo.on("close", (codigo) => {
      if (codigo === 0) {
        terminar({ estado: "terminada", stdout });
      } else {
        terminar({
          estado: "fallo",
          detalle: `Codigo de salida ${String(codigo)} (${motivoDelCli(stderr)})`,
          stdout,
          sinProceso: false,
        });
      }
    });
  });
}

// Cuenta el consumo de una ejecucion, sea cual sea su estado. Sin proceso lanzado no hay
// consumo que contar: no suma, no registra y no avisa.
export async function contabilizarEjecucion(
  sumarTokens: (cantidad: number) => void,
  finalidad: FinalidadConsumo,
  ejecucion: Ejecucion,
  registrar?: RegistrarConsumo,
): Promise<void> {
  if (ejecucion.estado === "fallo" && ejecucion.sinProceso) {
    return;
  }
  await contabilizarConsumo(sumarTokens, finalidad, leerConsumoSalida(ejecucion.stdout), registrar);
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
    return sinPuntuar("tope_diario", "Tope diario de llamadas o tokens alcanzado");
  }

  const { config } = opciones;
  const entorno = opciones.entorno ?? entornoMinimo(process.env);
  const token = entorno.CLAUDE_CODE_OAUTH_TOKEN;
  const secretos = [...secretosDeEntorno(process.env), ...secretosDeEntorno(entorno)];
  // Oculta el token y los secretos del entorno en cualquier texto que pueda salir al detalle.
  // Se hace antes de limitarDetalle, para que un secreto cortado por el limite no quede a medias.
  const redactar = (texto: string): string =>
    sanearTexto(token ? texto.split(token).join("[redactado]") : texto, secretos);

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
    opciones.senal,
  );

  // El consumo se cuenta antes de validar la salida o el estado: la llamada gasto tokens aunque
  // el CLI reporte error, agote el tiempo o devuelva una salida no valida.
  await contabilizarEjecucion(
    (cantidad) => opciones.tope.registrarTokens(cantidad),
    opciones.finalidad ?? "extraccion",
    ejecucion,
    opciones.registrarConsumo,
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
    return sinPuntuar("error_api", motivoDelCli(typeof campos.result === "string" ? campos.result : ""));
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
// Al abortar la senal corta el lote y devuelve solo las completadas (un prefijo de `ofertas`).
export async function puntuarLote(
  ofertas: OfertaNormalizada[],
  perfil: Perfil,
  opciones: OpcionesPuntuacion,
): Promise<ResultadoPuntuacion[]> {
  const resultados: ResultadoPuntuacion[] = [];
  for (const oferta of ofertas) {
    if (opciones.senal?.aborted) {
      break;
    }
    const resultado = await puntuarOferta(oferta, perfil, opciones);
    if (resultado.estado === "sin_puntuar" && resultado.detalle === DETALLE_CANCELADA) {
      break;
    }
    resultados.push(resultado);
  }
  return resultados;
}
