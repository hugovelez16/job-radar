import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { crearServidorSocket, llamarSocket } from "./socket.js";
import type { ResultadoHerramienta } from "./tipos.js";

let dir: string;
let ruta: string;
let token: string;
const cierres: (() => Promise<void>)[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "asistente-socket-"));
  ruta = join(dir, "s.sock");
  token = randomBytes(24).toString("hex");
});

afterEach(async () => {
  for (const cerrar of cierres.splice(0)) {
    await cerrar();
  }
  rmSync(dir, { recursive: true, force: true });
});

async function levantar(
  ejecutar: (n: string, a: unknown) => Promise<ResultadoHerramienta>,
) {
  const servidor = await crearServidorSocket({ ruta, token, ejecutar });
  cierres.push(() => servidor.cerrar());
  return servidor;
}

function enviarCrudo(datos: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const c = createConnection(ruta);
    let buf = "";
    c.on("data", (d) => (buf += d.toString()));
    c.on("close", () => resolve(buf));
    c.on("error", (e) => {
      // Una linea gigante puede provocar EPIPE/ECONNRESET al cerrar el servidor.
      if (buf) resolve(buf);
      else reject(e);
    });
    c.write(datos);
  });
}

describe("socket", () => {
  it("atiende una llamada con token valido", async () => {
    const ejecutar = vi.fn(async () => ({ ok: true as const, texto: "resultado" }));
    await levantar(ejecutar);
    const r = await llamarSocket({ ruta, token, herramienta: "ver_perfil", argumentos: { a: 1 } });
    expect(r).toEqual({ ok: true, texto: "resultado" });
    expect(ejecutar).toHaveBeenCalledWith("ver_perfil", { a: 1 });
  });

  it("propaga el error de la herramienta", async () => {
    await levantar(async () => ({ ok: false, error: "fallo" }));
    const r = await llamarSocket({ ruta, token, herramienta: "x", argumentos: {} });
    expect(r).toEqual({ ok: false, error: "fallo" });
  });

  it("rechaza un token incorrecto sin ejecutar", async () => {
    const ejecutar = vi.fn(async () => ({ ok: true as const, texto: "no" }));
    const servidor = await levantar(ejecutar);
    const r = await llamarSocket({
      ruta,
      token: randomBytes(24).toString("hex"),
      herramienta: "ver_perfil",
      argumentos: {},
    });
    expect(r).toEqual({ ok: false, error: "no autorizado" });
    expect(ejecutar).not.toHaveBeenCalled();
    expect(servidor.llamadas()).toEqual([]);
  });

  it("rechaza una linea gigante y JSON invalido", async () => {
    const ejecutar = vi.fn(async () => ({ ok: true as const, texto: "x" }));
    await levantar(ejecutar);
    const gigante = await enviarCrudo("a".repeat(70 * 1024));
    expect(gigante === "" || gigante.includes('"ok":false')).toBe(true);
    const invalido = await enviarCrudo("esto no es json\n");
    expect(JSON.parse(invalido.trim())).toMatchObject({ ok: false });
    expect(ejecutar).not.toHaveBeenCalled();
  });

  it("llamadas() guarda nombre y argumentos, nunca resultados", async () => {
    const servidor = await levantar(async () => ({ ok: true, texto: "SECRETO-RESULTADO" }));
    await llamarSocket({ ruta, token, herramienta: "ver_oferta", argumentos: { id: 4 } });
    await llamarSocket({ ruta, token: "otro", herramienta: "ver_oferta", argumentos: { id: 5 } });
    const llamadas = servidor.llamadas();
    expect(llamadas).toEqual([{ herramienta: "ver_oferta", argumentos: { id: 4 } }]);
    expect(JSON.stringify(llamadas)).not.toContain("SECRETO-RESULTADO");
  });

  it("limita llamadas() a 50 entradas", async () => {
    const servidor = await levantar(async () => ({ ok: true, texto: "ok" }));
    for (let i = 0; i < 55; i++) {
      await llamarSocket({ ruta, token, herramienta: "ver_perfil", argumentos: {} });
    }
    expect(servidor.llamadas()).toHaveLength(50);
  });

  it("el socket tiene permisos 0600 y cerrar() lo borra", async () => {
    const servidor = await crearServidorSocket({
      ruta,
      token,
      ejecutar: async () => ({ ok: true, texto: "" }),
    });
    expect(statSync(ruta).mode & 0o777).toBe(0o600);
    await servidor.cerrar();
    expect(existsSync(ruta)).toBe(false);
  });

  it("llamarSocket no rechaza si no hay servidor", async () => {
    const r = await llamarSocket({ ruta, token, herramienta: "x", argumentos: {}, timeoutMs: 500 });
    expect(r.ok).toBe(false);
  });
});
