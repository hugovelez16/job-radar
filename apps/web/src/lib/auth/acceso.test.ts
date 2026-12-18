import { randomBytes } from "node:crypto";
import { describe, it, expect } from "vitest";
import { crearAcceso } from "./acceso";
import { codigoTotp } from "./totp";

const ALFABETO_BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
// Secreto aleatorio por ejecucion de tests (base32 de 20 bytes aleatorios).
const SECRETO_TOTP = Array.from(randomBytes(20), (byte) => ALFABETO_BASE32[byte % 32]).join("");
const PASO_MS = 30_000;
const MAX_FALLOS = 5;
const CODIGO_ERRONEO = "000000";
const ORIGENES_ROTADOS = 25;

// Instante controlable: cada test avanza el reloj de forma explicita.
function crearEntorno(inicioMs = 59_000) {
  let ahora = inicioMs;
  const config = {
    totpSecret: SECRETO_TOTP,
    cookieSecret: crypto.randomUUID(),
    ahora: () => ahora,
  };
  return {
    acceso: crearAcceso(config),
    config,
    avanzar: (ms: number) => {
      ahora += ms;
    },
    codigo: (desfase = 0) => codigoTotp(SECRETO_TOTP, ahora, desfase),
  };
}

// Altera un caracter de la cookie sin depender de su formato interno.
function alterarPrimerCaracter(valor: string): string {
  return (valor[0] === "a" ? "b" : "a") + valor.slice(1);
}

describe("iniciarSesion", () => {
  it("con el codigo correcto devuelve una cookie valida y su duracion", () => {
    const entorno = crearEntorno();

    const resultado = entorno.acceso.iniciarSesion(entorno.codigo(), "origen-a");

    expect(resultado).toMatchObject({
      ok: true,
      cookie: expect.any(String),
      maxAgeSeg: expect.any(Number),
    });
    if (!resultado.ok) {
      throw new Error("[ERROR] el codigo correcto debia aceptarse");
    }
    expect(resultado.cookie.length).toBeGreaterThan(0);
    expect(resultado.maxAgeSeg).toBeGreaterThan(0);
    expect(entorno.acceso.estaAutenticado(resultado.cookie)).toBe(true);
  });

  it("con un codigo erroneo devuelve el fallo sin cookie", () => {
    const entorno = crearEntorno();

    expect(entorno.acceso.iniciarSesion(CODIGO_ERRONEO, "origen-a")).toEqual({ ok: false });
  });

  it("rechaza un codigo ya canjeado, aunque llegue desde otro origen", () => {
    const entorno = crearEntorno();
    const codigo = entorno.codigo();

    expect(entorno.acceso.iniciarSesion(codigo, "origen-a").ok).toBe(true);
    expect(entorno.acceso.iniciarSesion(codigo, "origen-b")).toEqual({ ok: false });
  });

  it("acepta el codigo de una ventana nueva tras canjear el anterior", () => {
    const entorno = crearEntorno();

    expect(entorno.acceso.iniciarSesion(entorno.codigo(), "origen-a").ok).toBe(true);
    entorno.avanzar(PASO_MS);

    expect(entorno.acceso.iniciarSesion(entorno.codigo(), "origen-a").ok).toBe(true);
  });

  it("tras cinco fallos desde el mismo origen rechaza tambien el codigo correcto", () => {
    const entorno = crearEntorno();

    for (let i = 0; i < MAX_FALLOS; i++) {
      entorno.acceso.iniciarSesion(CODIGO_ERRONEO, "origen-a");
    }

    expect(entorno.acceso.iniciarSesion(entorno.codigo(), "origen-a")).toEqual({ ok: false });
  });

  it("con cuatro fallos el codigo correcto aun se acepta", () => {
    const entorno = crearEntorno();

    for (let i = 0; i < MAX_FALLOS - 1; i++) {
      entorno.acceso.iniciarSesion(CODIGO_ERRONEO, "origen-a");
    }

    expect(entorno.acceso.iniciarSesion(entorno.codigo(), "origen-a").ok).toBe(true);
  });

  it("un acierto reinicia el contador de fallos del origen", () => {
    const entorno = crearEntorno();

    for (let i = 0; i < MAX_FALLOS - 1; i++) {
      entorno.acceso.iniciarSesion(CODIGO_ERRONEO, "origen-a");
    }
    expect(entorno.acceso.iniciarSesion(entorno.codigo(), "origen-a").ok).toBe(true);

    entorno.avanzar(PASO_MS);
    for (let i = 0; i < MAX_FALLOS - 1; i++) {
      entorno.acceso.iniciarSesion(CODIGO_ERRONEO, "origen-a");
    }

    expect(entorno.acceso.iniciarSesion(entorno.codigo(), "origen-a").ok).toBe(true);
  });

  it("el limite de un origen no afecta a otro origen", () => {
    const entorno = crearEntorno();

    for (let i = 0; i < MAX_FALLOS; i++) {
      entorno.acceso.iniciarSesion(CODIGO_ERRONEO, "origen-a");
    }

    expect(entorno.acceso.iniciarSesion(entorno.codigo(), "origen-b").ok).toBe(true);
  });

  it("los fallos por codigo erroneo, reutilizado o limite excedido son identicos", () => {
    const entorno = crearEntorno();

    const erroneo = entorno.acceso.iniciarSesion(CODIGO_ERRONEO, "origen-a");

    const codigoCanjeado = entorno.codigo();
    entorno.acceso.iniciarSesion(codigoCanjeado, "origen-b");
    const reutilizado = entorno.acceso.iniciarSesion(codigoCanjeado, "origen-c");

    entorno.avanzar(PASO_MS);
    for (let i = 0; i < MAX_FALLOS; i++) {
      entorno.acceso.iniciarSesion(CODIGO_ERRONEO, "origen-d");
    }
    const limite = entorno.acceso.iniciarSesion(entorno.codigo(), "origen-d");

    expect(erroneo).toStrictEqual({ ok: false });
    expect(reutilizado).toEqual(erroneo);
    expect(limite).toEqual(erroneo);
  });

  it("tras superar el limite global de fallos rechaza el codigo correcto de un origen nuevo", () => {
    const entorno = crearEntorno();

    for (let i = 0; i < ORIGENES_ROTADOS; i++) {
      entorno.acceso.iniciarSesion(CODIGO_ERRONEO, `origen-${i}`);
    }

    expect(entorno.acceso.iniciarSesion(entorno.codigo(), "origen-nuevo")).toEqual({ ok: false });
  });

  it("el limite global se libera al pasar la ventana", () => {
    const entorno = crearEntorno();

    for (let i = 0; i < ORIGENES_ROTADOS; i++) {
      entorno.acceso.iniciarSesion(CODIGO_ERRONEO, `origen-${i}`);
    }
    entorno.avanzar(15 * 60 * 1_000 + PASO_MS);

    expect(entorno.acceso.iniciarSesion(entorno.codigo(), "origen-nuevo").ok).toBe(true);
  });

  it("ni el secreto TOTP ni el de cookie aparecen en los resultados", () => {
    const entorno = crearEntorno();

    const exito = entorno.acceso.iniciarSesion(entorno.codigo(), "origen-a");
    const fallo = entorno.acceso.iniciarSesion(CODIGO_ERRONEO, "origen-b");
    const serializado = JSON.stringify([exito, fallo]);

    expect(serializado).not.toContain(SECRETO_TOTP);
    expect(serializado).not.toContain(entorno.config.cookieSecret);
  });
});

describe("estaAutenticado", () => {
  it("rechaza una cookie ausente o vacia", () => {
    const entorno = crearEntorno();

    expect(entorno.acceso.estaAutenticado(undefined)).toBe(false);
    expect(entorno.acceso.estaAutenticado("")).toBe(false);
  });

  it("rechaza una cookie manipulada", () => {
    const entorno = crearEntorno();
    const resultado = entorno.acceso.iniciarSesion(entorno.codigo(), "origen-a");
    if (!resultado.ok) {
      throw new Error("[ERROR] el codigo correcto debia aceptarse");
    }

    expect(entorno.acceso.estaAutenticado(alterarPrimerCaracter(resultado.cookie))).toBe(false);
  });

  it("rechaza una cookie firmada con otro secreto de cookie", () => {
    const entorno = crearEntorno();
    const otro = crearEntorno();
    const resultado = otro.acceso.iniciarSesion(otro.codigo(), "origen-a");
    if (!resultado.ok) {
      throw new Error("[ERROR] el codigo correcto debia aceptarse");
    }

    expect(entorno.acceso.estaAutenticado(resultado.cookie)).toBe(false);
  });

  it("acepta la cookie mientras no caduca y la rechaza despues", () => {
    const entorno = crearEntorno();
    const resultado = entorno.acceso.iniciarSesion(entorno.codigo(), "origen-a");
    if (!resultado.ok) {
      throw new Error("[ERROR] el codigo correcto debia aceptarse");
    }
    const duracionMs = resultado.maxAgeSeg * 1_000;

    entorno.avanzar(duracionMs - 1_000);
    expect(entorno.acceso.estaAutenticado(resultado.cookie)).toBe(true);

    entorno.avanzar(2_000);
    expect(entorno.acceso.estaAutenticado(resultado.cookie)).toBe(false);
  });
});
