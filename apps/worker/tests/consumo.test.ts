import { describe, expect, it } from "vitest";
import { leerConsumoCli } from "../src/scoring/consumo.js";

// Sobre con el uso completo: entrada 1200 + creacion de cache 300 + lectura de cache 500; salida 250.
const USO_COMPLETO = {
  input_tokens: 1200,
  cache_creation_input_tokens: 300,
  cache_read_input_tokens: 500,
  output_tokens: 250,
};

describe("leerConsumoCli", () => {
  it("suma las tres entradas en tokensEntrada y la salida en tokensSalida", () => {
    const sobre = { result: "respuesta", usage: USO_COMPLETO, total_cost_usd: 0.0123 };

    expect(leerConsumoCli(sobre)).toEqual({
      tokensEntrada: 2000,
      tokensSalida: 250,
      costeUsd: "0.0123",
    });
  });

  it("cuenta como 0 los campos de uso ausentes", () => {
    expect(leerConsumoCli({ usage: { input_tokens: 10 } })).toEqual({
      tokensEntrada: 10,
      tokensSalida: 0,
      costeUsd: null,
    });
  });

  it("acepta un uso con todos los campos a 0", () => {
    expect(
      leerConsumoCli({
        usage: {
          input_tokens: 0,
          cache_creation_input_tokens: 0,
          cache_read_input_tokens: 0,
          output_tokens: 0,
        },
      }),
    ).toEqual({ tokensEntrada: 0, tokensSalida: 0, costeUsd: null });
  });

  it("costeUsd es null si total_cost_usd no es un numero", () => {
    expect(leerConsumoCli({ usage: USO_COMPLETO })?.costeUsd).toBeNull();
    expect(leerConsumoCli({ usage: USO_COMPLETO, total_cost_usd: "0.01" })?.costeUsd).toBeNull();
    expect(leerConsumoCli({ usage: USO_COMPLETO, total_cost_usd: null })?.costeUsd).toBeNull();
  });

  it("convierte total_cost_usd numerico a cadena", () => {
    expect(leerConsumoCli({ usage: USO_COMPLETO, total_cost_usd: 1 })?.costeUsd).toBe("1");
  });

  it("devuelve solo tokensEntrada, tokensSalida y costeUsd, sin texto ni otros campos del sobre", () => {
    const sobre = {
      result: "texto de la oferta o de la respuesta",
      structured_output: { datos_extraidos: {} },
      session_id: "no debe salir",
      usage: USO_COMPLETO,
      total_cost_usd: 0.5,
    };

    const consumo = leerConsumoCli(sobre) as Record<string, unknown>;

    expect(Object.keys(consumo).sort()).toEqual(["costeUsd", "tokensEntrada", "tokensSalida"]);
  });

  it.each([
    ["null", null],
    ["un texto", "respuesta"],
    ["un numero", 42],
    ["un array", []],
  ])("devuelve null si el sobre es %s", (_nombre, sobre) => {
    expect(leerConsumoCli(sobre)).toBeNull();
  });

  it("devuelve null si el sobre no trae usage", () => {
    expect(leerConsumoCli({ result: "ok", total_cost_usd: 0.01 })).toBeNull();
  });

  it.each([
    ["null", null],
    ["un texto", "1200"],
    ["un array", [1200]],
  ])("devuelve null si usage es %s", (_nombre, usage) => {
    expect(leerConsumoCli({ usage })).toBeNull();
  });

  it.each([
    ["input_tokens", { input_tokens: -1 }],
    ["input_tokens fraccionario", { input_tokens: 1.5 }],
    ["input_tokens como texto", { input_tokens: "1200" }],
    ["input_tokens NaN", { input_tokens: Number.NaN }],
    ["input_tokens infinito", { input_tokens: Number.POSITIVE_INFINITY }],
    ["input_tokens nulo", { input_tokens: null }],
    ["cache_creation_input_tokens negativo", { cache_creation_input_tokens: -300 }],
    ["cache_read_input_tokens fraccionario", { cache_read_input_tokens: 0.5 }],
    ["output_tokens como texto", { output_tokens: "250" }],
    ["output_tokens infinito", { output_tokens: Number.POSITIVE_INFINITY }],
  ])("cualquier campo presente invalido (%s) devuelve null", (_nombre, parcial) => {
    expect(leerConsumoCli({ usage: { ...USO_COMPLETO, ...parcial } })).toBeNull();
  });

  describe("tope por campo de 100000000 tokens", () => {
    const TOPE_CAMPO = 100_000_000;

    it("recorta cada campo de entrada y salida mayor que el tope, sin rechazar el sobre", () => {
      const consumo = leerConsumoCli({
        usage: {
          input_tokens: 200_000_000,
          cache_creation_input_tokens: 150_000_000,
          cache_read_input_tokens: 5,
          output_tokens: 300_000_000,
        },
      });

      expect(consumo).toEqual({
        tokensEntrada: TOPE_CAMPO + TOPE_CAMPO + 5,
        tokensSalida: TOPE_CAMPO,
        costeUsd: null,
      });
    });

    it("la entrada es la suma de los campos ya recortados", () => {
      const consumo = leerConsumoCli({
        usage: { input_tokens: Number.MAX_SAFE_INTEGER, cache_read_input_tokens: 1 },
      });

      expect(consumo?.tokensEntrada).toBe(TOPE_CAMPO + 1);
    });

    it("no recorta un campo exactamente igual al tope", () => {
      const consumo = leerConsumoCli({ usage: { input_tokens: TOPE_CAMPO, output_tokens: 10 } });

      expect(consumo).toEqual({ tokensEntrada: TOPE_CAMPO, tokensSalida: 10, costeUsd: null });
    });
  });

  describe("costeUsd", () => {
    it.each([
      ["cero", 0, "0"],
      ["un valor decimal", 0.0123, "0.0123"],
      ["justo por debajo de 1e6", 999_999, "999999"],
    ])("guarda %s como texto decimal", (_nombre, coste, esperado) => {
      expect(leerConsumoCli({ usage: USO_COMPLETO, total_cost_usd: coste })?.costeUsd).toBe(esperado);
    });

    it.each([
      ["negativo", -0.01],
      ["igual a 1e6", 1_000_000],
      ["mayor que 1e6", 2_500_000],
      ["infinito", Number.POSITIVE_INFINITY],
      ["NaN", Number.NaN],
    ])("costeUsd es null si total_cost_usd es %s", (_nombre, coste) => {
      expect(leerConsumoCli({ usage: USO_COMPLETO, total_cost_usd: coste })?.costeUsd).toBeNull();
    });
  });
});
