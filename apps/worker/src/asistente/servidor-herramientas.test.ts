import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { crearManejadorMcp } from "./servidor-herramientas.js";
import { crearServidorSocket } from "./socket.js";
import { HERRAMIENTAS_ASISTENTE, type ResultadoHerramienta } from "./tipos.js";

describe("crearManejadorMcp", () => {
  const llamar = vi.fn(
    async (): Promise<ResultadoHerramienta> => ({ ok: true, texto: "respuesta" }),
  );
  const manejar = crearManejadorMcp({ llamar });

  it("initialize devuelve la version del cliente y las capacidades", async () => {
    const r = await manejar({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-03-26" },
    });
    expect(r).toEqual({
      jsonrpc: "2.0",
      id: 1,
      result: {
        protocolVersion: "2025-03-26",
        capabilities: { tools: {} },
        serverInfo: { name: "asistente", version: "1.0.0" },
      },
    });
    const sin = await manejar({ jsonrpc: "2.0", id: 2, method: "initialize" });
    expect((sin?.result as { protocolVersion: string }).protocolVersion).toBe("2024-11-05");
  });

  it("no responde a notificaciones y atiende ping", async () => {
    expect(await manejar({ jsonrpc: "2.0", method: "notifications/initialized" })).toBeNull();
    expect(await manejar({ jsonrpc: "2.0", id: 3, method: "ping" })).toEqual({
      jsonrpc: "2.0",
      id: 3,
      result: {},
    });
  });

  it("tools/list devuelve exactamente siete herramientas", async () => {
    const r = await manejar({ jsonrpc: "2.0", id: 4, method: "tools/list" });
    const tools = (r?.result as { tools: { name: string; description: string; inputSchema: object }[] })
      .tools;
    expect(tools.map((t) => t.name)).toEqual([...HERRAMIENTAS_ASISTENTE]);
    expect(tools).toHaveLength(7);
    expect(tools[0]?.inputSchema).toBeTypeOf("object");
  });

  it("tools/call reenvia y envuelve el resultado", async () => {
    const r = await manejar({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "ver_oferta", arguments: { id: 2 } },
    });
    expect(llamar).toHaveBeenCalledWith("ver_oferta", { id: 2 });
    expect(r?.result).toEqual({ content: [{ type: "text", text: "respuesta" }], isError: false });
  });

  it("tools/call con error marca isError", async () => {
    const m = crearManejadorMcp({ llamar: async () => ({ ok: false, error: "fallo" }) });
    const r = await m({
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: { name: "ver_perfil", arguments: {} },
    });
    expect(r?.result).toEqual({ content: [{ type: "text", text: "fallo" }], isError: true });
  });

  it("rechaza una herramienta desconocida sin llamar al socket", async () => {
    const espia = vi.fn(async (): Promise<ResultadoHerramienta> => ({ ok: true, texto: "" }));
    const m = crearManejadorMcp({ llamar: espia });
    const r = await m({
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: { name: "Bash", arguments: {} },
    });
    expect((r?.result as { isError: boolean }).isError).toBe(true);
    expect(espia).not.toHaveBeenCalled();
  });

  it("metodo desconocido devuelve -32601", async () => {
    const r = await manejar({ jsonrpc: "2.0", id: 8, method: "resources/list" });
    expect(r).toMatchObject({ jsonrpc: "2.0", id: 8, error: { code: -32601 } });
  });
});

describe("servidor-herramientas como proceso hijo", () => {
  it("atiende initialize, tools/list y tools/call por stdio", async () => {
    const dir = mkdtempSync(join(tmpdir(), "asistente-mcp-"));
    const ruta = join(dir, "s.sock");
    const token = randomBytes(24).toString("hex");
    const ejecutar = vi.fn(async (): Promise<ResultadoHerramienta> => ({ ok: true, texto: "desde-worker" }));
    const servidor = await crearServidorSocket({ ruta, token, ejecutar });
    try {
      const fichero = fileURLToPath(new URL("./servidor-herramientas.ts", import.meta.url));
      const hijo = spawn(process.execPath, ["--import", "tsx", fichero], {
        cwd: fileURLToPath(new URL("../..", import.meta.url)),
        env: { ASISTENTE_SOCKET: ruta, ASISTENTE_TOKEN_TURNO: token },
        stdio: ["pipe", "pipe", "pipe"],
      });
      const respuestas = new Map<number, { result?: unknown }>();
      let buffer = "";
      let stderr = "";
      hijo.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
      const listo = new Promise<void>((resolve) => {
        hijo.stdout.on("data", (d: Buffer) => {
          buffer += d.toString();
          let i = buffer.indexOf("\n");
          while (i !== -1) {
            const linea = buffer.slice(0, i);
            buffer = buffer.slice(i + 1);
            const msg = JSON.parse(linea) as { id: number; result?: unknown };
            respuestas.set(msg.id, msg);
            if (respuestas.size === 3) resolve();
            i = buffer.indexOf("\n");
          }
        });
      });
      hijo.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} })}\n`);
      hijo.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
      hijo.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" })}\n`);
      hijo.stdin.write(
        `${JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "ver_perfil", arguments: {} } })}\n`,
      );
      await Promise.race([
        listo,
        new Promise((_, rechazar) =>
          setTimeout(() => rechazar(new Error(`sin respuesta; stderr: ${stderr}`)), 20_000),
        ),
      ]);
      hijo.stdin.end();
      hijo.kill();

      expect(respuestas.get(1)?.result).toMatchObject({ serverInfo: { name: "asistente" } });
      expect((respuestas.get(2)?.result as { tools: unknown[] }).tools).toHaveLength(7);
      expect(respuestas.get(3)?.result).toEqual({
        content: [{ type: "text", text: "desde-worker" }],
        isError: false,
      });
      expect(ejecutar).toHaveBeenCalledWith("ver_perfil", {});
      expect(stderr).not.toContain(token);
    } finally {
      await servidor.cerrar();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
