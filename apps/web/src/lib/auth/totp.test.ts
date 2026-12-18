import { describe, it, expect } from "vitest";
import { base32Decode, codigoTotp, verificarTotp } from "./totp";

const ALFABETO_BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32Codificar(datos: Buffer): string {
  let bits = 0;
  let acumulado = 0;
  let salida = "";
  for (const byte of datos) {
    acumulado = (acumulado << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      salida += ALFABETO_BASE32[(acumulado >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    salida += ALFABETO_BASE32[(acumulado << (5 - bits)) & 31];
  }
  return salida;
}

// Secreto publico de ejemplo del RFC 6238 ("12345678901234567890"), codificado al ejecutar el test
// para no dejar un literal en el repositorio. No es un secreto real.
const SECRETO_RFC = base32Codificar(Buffer.from("12345678901234567890", "ascii"));
const PASO_MS = 30_000;

describe("base32Decode", () => {
  it("decodifica el secreto del RFC 6238 a su valor ASCII", () => {
    expect(base32Decode(SECRETO_RFC).toString("ascii")).toBe("12345678901234567890");
  });
});

describe("codigoTotp", () => {
  // Vectores del RFC 6238 (HMAC-SHA1), truncados a seis digitos.
  it.each([
    [59_000, "287082"],
    [1_111_111_109_000, "081804"],
    [1_111_111_111_000, "050471"],
    [1_234_567_890_000, "005924"],
    [2_000_000_000_000, "279037"],
  ])("genera el codigo del RFC 6238 para el instante %i ms", (ahoraMs, esperado) => {
    expect(codigoTotp(SECRETO_RFC, ahoraMs)).toBe(esperado);
  });

  it("devuelve seis digitos", () => {
    expect(codigoTotp(SECRETO_RFC, 59_000)).toMatch(/^\d{6}$/);
  });

  it("no cambia dentro del mismo paso de 30 segundos", () => {
    expect(codigoTotp(SECRETO_RFC, 60_000)).toBe(codigoTotp(SECRETO_RFC, 89_999));
  });

  it("el desfase de pasos equivale al codigo de otro instante", () => {
    expect(codigoTotp(SECRETO_RFC, 59_000, -1)).toBe(codigoTotp(SECRETO_RFC, 59_000 - PASO_MS));
    expect(codigoTotp(SECRETO_RFC, 59_000, 1)).toBe(codigoTotp(SECRETO_RFC, 59_000 + PASO_MS));
  });
});

describe("verificarTotp", () => {
  const AHORA = 59_000; // paso 1 del RFC
  const CODIGO_ACTUAL = "287082";

  it("acepta el codigo del paso actual y devuelve el paso", () => {
    expect(verificarTotp(SECRETO_RFC, CODIGO_ACTUAL, AHORA, null)).toEqual({ ok: true, paso: 1 });
  });

  it("rechaza un codigo erroneo", () => {
    expect(verificarTotp(SECRETO_RFC, "123456", AHORA, null)).toEqual({ ok: false });
  });

  it("acepta el codigo de la ventana anterior y el de la siguiente", () => {
    const anterior = codigoTotp(SECRETO_RFC, AHORA, -1);
    const siguiente = codigoTotp(SECRETO_RFC, AHORA, 1);

    expect(verificarTotp(SECRETO_RFC, anterior, AHORA, null)).toEqual({ ok: true, paso: 0 });
    expect(verificarTotp(SECRETO_RFC, siguiente, AHORA, null)).toEqual({ ok: true, paso: 2 });
  });

  it("rechaza un codigo caducado, de dos ventanas atras", () => {
    const ahora = 300_000;
    const caducado = codigoTotp(SECRETO_RFC, ahora, -2);

    expect(verificarTotp(SECRETO_RFC, caducado, ahora, null)).toEqual({ ok: false });
  });

  it("rechaza reutilizar el paso ya usado", () => {
    expect(verificarTotp(SECRETO_RFC, CODIGO_ACTUAL, AHORA, null)).toEqual({ ok: true, paso: 1 });
    expect(verificarTotp(SECRETO_RFC, CODIGO_ACTUAL, AHORA, 1)).toEqual({ ok: false });
  });

  it("rechaza un paso anterior al ultimo paso usado", () => {
    expect(verificarTotp(SECRETO_RFC, CODIGO_ACTUAL, AHORA, 2)).toEqual({ ok: false });
  });

  it("acepta el paso si el ultimo usado es anterior", () => {
    expect(verificarTotp(SECRETO_RFC, CODIGO_ACTUAL, AHORA, 0)).toEqual({ ok: true, paso: 1 });
  });

  it.each(["", "12345", "1234567", "28708a", "287 82", "-87082"])(
    "rechaza la entrada malformada %j",
    (codigo) => {
      expect(verificarTotp(SECRETO_RFC, codigo, AHORA, null)).toEqual({ ok: false });
    },
  );
});
