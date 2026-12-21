import { randomBytes, randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { llamarWorker } from "../../../../lib/asistente/cliente";
import { NOMBRE_COOKIE, obtenerAcceso, reiniciarAccesoParaTests } from "../../../../lib/auth/acceso";
import { firmarSesion } from "../../../../lib/auth/sesion";
import { codigoTotp } from "../../../../lib/auth/totp";
import { POST } from "./route";

vi.mock("../../../../lib/asistente/cliente", () => ({
  llamarWorker: vi.fn(),
}));

const ALFABETO = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const CLAVES_ENTORNO = [
  "TOTP_SECRET",
  "COOKIE_SECRET",
  "ASISTENTE_ACTIVO",
  "ASISTENTE_SECRETO_INTERNO",
] as const;
const entornoAnterior = Object.fromEntries(
  CLAVES_ENTORNO.map((clave) => [clave, process.env[clave]]),
);
const DURACION_MS = 60_000;
const ORIGEN_PROPIO = "http://localhost";

let totpSecret: string;

function base32Aleatorio(): string {
  return Array.from(randomBytes(32), (byte) => ALFABETO[byte % 32]).join("");
}

beforeEach(() => {
  totpSecret = base32Aleatorio();
  process.env.TOTP_SECRET = totpSecret;
  process.env.COOKIE_SECRET = randomBytes(32).toString("hex");
  process.env.ASISTENTE_ACTIVO = "1";
  process.env.ASISTENTE_SECRETO_INTERNO = randomBytes(32).toString("hex");
  reiniciarAccesoParaTests();
  vi.mocked(llamarWorker).mockReset();
});

afterAll(() => {
  for (const clave of CLAVES_ENTORNO) {
    const valor = entornoAnterior[clave];
    if (valor === undefined) {
      delete process.env[clave];
    } else {
      process.env[clave] = valor;
    }
  }
  reiniciarAccesoParaTests();
});

// Cookie de sesion valida obtenida por el mismo camino que el login.
function cookieValida(): string {
  const resultado = obtenerAcceso().iniciarSesion(codigoTotp(totpSecret, Date.now()), "9.9.9.9");
  if (!resultado.ok) {
    throw new Error("[ERROR] no se pudo iniciar sesion en el test");
  }
  return `${NOMBRE_COOKIE}=${resultado.cookie}`;
}

// Cookie con formato correcto pero firmada con otro secreto.
function cookieFirmadaConOtroSecreto(): string {
  const otro = randomBytes(32).toString("hex");
  return `${NOMBRE_COOKIE}=${firmarSesion(otro, Date.now(), DURACION_MS)}`;
}

interface OpcionesPeticion {
  cookie?: string;
  origen?: string | null;
}

function peticion(cuerpo: string, opciones: OpcionesPeticion = {}): NextRequest {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    host: "localhost",
    "x-forwarded-for": "9.9.9.9",
  };
  const origen = opciones.origen === undefined ? ORIGEN_PROPIO : opciones.origen;
  if (origen !== null) {
    headers.origin = origen;
  }
  if (opciones.cookie !== undefined) {
    headers.cookie = opciones.cookie;
  }
  return new NextRequest("http://localhost/api/asistente/mensajes", {
    method: "POST",
    headers,
    body: cuerpo,
  });
}

function pedirConCookie(cuerpo: unknown): NextRequest {
  return peticion(JSON.stringify(cuerpo), { cookie: cookieValida() });
}

const CUERPO_VALIDO = { sesionId: null, texto: "Hola, que ofertas hay hoy?" };

function respuestaWorker(cuerpo: unknown = {}): { estado: number; cuerpo: unknown } {
  return {
    estado: 200,
    cuerpo: {
      sesionId: randomUUID(),
      mensajeId: "42",
      respuesta: "Respuesta de prueba",
      ...(typeof cuerpo === "object" && cuerpo !== null ? cuerpo : {}),
    },
  };
}

describe("POST /api/asistente/mensajes sin sesion valida", () => {
  it("sin cookie responde 401 con cuerpo vacio y no llama al worker", async () => {
    const respuesta = await POST(peticion(JSON.stringify(CUERPO_VALIDO)));

    expect(respuesta.status).toBe(401);
    expect(await respuesta.text()).toBe("");
    expect(llamarWorker).not.toHaveBeenCalled();
  });

  it("con cookie firmada con otro secreto responde 401", async () => {
    const respuesta = await POST(
      peticion(JSON.stringify(CUERPO_VALIDO), { cookie: cookieFirmadaConOtroSecreto() }),
    );

    expect(respuesta.status).toBe(401);
    expect(llamarWorker).not.toHaveBeenCalled();
  });

  it("comprueba la sesion antes que el origen: sin cookie y origen ajeno responde 401", async () => {
    const respuesta = await POST(
      peticion(JSON.stringify(CUERPO_VALIDO), { origen: "https://evil.invalid" }),
    );

    expect(respuesta.status).toBe(401);
    expect(llamarWorker).not.toHaveBeenCalled();
  });
});

describe("POST /api/asistente/mensajes con sesion valida", () => {
  it("con origen distinto responde 403 y no llama al worker", async () => {
    const respuesta = await POST(
      peticion(JSON.stringify(CUERPO_VALIDO), {
        cookie: cookieValida(),
        origen: "https://evil.invalid",
      }),
    );

    expect(respuesta.status).toBe(403);
    expect(llamarWorker).not.toHaveBeenCalled();
  });

  it("sin cabecera Origin responde 403 y no llama al worker", async () => {
    const respuesta = await POST(
      peticion(JSON.stringify(CUERPO_VALIDO), { cookie: cookieValida(), origen: null }),
    );

    expect(respuesta.status).toBe(403);
    expect(llamarWorker).not.toHaveBeenCalled();
  });

  it("con el asistente desactivado responde 503 asistente_desactivado y no llama al worker", async () => {
    process.env.ASISTENTE_ACTIVO = "0";

    const respuesta = await POST(pedirConCookie(CUERPO_VALIDO));

    expect(respuesta.status).toBe(503);
    expect(await respuesta.json()).toEqual({ error: "asistente_desactivado" });
    expect(llamarWorker).not.toHaveBeenCalled();
  });

  it("con un secreto interno de menos de 32 caracteres responde 503", async () => {
    process.env.ASISTENTE_SECRETO_INTERNO = randomBytes(16).toString("hex").slice(0, 31);

    const respuesta = await POST(pedirConCookie(CUERPO_VALIDO));

    expect(respuesta.status).toBe(503);
    expect(llamarWorker).not.toHaveBeenCalled();
  });

  it("con el asistente desactivado responde 503 antes de validar el cuerpo", async () => {
    process.env.ASISTENTE_ACTIVO = "0";

    const respuesta = await POST(peticion("no es json", { cookie: cookieValida() }));

    expect(respuesta.status).toBe(503);
    expect(llamarWorker).not.toHaveBeenCalled();
  });

  it.each([
    ["cuerpo que no es JSON", "no es json"],
    ["texto vacio", JSON.stringify({ sesionId: null, texto: "" })],
    ["texto solo con espacios", JSON.stringify({ sesionId: null, texto: "   " })],
    ["texto de 2001 caracteres", JSON.stringify({ sesionId: null, texto: "a".repeat(2001) })],
    ["texto que no es string", JSON.stringify({ sesionId: null, texto: 42 })],
    ["sesionId que no es uuid", JSON.stringify({ sesionId: "abc", texto: "Hola" })],
    ["sesionId numerico", JSON.stringify({ sesionId: 7, texto: "Hola" })],
    ["sin campo sesionId", JSON.stringify({ texto: "Hola" })],
    ["sin campo texto", JSON.stringify({ sesionId: null })],
  ])("con %s responde 400 peticion_invalida y no llama al worker", async (_, cuerpo) => {
    const respuesta = await POST(peticion(cuerpo, { cookie: cookieValida() }));

    expect(respuesta.status).toBe(400);
    expect(await respuesta.json()).toEqual({ error: "peticion_invalida" });
    expect(llamarWorker).not.toHaveBeenCalled();
  });

  it("acepta un texto de exactamente 2000 caracteres", async () => {
    vi.mocked(llamarWorker).mockResolvedValue(respuestaWorker());

    const respuesta = await POST(
      pedirConCookie({ sesionId: null, texto: "a".repeat(2000) }),
    );

    expect(respuesta.status).toBe(200);
    expect(llamarWorker).toHaveBeenCalledTimes(1);
  });

  it("reenvia al worker el sesionId y el texto recortado como POST a mensajes", async () => {
    vi.mocked(llamarWorker).mockResolvedValue(respuestaWorker());
    const sesionId = randomUUID();

    await POST(pedirConCookie({ sesionId, texto: "  Ofertas remotas  " }));

    expect(llamarWorker).toHaveBeenCalledTimes(1);
    expect(vi.mocked(llamarWorker).mock.calls[0]?.[0]).toEqual({
      metodo: "POST",
      ruta: "mensajes",
      cuerpo: { sesionId, texto: "Ofertas remotas" },
    });
  });

  it("reenvia sesionId null para una conversacion nueva", async () => {
    vi.mocked(llamarWorker).mockResolvedValue(respuestaWorker());

    await POST(pedirConCookie(CUERPO_VALIDO));

    expect(vi.mocked(llamarWorker).mock.calls[0]?.[0]).toEqual({
      metodo: "POST",
      ruta: "mensajes",
      cuerpo: { sesionId: null, texto: CUERPO_VALIDO.texto },
    });
  });

  it("con respuesta 200 del worker devuelve solo sesionId, mensajeId, respuesta y propuestas vacias", async () => {
    const sesionId = randomUUID();
    const mensajeId = "42";
    vi.mocked(llamarWorker).mockResolvedValue({
      estado: 200,
      cuerpo: {
        sesionId,
        mensajeId,
        respuesta: "Hay tres ofertas nuevas.",
        uso: { tokens: 1234 },
        campoInterno: "no debe salir",
      },
    });

    const respuesta = await POST(pedirConCookie(CUERPO_VALIDO));

    expect(respuesta.status).toBe(200);
    expect(await respuesta.json()).toEqual({
      sesionId,
      mensajeId,
      respuesta: "Hay tres ofertas nuevas.",
      propuestas: [],
    });
  });

  describe("propuestas del worker", () => {
    const PROPUESTA = {
      id: "17",
      tipo: "cambiar_estado",
      tarjeta: "Cambiar la oferta #3 de nueva a descartada",
      motivoModelo: "No encaja con el perfil",
      caducaEn: "2026-12-20T10:15:00.000Z",
      parametros: { estado: "descartada" },
      sesionId: "interno",
    };

    async function propuestasDe(lista: unknown): Promise<unknown> {
      vi.mocked(llamarWorker).mockResolvedValue(respuestaWorker({ propuestas: lista }));
      const respuesta = await POST(pedirConCookie(CUERPO_VALIDO));
      expect(respuesta.status).toBe(200);
      return ((await respuesta.json()) as { propuestas: unknown }).propuestas;
    }

    it("acepta propuestas de recalcular_puntuacion y conserva su tipo", async () => {
      const recalculo = {
        ...PROPUESTA,
        id: "18",
        tipo: "recalcular_puntuacion",
        tarjeta: "Recalcular la puntuacion de la oferta #3 Backend (Acme), hoy 2",
      };

      expect(await propuestasDe([recalculo])).toEqual([
        {
          id: "18",
          tipo: "recalcular_puntuacion",
          tarjeta: "Recalcular la puntuacion de la oferta #3 Backend (Acme), hoy 2",
          motivo: "No encaja con el perfil",
          caducaEn: "2026-12-20T10:15:00.000Z",
        },
      ]);
    });

    it("descarta propuestas de un tipo desconocido", async () => {
      expect(await propuestasDe([{ ...PROPUESTA, id: "19", tipo: "borrar_oferta" }])).toEqual([]);
    });

    it("reenvia la propuesta reducida a id, tipo, tarjeta, motivo y caducaEn", async () => {
      expect(await propuestasDe([PROPUESTA])).toEqual([
        {
          id: "17",
          tipo: "cambiar_estado",
          tarjeta: "Cambiar la oferta #3 de nueva a descartada",
          motivo: "No encaja con el perfil",
          caducaEn: "2026-12-20T10:15:00.000Z",
        },
      ]);
    });

    it("recorta tarjeta a 500 y motivo a 300 caracteres", async () => {
      const [propuesta] = (await propuestasDe([
        { ...PROPUESTA, tarjeta: "t".repeat(600), motivoModelo: "m".repeat(400) },
      ])) as { tarjeta: string; motivo: string }[];

      expect(propuesta?.tarjeta).toHaveLength(500);
      expect(propuesta?.motivo).toHaveLength(300);
    });

    it("descarta las propuestas que no encajan y conserva las validas", async () => {
      const lista = [
        { ...PROPUESTA, id: "abc" },
        { ...PROPUESTA, id: 5 },
        { ...PROPUESTA, tipo: "borrar_oferta" },
        { ...PROPUESTA, tarjeta: 3 },
        { ...PROPUESTA, motivoModelo: undefined },
        { ...PROPUESTA, caducaEn: 123 },
        "texto",
        null,
        { ...PROPUESTA, id: "18" },
      ];

      const resultado = (await propuestasDe(lista)) as { id: string }[];

      expect(resultado.map((p) => p.id)).toEqual(["18"]);
    });

    it("acepta como mucho 5 propuestas", async () => {
      const lista = Array.from({ length: 8 }, (_, i) => ({ ...PROPUESTA, id: String(i + 1) }));

      expect(await propuestasDe(lista)).toHaveLength(5);
    });

    it("si propuestas es una cadena devuelve una lista vacia", async () => {
      expect(await propuestasDe("no es lista")).toEqual([]);
    });

    it("si propuestas es un objeto devuelve una lista vacia", async () => {
      expect(await propuestasDe({ id: "1" })).toEqual([]);
    });

    it("pasa markdown y HTML de tarjeta y motivo sin tocarlos", async () => {
      const [propuesta] = (await propuestasDe([
        { ...PROPUESTA, tarjeta: "<b>x</b> **y**", motivoModelo: "[a](https://e.invalid)" },
      ])) as { tarjeta: string; motivo: string }[];

      expect(propuesta?.tarjeta).toBe("<b>x</b> **y**");
      expect(propuesta?.motivo).toBe("[a](https://e.invalid)");
    });
  });

  it("con respuesta 200 del worker y mensajeId entero positivo no descarta la respuesta y la normaliza a cadena", async () => {
    const sesionId = randomUUID();
    vi.mocked(llamarWorker).mockResolvedValue({
      estado: 200,
      cuerpo: {
        sesionId,
        mensajeId: 42,
        respuesta: "Hay tres ofertas nuevas.",
      },
    });

    const respuesta = await POST(pedirConCookie(CUERPO_VALIDO));

    expect(respuesta.status).toBe(200);
    expect(await respuesta.json()).toEqual({
      sesionId,
      mensajeId: "42",
      respuesta: "Hay tres ofertas nuevas.",
      propuestas: [],
    });
  });

  it.each(["", "   ", 0, -1, 1.5, null, undefined, {}])(
    "con respuesta 200 del worker y mensajeId invalido (%j) responde 502 error_asistente",
    async (mensajeIdInvalido) => {
      vi.mocked(llamarWorker).mockResolvedValue({
        estado: 200,
        cuerpo: {
          sesionId: randomUUID(),
          mensajeId: mensajeIdInvalido,
          respuesta: "Respuesta de prueba",
        },
      });

      const respuesta = await POST(pedirConCookie(CUERPO_VALIDO));

      expect(respuesta.status).toBe(502);
      expect(await respuesta.json()).toEqual({ error: "error_asistente" });
    },
  );

  it("recorta la respuesta del modelo a 4000 caracteres", async () => {
    vi.mocked(llamarWorker).mockResolvedValue(respuestaWorker({ respuesta: "a".repeat(4500) }));

    const respuesta = await POST(pedirConCookie(CUERPO_VALIDO));
    const cuerpo = (await respuesta.json()) as { respuesta: string };

    expect(respuesta.status).toBe(200);
    expect(cuerpo.respuesta).toHaveLength(4000);
  });

  it("pasa markdown, HTML y URL de la respuesta sin tocarlos", async () => {
    const respuestaModelo =
      "**negrita** <img src=x onerror=alert(1)> <script>x</script> [enlace](https://ejemplo.invalid) https://ejemplo.invalid";
    vi.mocked(llamarWorker).mockResolvedValue(respuestaWorker({ respuesta: respuestaModelo }));

    const respuesta = await POST(pedirConCookie(CUERPO_VALIDO));
    const cuerpo = (await respuesta.json()) as { respuesta: string };

    expect(respuesta.status).toBe(200);
    expect(cuerpo.respuesta).toBe(respuestaModelo);
  });

  it.each(["tope_sesion", "tope_dia", "tope_global", "ocupado"])(
    "con 429 y razon %s responde 429 con esa razon",
    async (razon) => {
      vi.mocked(llamarWorker).mockResolvedValue({ estado: 429, cuerpo: { razon } });

      const respuesta = await POST(pedirConCookie(CUERPO_VALIDO));

      expect(respuesta.status).toBe(429);
      expect(await respuesta.json()).toEqual({ razon });
    },
  );

  it("con 429 y una razon desconocida responde 502 error_asistente", async () => {
    vi.mocked(llamarWorker).mockResolvedValue({ estado: 429, cuerpo: { razon: "otra_cosa" } });

    const respuesta = await POST(pedirConCookie(CUERPO_VALIDO));

    expect(respuesta.status).toBe(502);
    expect(await respuesta.json()).toEqual({ error: "error_asistente" });
  });

  it("con 429 sin cuerpo responde 502 error_asistente", async () => {
    vi.mocked(llamarWorker).mockResolvedValue({ estado: 429, cuerpo: null });

    const respuesta = await POST(pedirConCookie(CUERPO_VALIDO));

    expect(respuesta.status).toBe(502);
    expect(await respuesta.json()).toEqual({ error: "error_asistente" });
  });

  it("con 410 del worker responde 410 sesion_caducada", async () => {
    vi.mocked(llamarWorker).mockResolvedValue({ estado: 410, cuerpo: null });

    const respuesta = await POST(pedirConCookie(CUERPO_VALIDO));

    expect(respuesta.status).toBe(410);
    expect(await respuesta.json()).toEqual({ error: "sesion_caducada" });
  });

  it.each([400, 404])("con %i del worker responde 400 peticion_invalida", async (estado) => {
    vi.mocked(llamarWorker).mockResolvedValue({ estado, cuerpo: null });

    const respuesta = await POST(pedirConCookie(CUERPO_VALIDO));

    expect(respuesta.status).toBe(400);
    expect(await respuesta.json()).toEqual({ error: "peticion_invalida" });
  });

  it("con 504 del worker responde 504 timeout", async () => {
    vi.mocked(llamarWorker).mockResolvedValue({ estado: 504, cuerpo: null });

    const respuesta = await POST(pedirConCookie(CUERPO_VALIDO));

    expect(respuesta.status).toBe(504);
    expect(await respuesta.json()).toEqual({ error: "timeout" });
  });

  it.each([500, 401, 503])(
    "con %i del worker responde 502 error_asistente",
    async (estado) => {
      vi.mocked(llamarWorker).mockResolvedValue({ estado, cuerpo: null });

      const respuesta = await POST(pedirConCookie(CUERPO_VALIDO));

      expect(respuesta.status).toBe(502);
      expect(await respuesta.json()).toEqual({ error: "error_asistente" });
    },
  );

  it("con error de red hacia el worker responde 502 error_asistente", async () => {
    vi.mocked(llamarWorker).mockResolvedValue({ error: "red" });

    const respuesta = await POST(pedirConCookie(CUERPO_VALIDO));

    expect(respuesta.status).toBe(502);
    expect(await respuesta.json()).toEqual({ error: "error_asistente" });
  });

  it("nunca reenvia el texto de error del worker", async () => {
    const detalleInterno = "detalle-interno-del-worker-no-reenviar";
    vi.mocked(llamarWorker).mockResolvedValue({
      estado: 500,
      cuerpo: { error: detalleInterno },
    });

    const respuesta = await POST(pedirConCookie(CUERPO_VALIDO));
    const texto = await respuesta.text();

    expect(respuesta.status).toBe(502);
    expect(texto).not.toContain(detalleInterno);
  });
});
