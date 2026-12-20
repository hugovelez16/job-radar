import { createHash, timingSafeEqual } from "node:crypto";
import { chmod, rm } from "node:fs/promises";
import { createConnection, createServer, type Socket } from "node:net";
import type { ResultadoHerramienta } from "./tipos.js";

// Socket Unix temporal entre el servidor MCP (hijo del CLI, sin credenciales) y el worker
// (ADR-0006, punto 3). Protocolo NDJSON: una linea JSON por peticion y por respuesta. Este modulo
// no importa nada de la base de datos: lo carga el servidor MCP (solo `llamarSocket`).

const MAX_LINEA_BYTES = 64 * 1024;
const INACTIVIDAD_MS = 30_000;
const MAX_LLAMADAS_REGISTRADAS = 50;

export interface LlamadaRegistrada {
  herramienta: string;
  argumentos: unknown;
}

export interface ServidorSocket {
  llamadas(): LlamadaRegistrada[];
  cerrar(): Promise<void>;
}

export interface OpcionesServidorSocket {
  ruta: string;
  token: string;
  ejecutar: (nombre: string, argumentos: unknown) => Promise<ResultadoHerramienta>;
}

function hash(valor: string): Buffer {
  return createHash("sha256").update(valor).digest();
}

function tokenValido(recibido: unknown, esperado: string): boolean {
  if (typeof recibido !== "string") {
    return false;
  }
  return timingSafeEqual(hash(recibido), hash(esperado));
}

function responder(socket: Socket, respuesta: ResultadoHerramienta, cerrar: boolean): void {
  const linea = `${JSON.stringify(respuesta)}\n`;
  if (cerrar) {
    socket.end(linea);
  } else {
    socket.write(linea);
  }
}

export async function crearServidorSocket(opciones: OpcionesServidorSocket): Promise<ServidorSocket> {
  const { ruta, token, ejecutar } = opciones;
  const registro: LlamadaRegistrada[] = [];

  async function procesarLinea(socket: Socket, linea: string): Promise<void> {
    let peticion: unknown;
    try {
      peticion = JSON.parse(linea);
    } catch {
      responder(socket, { ok: false, error: "peticion no valida" }, true);
      return;
    }
    if (typeof peticion !== "object" || peticion === null || Array.isArray(peticion)) {
      responder(socket, { ok: false, error: "peticion no valida" }, true);
      return;
    }
    const { token: recibido, herramienta, argumentos } = peticion as Record<string, unknown>;
    if (!tokenValido(recibido, token)) {
      responder(socket, { ok: false, error: "no autorizado" }, true);
      return;
    }
    if (typeof herramienta !== "string") {
      responder(socket, { ok: false, error: "peticion no valida" }, true);
      return;
    }
    if (registro.length < MAX_LLAMADAS_REGISTRADAS) {
      registro.push({ herramienta, argumentos });
    }
    let resultado: ResultadoHerramienta;
    try {
      resultado = await ejecutar(herramienta, argumentos);
    } catch {
      resultado = { ok: false, error: "error interno al consultar" };
    }
    responder(socket, resultado, false);
  }

  const conexiones = new Set<Socket>();
  const servidor = createServer((socket) => {
    conexiones.add(socket);
    socket.on("close", () => conexiones.delete(socket));
    socket.setTimeout(INACTIVIDAD_MS, () => socket.destroy());
    socket.on("error", () => socket.destroy());
    let pendiente = "";
    // Las peticiones de una misma conexion se atienden en orden.
    let cola: Promise<void> = Promise.resolve();
    socket.setEncoding("utf8");
    socket.on("data", (trozo: string) => {
      pendiente += trozo;
      let indice = pendiente.indexOf("\n");
      while (indice !== -1) {
        const linea = pendiente.slice(0, indice);
        pendiente = pendiente.slice(indice + 1);
        if (Buffer.byteLength(linea) > MAX_LINEA_BYTES) {
          responder(socket, { ok: false, error: "linea demasiado larga" }, true);
          return;
        }
        if (linea.trim() !== "") {
          cola = cola.then(() => procesarLinea(socket, linea));
        }
        indice = pendiente.indexOf("\n");
      }
      if (Buffer.byteLength(pendiente) > MAX_LINEA_BYTES) {
        pendiente = "";
        responder(socket, { ok: false, error: "linea demasiado larga" }, true);
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    servidor.once("error", reject);
    servidor.listen(ruta, () => {
      servidor.off("error", reject);
      resolve();
    });
  });
  await chmod(ruta, 0o600);

  return {
    llamadas: () => registro.map((l) => ({ ...l })),
    async cerrar() {
      await new Promise<void>((resolve) => {
        servidor.close(() => resolve());
        for (const conexion of conexiones) {
          conexion.destroy();
        }
      });
      await rm(ruta, { force: true });
    },
  };
}

export interface OpcionesLlamada {
  ruta: string;
  token: string;
  herramienta: string;
  argumentos: unknown;
  timeoutMs?: number;
}

// Cliente del servidor MCP. Nunca rechaza: cualquier fallo de conexion se devuelve como error.
export function llamarSocket(opciones: OpcionesLlamada): Promise<ResultadoHerramienta> {
  const { ruta, token, herramienta, argumentos, timeoutMs = 60_000 } = opciones;
  return new Promise((resolve) => {
    let terminado = false;
    let buffer = "";
    const socket = createConnection(ruta);
    const terminar = (resultado: ResultadoHerramienta): void => {
      if (terminado) return;
      terminado = true;
      socket.destroy();
      resolve(resultado);
    };
    socket.setEncoding("utf8");
    socket.setTimeout(timeoutMs, () => terminar({ ok: false, error: "tiempo de espera agotado" }));
    socket.on("connect", () => {
      socket.write(`${JSON.stringify({ token, herramienta, argumentos })}\n`);
    });
    socket.on("data", (trozo: string) => {
      buffer += trozo;
      const indice = buffer.indexOf("\n");
      if (indice === -1) return;
      try {
        const r = JSON.parse(buffer.slice(0, indice)) as ResultadoHerramienta;
        if (r && typeof r === "object" && r.ok === true && typeof r.texto === "string") {
          terminar({ ok: true, texto: r.texto });
        } else if (r && typeof r === "object" && r.ok === false && typeof r.error === "string") {
          terminar({ ok: false, error: r.error });
        } else {
          terminar({ ok: false, error: "respuesta no valida" });
        }
      } catch {
        terminar({ ok: false, error: "respuesta no valida" });
      }
    });
    socket.on("error", () => terminar({ ok: false, error: "no se pudo conectar con el worker" }));
    socket.on("close", () => terminar({ ok: false, error: "conexion cerrada sin respuesta" }));
  });
}
