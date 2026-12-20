import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { TEXTO_AVISO_MIGRACION, avisarMigracionFallida } from "../src/avisar-migracion";

// Credenciales de prueba generadas en cada ejecucion; nunca literales.
function credencialesDePrueba() {
  return {
    token: `token-${randomUUID()}`,
    chatId: `chat-${randomUUID()}`,
  };
}

function entornoCon(token: string | undefined, chatId: string | undefined): NodeJS.ProcessEnv {
  return { TELEGRAM_BOT_TOKEN: token, TELEGRAM_CHAT_ID: chatId };
}

function fetchSimulado(respuesta: Response) {
  return vi.fn<typeof fetch>(async () => respuesta);
}

describe("avisarMigracionFallida sin credenciales de Telegram", () => {
  it.each([
    ["el token falta", undefined, "chat-de-prueba"],
    ["el chat id falta", "token-de-prueba", undefined],
    ["el token esta vacio", "", "chat-de-prueba"],
    ["el chat id esta vacio", "token-de-prueba", ""],
    ["faltan ambos", undefined, undefined],
  ])("no llama a fetch y resuelve si %s", async (_descripcion, token, chatId) => {
    const fetchImpl = vi.fn<typeof fetch>();

    await expect(
      avisarMigracionFallida(entornoCon(token, chatId), { fetch: fetchImpl }),
    ).resolves.toBeUndefined();

    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("avisarMigracionFallida con credenciales", () => {
  it("hace una sola llamada POST a sendMessage con el texto fijo", async () => {
    const { token, chatId } = credencialesDePrueba();
    const fetchImpl = fetchSimulado(new Response("{}", { status: 200 }));

    await avisarMigracionFallida(entornoCon(token, chatId), { fetch: fetchImpl });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(String(url)).toBe(`https://api.telegram.org/bot${token}/sendMessage`);
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("Content-Type")).toBe("application/json");
  });

  it("envia en el cuerpo JSON el chat id y el texto del aviso", async () => {
    const { token, chatId } = credencialesDePrueba();
    const fetchImpl = fetchSimulado(new Response("{}", { status: 200 }));

    await avisarMigracionFallida(entornoCon(token, chatId), { fetch: fetchImpl });

    const init = fetchImpl.mock.calls[0]?.[1];
    const cuerpo = JSON.parse(String(init?.body)) as { chat_id: unknown; text: unknown };
    expect(String(cuerpo.chat_id)).toBe(chatId);
    expect(cuerpo.text).toBe(TEXTO_AVISO_MIGRACION);
  });

  it("no incluye en el cuerpo la URL de la base ni otras variables del entorno", async () => {
    const { token, chatId } = credencialesDePrueba();
    const clave = randomUUID();
    const env = {
      ...entornoCon(token, chatId),
      DATABASE_URL: `postgresql://usuario:${clave}@postgres:5432/radar`,
    };
    const fetchImpl = fetchSimulado(new Response("{}", { status: 200 }));

    await avisarMigracionFallida(env, { fetch: fetchImpl });

    const init = fetchImpl.mock.calls[0]?.[1];
    const enviado = String(init?.body);
    expect(enviado).not.toContain(clave);
    expect(enviado).not.toContain("postgresql://");
  });

  it("resuelve sin registrar aviso cuando Telegram responde ok", async () => {
    const { token, chatId } = credencialesDePrueba();
    const fetchImpl = fetchSimulado(new Response("{}", { status: 200 }));
    const log = vi.fn<(mensaje: string) => void>();

    await expect(
      avisarMigracionFallida(entornoCon(token, chatId), { fetch: fetchImpl, log }),
    ).resolves.toBeUndefined();

    expect(log).not.toHaveBeenCalledWith(expect.stringMatching(/^\[WARNING\]/));
  });
});

describe("avisarMigracionFallida nunca rechaza", () => {
  it("resuelve y avisa con [WARNING] sin token ni chat id si fetch lanza", async () => {
    const { token, chatId } = credencialesDePrueba();
    const detalle = `detalle-${randomUUID()}`;
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      throw new Error(`fallo de red hacia bot${token} para ${chatId}: ${detalle}`);
    });
    const log = vi.fn<(mensaje: string) => void>();

    await expect(
      avisarMigracionFallida(entornoCon(token, chatId), { fetch: fetchImpl, log }),
    ).resolves.toBeUndefined();

    expect(log).toHaveBeenCalledTimes(1);
    const mensaje = log.mock.calls[0]?.[0] ?? "";
    expect(mensaje.startsWith("[WARNING]")).toBe(true);
    expect(mensaje).not.toContain(token);
    expect(mensaje).not.toContain(chatId);
    expect(mensaje).not.toContain(detalle);
  });

  it("resuelve y avisa con [WARNING] sin token ni chat id si Telegram responde ok: false", async () => {
    const { token, chatId } = credencialesDePrueba();
    const fetchImpl = fetchSimulado(
      new Response(`{"ok":false,"description":"Unauthorized ${token} ${chatId}"}`, { status: 401 }),
    );
    const log = vi.fn<(mensaje: string) => void>();

    await expect(
      avisarMigracionFallida(entornoCon(token, chatId), { fetch: fetchImpl, log }),
    ).resolves.toBeUndefined();

    expect(log).toHaveBeenCalledTimes(1);
    const mensaje = log.mock.calls[0]?.[0] ?? "";
    expect(mensaje.startsWith("[WARNING]")).toBe(true);
    expect(mensaje).not.toContain(token);
    expect(mensaje).not.toContain(chatId);
  });

  it("resuelve con error 5xx del servidor de Telegram", async () => {
    const { token, chatId } = credencialesDePrueba();
    const fetchImpl = fetchSimulado(new Response("error interno", { status: 500 }));
    const log = vi.fn<(mensaje: string) => void>();

    await expect(
      avisarMigracionFallida(entornoCon(token, chatId), { fetch: fetchImpl, log }),
    ).resolves.toBeUndefined();

    expect(log.mock.calls[0]?.[0] ?? "").toMatch(/^\[WARNING\]/);
  });

  it("resuelve sin lanzar aunque no se pase log", async () => {
    const { token, chatId } = credencialesDePrueba();
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      throw new Error(`fallo ${token}`);
    });

    await expect(
      avisarMigracionFallida(entornoCon(token, chatId), { fetch: fetchImpl }),
    ).resolves.toBeUndefined();
  });
});

describe("TEXTO_AVISO_MIGRACION", () => {
  it("empieza por el prefijo de error del aviso", () => {
    expect(
      TEXTO_AVISO_MIGRACION.startsWith("[ERROR] Fallo en las migraciones de la base de datos"),
    ).toBe(true);
  });

  it("es corto", () => {
    expect(TEXTO_AVISO_MIGRACION.length).toBeLessThanOrEqual(300);
  });

  it("no contiene detalle del error, SQL ni la URL de la base", () => {
    expect(TEXTO_AVISO_MIGRACION).not.toMatch(
      /postgres|:\/\/|\bsql\b|\bselect\b|\bcreate\b|\binsert\b|\balter\b|\bdrop\b/i,
    );
  });
});
