import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { llamarWorker } from "./cliente";

const URL_WORKER = "http://worker-prueba.invalid:8081";
const PREFIJO_RUTA = "/interno/asistente/";

function entornoDePrueba(): Record<string, string> {
  return {
    ASISTENTE_ACTIVO: "1",
    ASISTENTE_SECRETO_INTERNO: randomBytes(32).toString("hex"),
    ASISTENTE_URL_INTERNA: URL_WORKER,
  };
}

// Firma esperada, recalculada aqui con node:crypto segun el contrato de ADR-0006.
function firmaEsperada(
  secreto: string,
  partes: { metodo: string; rutaConConsulta: string; marca: string; nonce: string; cuerpo: string },
): string {
  const hashCuerpo = createHash("sha256").update(partes.cuerpo).digest("hex");
  const mensaje = [partes.metodo, partes.rutaConConsulta, partes.marca, partes.nonce, hashCuerpo].join(
    "\n",
  );
  return createHmac("sha256", secreto).update(mensaje).digest("hex");
}

function respuestaJson(estado: number, cuerpo: unknown): Response {
  return new Response(JSON.stringify(cuerpo), {
    status: estado,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("llamarWorker", () => {
  it("envia POST JSON a la ruta interna con cabeceras de firma verificables", async () => {
    const fetchFalso = vi.fn<typeof fetch>(async () =>
      respuestaJson(200, { sesionId: randomUUID(), mensajeId: randomUUID(), respuesta: "ok" }),
    );
    vi.stubGlobal("fetch", fetchFalso);
    const env = entornoDePrueba();
    const cuerpo = { sesionId: null, texto: "Hola" };

    await llamarWorker({ metodo: "POST", ruta: "mensajes", cuerpo }, env);

    expect(fetchFalso).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFalso.mock.calls[0] ?? [];
    expect(url).toBe(`${URL_WORKER}${PREFIJO_RUTA}mensajes`);
    expect(init?.method).toBe("POST");
    expect(init?.body).toBe(JSON.stringify(cuerpo));

    const cabeceras = new Headers(init?.headers);
    expect(cabeceras.get("content-type")).toContain("application/json");
    const marca = cabeceras.get("X-Asistente-Marca") ?? "";
    const nonce = cabeceras.get("X-Asistente-Nonce") ?? "";
    expect(marca).toMatch(/^\d+$/);
    expect(Math.abs(Number(marca) - Date.now())).toBeLessThan(60_000);
    expect(nonce).toMatch(/^[0-9a-f]{32}$/);
    expect(cabeceras.get("X-Asistente-Firma")).toBe(
      firmaEsperada(env.ASISTENTE_SECRETO_INTERNO ?? "", {
        metodo: "POST",
        rutaConConsulta: `${PREFIJO_RUTA}mensajes`,
        marca,
        nonce,
        cuerpo: JSON.stringify(cuerpo),
      }),
    );
  });

  it("firma GET con la ruta y la consulta tal cual se envian y sin cuerpo", async () => {
    const fetchFalso = vi.fn<typeof fetch>(async () =>
      respuestaJson(200, { mensajesRestantesSesion: 3, mensajesRestantesDia: 9 }),
    );
    vi.stubGlobal("fetch", fetchFalso);
    const env = entornoDePrueba();
    const sesionId = randomUUID();

    await llamarWorker({ metodo: "GET", ruta: `estado?sesion=${sesionId}` }, env);

    const [url, init] = fetchFalso.mock.calls[0] ?? [];
    expect(url).toBe(`${URL_WORKER}${PREFIJO_RUTA}estado?sesion=${sesionId}`);
    expect(init?.method).toBe("GET");
    expect(init?.body).toBeUndefined();

    const cabeceras = new Headers(init?.headers);
    const marca = cabeceras.get("X-Asistente-Marca") ?? "";
    const nonce = cabeceras.get("X-Asistente-Nonce") ?? "";
    expect(cabeceras.get("X-Asistente-Firma")).toBe(
      firmaEsperada(env.ASISTENTE_SECRETO_INTERNO ?? "", {
        metodo: "GET",
        rutaConConsulta: `${PREFIJO_RUTA}estado?sesion=${sesionId}`,
        marca,
        nonce,
        cuerpo: "",
      }),
    );
  });

  it("genera un nonce distinto en cada llamada", async () => {
    const fetchFalso = vi.fn<typeof fetch>(async () => respuestaJson(200, {}));
    vi.stubGlobal("fetch", fetchFalso);
    const env = entornoDePrueba();

    await llamarWorker({ metodo: "GET", ruta: "estado" }, env);
    await llamarWorker({ metodo: "GET", ruta: "estado" }, env);

    const nonces = fetchFalso.mock.calls.map(([, init]) =>
      new Headers(init?.headers).get("X-Asistente-Nonce"),
    );
    expect(nonces).toHaveLength(2);
    expect(nonces[0]).not.toBe(nonces[1]);
  });

  it("devuelve estado y cuerpo JSON del worker, incluidos los errores 4xx", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () => respuestaJson(429, { razon: "tope_dia" })),
    );

    const resultado = await llamarWorker({ metodo: "POST", ruta: "mensajes", cuerpo: {} }, entornoDePrueba());

    expect(resultado).toEqual({ estado: 429, cuerpo: { razon: "tope_dia" } });
  });

  it("devuelve cuerpo null si el worker responde con algo que no es JSON", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () => new Response("<html>error interno</html>", { status: 500 })),
    );

    const resultado = await llamarWorker({ metodo: "GET", ruta: "estado" }, entornoDePrueba());

    expect(resultado).toEqual({ estado: 500, cuerpo: null });
  });

  it("devuelve cuerpo null si el worker responde sin cuerpo", async () => {
    vi.stubGlobal("fetch", vi.fn<typeof fetch>(async () => new Response(null, { status: 503 })));

    const resultado = await llamarWorker({ metodo: "GET", ruta: "estado" }, entornoDePrueba());

    expect(resultado).toEqual({ estado: 503, cuerpo: null });
  });

  it("devuelve error red si fetch rechaza, sin lanzar excepcion", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () => {
        throw new TypeError("fallo de red simulado");
      }),
    );

    await expect(
      llamarWorker({ metodo: "GET", ruta: "estado" }, entornoDePrueba()),
    ).resolves.toEqual({ error: "red" });
  });
});
