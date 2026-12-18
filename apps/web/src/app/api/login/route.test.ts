import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { reiniciarAccesoParaTests } from "../../../lib/auth/acceso";
import { codigoTotp } from "../../../lib/auth/totp";
import { POST } from "./route";

const ALFABETO = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const entornoAnterior = {
  totp: process.env.TOTP_SECRET,
  cookie: process.env.COOKIE_SECRET,
};
let totpSecret: string;

function base32Aleatorio(): string {
  return Array.from(randomBytes(32), (byte) => ALFABETO[byte % 32]).join("");
}

beforeEach(() => {
  totpSecret = base32Aleatorio();
  process.env.TOTP_SECRET = totpSecret;
  process.env.COOKIE_SECRET = randomBytes(32).toString("hex");
  reiniciarAccesoParaTests();
});

afterAll(() => {
  for (const [nombre, valor] of [
    ["TOTP_SECRET", entornoAnterior.totp],
    ["COOKIE_SECRET", entornoAnterior.cookie],
  ] as const) {
    if (valor === undefined) {
      delete process.env[nombre];
    } else {
      process.env[nombre] = valor;
    }
  }
  reiniciarAccesoParaTests();
});

function peticionForm(
  codigo: string,
  cabecerasExtra: Record<string, string> = {},
  url = "http://localhost/api/login",
): NextRequest {
  return new NextRequest(url, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "x-forwarded-for": "9.9.9.9",
      ...cabecerasExtra,
    },
    body: new URLSearchParams({ codigo }).toString(),
  });
}

function peticionJson(codigo: string): NextRequest {
  return new NextRequest("http://localhost/api/login", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "9.9.9.9" },
    body: JSON.stringify({ codigo }),
  });
}

describe("POST /api/login", () => {
  it("con codigo erroneo en formulario redirige con 303 a /login?error=1", async () => {
    const respuesta = await POST(peticionForm("000000"));

    expect(respuesta.status).toBe(303);
    const destino = new URL(respuesta.headers.get("location") ?? "");
    expect(destino.pathname + destino.search).toBe("/login?error=1");
    expect(respuesta.headers.get("set-cookie")).toBeNull();
  });

  it("con codigo erroneo en JSON responde 401 uniforme", async () => {
    const respuesta = await POST(peticionJson("000000"));

    expect(respuesta.status).toBe(401);
    expect(await respuesta.json()).toEqual({ error: "Codigo no valido" });
    expect(respuesta.headers.get("set-cookie")).toBeNull();
  });

  it("con codigo correcto fija la cookie de sesion y redirige a /ofertas", async () => {
    const respuesta = await POST(peticionForm(codigoTotp(totpSecret, Date.now())));

    expect(respuesta.status).toBe(303);
    expect(new URL(respuesta.headers.get("location") ?? "").pathname).toBe("/ofertas");
    const cookie = respuesta.headers.get("set-cookie") ?? "";
    expect(cookie).toMatch(/^sesion=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Secure/i);
    expect(cookie).toMatch(/SameSite=lax/i);
    expect(cookie).toMatch(/Max-Age=\d+/i);
  });

  it("detras del proxy redirige al origen de x-forwarded-host y x-forwarded-proto con TOTP valido", async () => {
    const respuesta = await POST(
      peticionForm(
        codigoTotp(totpSecret, Date.now()),
        {
          "x-forwarded-host": "job-radar.home.internal",
          "x-forwarded-proto": "https",
        },
        "http://localhost:3000/api/login",
      ),
    );

    expect(respuesta.status).toBe(303);
    expect(respuesta.headers.get("location")).toBe("https://job-radar.home.internal/ofertas");
    const cookie = respuesta.headers.get("set-cookie") ?? "";
    expect(cookie).toMatch(/^sesion=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Secure/i);
    expect(cookie).toMatch(/SameSite=lax/i);
    expect(cookie).toMatch(/Max-Age=\d+/i);
    expect(cookie).not.toMatch(/Domain=/i);
  });

  it("detras del proxy redirige al origen publico cuando el TOTP es invalido", async () => {
    const respuesta = await POST(
      peticionForm(
        "000000",
        {
          "x-forwarded-host": "job-radar.home.internal",
          "x-forwarded-proto": "https",
        },
        "http://localhost:3000/api/login",
      ),
    );

    expect(respuesta.status).toBe(303);
    expect(respuesta.headers.get("location")).toBe("https://job-radar.home.internal/login?error=1");
    expect(respuesta.headers.get("set-cookie")).toBeNull();
  });

  it("usa la cabecera host si falta x-forwarded-host", async () => {
    const respuesta = await POST(
      peticionForm(
        codigoTotp(totpSecret, Date.now()),
        {
          host: "job-radar.home.internal",
          "x-forwarded-proto": "https",
        },
        "http://localhost:3000/api/login",
      ),
    );

    expect(respuesta.status).toBe(303);
    expect(respuesta.headers.get("location")).toBe("https://job-radar.home.internal/ofertas");
  });

  it("cae al origen de request.url si x-forwarded-host tiene formato invalido", async () => {
    const respuesta = await POST(
      peticionForm(
        codigoTotp(totpSecret, Date.now()),
        {
          "x-forwarded-host": "evil.com/ruta",
          "x-forwarded-proto": "https",
        },
        "http://localhost:3000/api/login",
      ),
    );

    expect(respuesta.status).toBe(303);
    expect(respuesta.headers.get("location")).toBe("http://localhost:3000/ofertas");
  });
});
