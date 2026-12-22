import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DETALLE_CANCELADA, type Ejecucion } from "../scoring/claude.js";
import { leerConsumoCli, type ConsumoLlamada } from "../scoring/consumo.js";
import {
  HERRAMIENTAS_ASISTENTE,
  HERRAMIENTAS_VETADAS,
  MAX_CARACTERES_RESPUESTA,
  NOMBRE_SERVIDOR_MCP,
  nombreHerramientaMcp,
} from "./tipos.js";

const MAX_BYTES_SALIDA = 1024 * 1024;
const LONGITUD_DETALLE = 300;

export function construirConfigMcp(opciones: {
  comando: string;
  argumentos: string[];
  entorno: NodeJS.ProcessEnv;
}): string {
  return JSON.stringify({
    mcpServers: {
      [NOMBRE_SERVIDOR_MCP]: {
        type: "stdio",
        command: opciones.comando,
        args: opciones.argumentos,
        env: opciones.entorno,
      },
    },
  });
}

// Argumentos fijos (ADR-0006, punto 3). Nunca --dangerously-skip-permissions ni --bare (este
// ultimo ignora el token). El mensaje va por stdin.
export function construirArgumentosCli(opciones: {
  modelo: string;
  maxTurnos: number;
  promptSistema: string;
  configMcp: string;
}): string[] {
  return [
    "-p",
    "--output-format",
    "json",
    "--tools",
    "",
    "--mcp-config",
    opciones.configMcp,
    "--strict-mcp-config",
    "--allowedTools",
    HERRAMIENTAS_ASISTENTE.map((h) => nombreHerramientaMcp(h)).join(","),
    "--disallowedTools",
    HERRAMIENTAS_VETADAS.join(","),
    "--no-session-persistence",
    "--max-turns",
    String(opciones.maxTurnos),
    "--model",
    opciones.modelo,
    "--system-prompt",
    opciones.promptSistema,
  ];
}

export interface EspacioTemporal {
  raiz: string;
  home: string;
  cwd: string;
  rutaSocket: string;
  limpiar(): Promise<void>;
}

// Directorio temporal por mensaje (modo 0700) con HOME y cwd vacios y la ruta del socket.
export async function crearEspacioTemporal(): Promise<EspacioTemporal> {
  const raiz = await mkdtemp(join(tmpdir(), "asistente-"));
  const home = join(raiz, "home");
  const cwd = join(raiz, "cwd");
  await mkdir(home, { mode: 0o700 });
  await mkdir(cwd, { mode: 0o700 });
  return {
    raiz,
    home,
    cwd,
    rutaSocket: join(raiz, "herramientas.sock"),
    limpiar: () => rm(raiz, { recursive: true, force: true }),
  };
}

export type EjecucionCli = Ejecucion;

function mensajeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// Lanza el proceso sin shell con el entorno exacto, escribe la entrada y espera. Nunca rechaza.
export function ejecutarCli(opciones: {
  ejecutable: string;
  argumentos: string[];
  entrada: string;
  entorno: NodeJS.ProcessEnv;
  cwd: string;
  timeoutMs: number;
  // Senal de apagado del worker: no lanza el proceso y mata el que este en curso.
  senal?: AbortSignal;
}): Promise<EjecucionCli> {
  return new Promise<EjecucionCli>((resolver) => {
    const { senal } = opciones;
    if (senal?.aborted) {
      resolver({ estado: "fallo", detalle: DETALLE_CANCELADA, stdout: "", sinProceso: true });
      return;
    }
    let hijo: ChildProcess;
    try {
      hijo = spawn(opciones.ejecutable, opciones.argumentos, {
        env: opciones.entorno,
        cwd: opciones.cwd,
        shell: false,
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch (error) {
      resolver({ estado: "fallo", detalle: mensajeError(error), stdout: "", sinProceso: true });
      return;
    }

    let stdout = "";
    let stderr = "";
    let bytesStdout = 0;
    let bytesStderr = 0;
    let terminado = false;

    const terminar = (ejecucion: EjecucionCli): void => {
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
    }, opciones.timeoutMs);
    senal?.addEventListener("abort", cancelar, { once: true });

    // EPIPE: el hijo cerro stdin antes de leer. El resultado lo decide la salida.
    hijo.stdin?.on("error", () => undefined);
    hijo.stdin?.end(opciones.entrada);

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
        detalle: mensajeError(error),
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
          detalle: `Codigo de salida ${String(codigo)}. ${stderr.trim()}`,
          stdout,
          sinProceso: false,
        });
      }
    });
  });
}

export type SalidaCli =
  | {
      ok: true;
      texto: string;
      turnos: number;
      usage: unknown;
      totalCostUsd: string | null;
      // Cifras de tokens y coste de la llamada, o null si el uso del sobre no es valido.
      consumo: ConsumoLlamada | null;
    }
  | { ok: false; razon: "salida_invalida" | "error_api"; detalle: string };

// Interpreta el sobre JSON de `claude -p --output-format json`. El detalle oculta los secretos.
export function interpretarSalidaCli(stdout: string, secretos: string[]): SalidaCli {
  const redactar = (texto: string): string => {
    let limpio = texto;
    for (const secreto of secretos) {
      if (secreto !== "") {
        limpio = limpio.split(secreto).join("[redactado]");
      }
    }
    return limpio.slice(0, LONGITUD_DETALLE);
  };
  const invalida = (detalle: string): SalidaCli => ({
    ok: false,
    razon: "salida_invalida",
    detalle: redactar(detalle),
  });

  let sobre: unknown;
  try {
    sobre = JSON.parse(stdout.trim());
  } catch {
    return invalida("La salida del CLI no es JSON");
  }
  if (typeof sobre !== "object" || sobre === null || Array.isArray(sobre)) {
    return invalida("La salida del CLI no es un objeto JSON");
  }

  const campos = sobre as {
    result?: unknown;
    is_error?: unknown;
    num_turns?: unknown;
    usage?: unknown;
    total_cost_usd?: unknown;
  };
  if (typeof campos.result !== "string") {
    return invalida("La salida del CLI no trae texto de resultado");
  }
  if (campos.is_error === true) {
    return { ok: false, razon: "error_api", detalle: redactar(campos.result) };
  }

  return {
    ok: true,
    texto: campos.result.slice(0, MAX_CARACTERES_RESPUESTA),
    turnos: typeof campos.num_turns === "number" ? campos.num_turns : 0,
    usage: campos.usage,
    totalCostUsd: typeof campos.total_cost_usd === "number" ? String(campos.total_cost_usd) : null,
    consumo: leerConsumoCli(sobre),
  };
}
