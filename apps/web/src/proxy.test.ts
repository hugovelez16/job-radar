import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { firmarSesion } from "./lib/auth/sesion";
import { config, proxy } from "./proxy";

const NOMBRE_COOKIE = "sesion";
const DURACION_MS = 60_000;

const secretoAnterior = process.env.COOKIE_SECRET;
let secreto: string;

beforeAll(() => {
  secreto = randomBytes(32).toString("hex");
  process.env.COOKIE_SECRET = secreto;
});

afterAll(() => {
  if (secretoAnterior === undefined) {
    delete process.env.COOKIE_SECRET;
  } else {
    process.env.COOKIE_SECRET = secretoAnterior;
  }
});

function peticion(
  ruta: string,
  cookie?: string,
  cabecerasExtra: Record<string, string> = {},
  origenBase = "http://localhost",
): NextRequest {
  const headers: Record<string, string> = { ...cabecerasExtra };
  if (cookie !== undefined) {
    headers.cookie = `${NOMBRE_COOKIE}=${cookie}`;
  }
  return new NextRequest(`${origenBase}${ruta}`, { headers });
}

// El proxy deja pasar la peticion con la cabecera x-middleware-next.
function dejaPasar(respuesta: Response): boolean {
  return respuesta.headers.get("x-middleware-next") === "1";
}

function redirigeA(respuesta: Response, ruta: string): boolean {
  const destino = respuesta.headers.get("location");
  return (
    respuesta.status === 307 && destino !== null && new URL(destino).pathname === ruta
  );
}

describe("proxy sin sesion", () => {
  it("redirige a /login con 307 las paginas protegidas", async () => {
    const respuesta = await proxy(peticion("/ofertas"));

    expect(redirigeA(respuesta, "/login")).toBe(true);
  });

  it("responde 401 sin cuerpo a la API protegida", async () => {
    const respuesta = await proxy(peticion("/api/ofertas"));

    expect(respuesta.status).toBe(401);
    expect(await respuesta.text()).toBe("");
  });

  it("deja pasar /login, /api/login y /icon.svg sin sesion", async () => {
    expect(dejaPasar(await proxy(peticion("/login")))).toBe(true);
    expect(dejaPasar(await proxy(peticion("/api/login")))).toBe(true);
    expect(dejaPasar(await proxy(peticion("/icon.svg")))).toBe(true);
  });

  it("sigue exigiendo sesion en el resto de rutas y subrutas de icon.svg", async () => {
    for (const ruta of ["/", "/ofertas", "/ofertas/5", "/empresas", "/ejecuciones", "/asistente", "/icon.svg/otra"]) {
      expect(redirigeA(await proxy(peticion(ruta)), "/login"), ruta).toBe(true);
    }
    expect((await proxy(peticion("/api/ofertas"))).status).toBe(401);
  });

  it("ignora una cookie con otro nombre", async () => {
    const valido = firmarSesion(secreto, Date.now(), DURACION_MS);
    const solicitud = new NextRequest("http://localhost/ofertas", {
      headers: { cookie: `otra=${valido}` },
    });

    expect(redirigeA(await proxy(solicitud), "/login")).toBe(true);
  });
});

describe("proxy con cookie de sesion", () => {
  it("deja pasar una sesion vigente en paginas y en la API", async () => {
    const valido = firmarSesion(secreto, Date.now(), DURACION_MS);

    expect(dejaPasar(await proxy(peticion("/ofertas", valido)))).toBe(true);
    expect(dejaPasar(await proxy(peticion("/api/ofertas", valido)))).toBe(true);
  });

  it("rechaza una sesion caducada", async () => {
    const caducado = firmarSesion(secreto, Date.now() - 2 * DURACION_MS, DURACION_MS);

    expect(redirigeA(await proxy(peticion("/ofertas", caducado)), "/login")).toBe(true);
    expect((await proxy(peticion("/api/ofertas", caducado))).status).toBe(401);
  });

  it("rechaza una sesion manipulada", async () => {
    const valido = firmarSesion(secreto, Date.now(), DURACION_MS);
    const manipulado = (valido[0] === "a" ? "b" : "a") + valido.slice(1);

    expect(redirigeA(await proxy(peticion("/ofertas", manipulado)), "/login")).toBe(true);
  });
});

describe("proxy de la oferta sin sesion", () => {
  it("redirige a /login con 307 la pagina de detalle de una oferta", async () => {
    const respuesta = await proxy(peticion("/ofertas/5"));

    expect(redirigeA(respuesta, "/login")).toBe(true);
  });

  it("responde 401 sin cuerpo a la API de detalle de una oferta", async () => {
    const respuesta = await proxy(peticion("/api/ofertas/5"));

    expect(respuesta.status).toBe(401);
    expect(await respuesta.text()).toBe("");
  });
});

describe("proxy de empresas y ejecuciones", () => {
  it("redirige a /login con 307 /empresas y /ejecuciones sin sesion", async () => {
    expect(redirigeA(await proxy(peticion("/empresas")), "/login")).toBe(true);
    expect(redirigeA(await proxy(peticion("/ejecuciones")), "/login")).toBe(true);
  });

  it("deja pasar /empresas y /ejecuciones con una sesion vigente", async () => {
    const valido = firmarSesion(secreto, Date.now(), DURACION_MS);

    expect(dejaPasar(await proxy(peticion("/empresas", valido)))).toBe(true);
    expect(dejaPasar(await proxy(peticion("/ejecuciones", valido)))).toBe(true);
  });
});

describe("proxy de la API de incidencias", () => {
  it("deja pasar sin sesion solo pendientes, informe y estado con id numerico", async () => {
    for (const ruta of [
      "/api/incidencias/pendientes",
      "/api/incidencias/7/informe",
      "/api/incidencias/2147483647/estado",
    ]) {
      expect(dejaPasar(await proxy(peticion(ruta))), ruta).toBe(true);
    }
  });

  it("sigue respondiendo 401 sin cuerpo a cualquier otra ruta de incidencias sin sesion", async () => {
    for (const ruta of [
      "/api/incidencias",
      "/api/incidencias/7",
      "/api/incidencias/pendientes/extra",
      "/api/incidencias/pendientes2",
      "/api/incidencias/7/otra",
      "/api/incidencias/7/informe/extra",
      "/api/incidencias/abc/estado",
      "/api/incidencias/7a/informe",
      "/api/incidencias/-1/estado",
    ]) {
      const respuesta = await proxy(peticion(ruta));
      expect(respuesta.status, ruta).toBe(401);
      expect(await respuesta.text(), ruta).toBe("");
    }
  });

  it("no exime rutas que solo contienen la cadena de incidencias fuera del prefijo /api", async () => {
    expect(redirigeA(await proxy(peticion("/x/api/incidencias/pendientes")), "/login")).toBe(true);
  });

  it("la ruta eximida tambien deja pasar si llega con una sesion web valida", async () => {
    const valido = firmarSesion(secreto, Date.now(), DURACION_MS);

    expect(dejaPasar(await proxy(peticion("/api/incidencias/pendientes", valido)))).toBe(true);
  });
});

describe("config del proxy", () => {
  it("exporta config con matcher que excluye /icon.svg y mantiene protegidas el resto de rutas", () => {
    expect(config).toHaveProperty("matcher");
    const patronRaw = config.matcher[0] ?? "";
    expect(patronRaw.length).toBeGreaterThan(1);
    const cuerpo = patronRaw.slice(1);
    const regex = new RegExp(`^${cuerpo}$`);

    expect(regex.test("icon.svg")).toBe(false);
    expect(regex.test("favicon.ico")).toBe(false);
    expect(regex.test("ofertas")).toBe(true);
    expect(regex.test("empresas")).toBe(true);
    expect(regex.test("ejecuciones")).toBe(true);
    expect(regex.test("api/ofertas")).toBe(true);
  });
});

describe("proxy detras de reverse proxy", () => {
  it("redirige a /login usando x-forwarded-host y x-forwarded-proto", async () => {
    const respuesta = await proxy(
      peticion(
        "/ofertas",
        undefined,
        {
          "x-forwarded-host": "job-radar.home.internal",
          "x-forwarded-proto": "https",
        },
        "http://localhost:3000",
      ),
    );

    expect(respuesta.status).toBe(307);
    expect(respuesta.headers.get("location")).toBe("https://job-radar.home.internal/login");
  });

  it("redirige a /login usando host y x-forwarded-proto si falta x-forwarded-host", async () => {
    const respuesta = await proxy(
      peticion(
        "/ofertas",
        undefined,
        {
          host: "job-radar.home.internal",
          "x-forwarded-proto": "https",
        },
        "http://localhost:3000",
      ),
    );

    expect(respuesta.status).toBe(307);
    expect(respuesta.headers.get("location")).toBe("https://job-radar.home.internal/login");
  });

  it("mantiene el origen de request.url sin cabeceras de proxy", async () => {
    const respuesta = await proxy(peticion("/ofertas", undefined, {}, "http://localhost:3000"));

    expect(respuesta.status).toBe(307);
    expect(respuesta.headers.get("location")).toBe("http://localhost:3000/login");
  });

  it("cae al origen de request.url si x-forwarded-host es invalido", async () => {
    const respuesta = await proxy(
      peticion(
        "/ofertas",
        undefined,
        {
          "x-forwarded-host": "evil.com/ruta",
          "x-forwarded-proto": "https",
        },
        "http://localhost:3000",
      ),
    );

    expect(respuesta.status).toBe(307);
    expect(respuesta.headers.get("location")).toBe("http://localhost:3000/login");
  });
});
