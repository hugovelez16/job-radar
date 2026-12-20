import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { DEFINICIONES_HERRAMIENTAS } from "./definiciones.js";
import { llamarSocket } from "./socket.js";
import { HERRAMIENTAS_ASISTENTE, type ResultadoHerramienta } from "./tipos.js";

// Servidor MCP minimo por stdio (JSON-RPC 2.0 delimitado por saltos de linea) que lanza el CLI de
// Claude como proceso hijo (ADR-0006, punto 3). No tiene credenciales ni acceso a la base de datos:
// reenvia cada llamada al worker por el socket Unix del turno. No debe importar `@job-radar/db`.

interface PeticionRpc {
  jsonrpc?: string;
  id?: number | string | null;
  method?: string;
  params?: unknown;
}

export interface RespuestaRpc {
  jsonrpc: "2.0";
  id: number | string | null;
  result?: unknown;
  error?: { code: number; message: string };
}

export interface DepsManejador {
  llamar: (herramienta: string, argumentos: unknown) => Promise<ResultadoHerramienta>;
}

const VERSION_PROTOCOLO_POR_DEFECTO = "2024-11-05";

function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === "object" && valor !== null && !Array.isArray(valor);
}

export function crearManejadorMcp({ llamar }: DepsManejador) {
  return async function manejar(peticion: PeticionRpc): Promise<RespuestaRpc | null> {
    const esNotificacion = peticion.id === undefined;
    const id = peticion.id ?? null;
    const ok = (result: unknown): RespuestaRpc => ({ jsonrpc: "2.0", id, result });

    switch (peticion.method) {
      case "initialize": {
        const params = esObjeto(peticion.params) ? peticion.params : {};
        const version =
          typeof params.protocolVersion === "string"
            ? params.protocolVersion
            : VERSION_PROTOCOLO_POR_DEFECTO;
        return ok({
          protocolVersion: version,
          capabilities: { tools: {} },
          serverInfo: { name: "asistente", version: "1.0.0" },
        });
      }
      case "notifications/initialized":
        return null;
      case "ping":
        return ok({});
      case "tools/list":
        return ok({
          tools: DEFINICIONES_HERRAMIENTAS.map((d) => ({
            name: d.nombre,
            description: d.descripcion,
            inputSchema: d.inputSchema,
          })),
        });
      case "tools/call": {
        const params = esObjeto(peticion.params) ? peticion.params : {};
        const nombre = params.name;
        const conocida = HERRAMIENTAS_ASISTENTE.find((h) => h === nombre);
        if (!conocida) {
          return ok({
            content: [{ type: "text", text: "herramienta desconocida" }],
            isError: true,
          });
        }
        const resultado = await llamar(conocida, params.arguments ?? {});
        return ok({
          content: [{ type: "text", text: resultado.ok ? resultado.texto : resultado.error }],
          isError: !resultado.ok,
        });
      }
      default:
        if (esNotificacion) {
          return null;
        }
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32601, message: "metodo no encontrado" },
        };
    }
  };
}

function main(): void {
  const ruta = process.env.ASISTENTE_SOCKET;
  const token = process.env.ASISTENTE_TOKEN_TURNO;
  if (!ruta || !token) {
    process.stderr.write("[ERROR] faltan ASISTENTE_SOCKET o ASISTENTE_TOKEN_TURNO\n");
    process.exit(1);
  }

  const manejar = crearManejadorMcp({
    llamar: (herramienta, argumentos) => llamarSocket({ ruta, token, herramienta, argumentos }),
  });

  const lector = createInterface({ input: process.stdin, crlfDelay: Infinity });
  let pendientes = 0;
  let entradaCerrada = false;
  const intentarSalir = (): void => {
    if (entradaCerrada && pendientes === 0) {
      process.exit(0);
    }
  };

  lector.on("line", (linea) => {
    if (linea.trim() === "") {
      return;
    }
    let peticion: PeticionRpc;
    try {
      const datos: unknown = JSON.parse(linea);
      if (!esObjeto(datos)) {
        throw new Error("no es un objeto");
      }
      peticion = datos as PeticionRpc;
    } catch {
      const error: RespuestaRpc = {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "JSON no valido" },
      };
      process.stdout.write(`${JSON.stringify(error)}\n`);
      return;
    }
    pendientes += 1;
    manejar(peticion)
      .then((respuesta) => {
        if (respuesta) {
          process.stdout.write(`${JSON.stringify(respuesta)}\n`);
        }
      })
      .catch(() => {
        process.stderr.write("[ERROR] fallo interno del servidor de herramientas\n");
        if (peticion.id !== undefined) {
          const error: RespuestaRpc = {
            jsonrpc: "2.0",
            id: peticion.id,
            error: { code: -32603, message: "error interno" },
          };
          process.stdout.write(`${JSON.stringify(error)}\n`);
        }
      })
      .finally(() => {
        pendientes -= 1;
        intentarSalir();
      });
  });
  lector.on("close", () => {
    entradaCerrada = true;
    intentarSalir();
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main();
}
