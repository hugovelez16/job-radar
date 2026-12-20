import { describe, expect, it } from "vitest";
import { obtenerVersion } from "./version";

describe("obtenerVersion", () => {
  it("acorta BUILD_SHA a 7 caracteres y devuelve la fecha ISO de BUILD_FECHA", () => {
    const version = obtenerVersion({
      BUILD_SHA: "abcdef1234567890abcdef1234567890abcdef12",
      BUILD_FECHA: "2026-12-20T10:00:00Z",
    });

    expect(version).toEqual({ sha: "abcdef1", fecha: "2026-12-20T10:00:00Z" });
  });

  it("devuelve desarrollo y fecha null cuando BUILD_SHA no existe", () => {
    expect(obtenerVersion({})).toEqual({ sha: "desarrollo", fecha: null });
  });

  it("devuelve desarrollo y fecha null cuando BUILD_SHA esta vacio, aunque haya fecha", () => {
    expect(
      obtenerVersion({ BUILD_SHA: "", BUILD_FECHA: "2026-12-20T10:00:00Z" }),
    ).toEqual({ sha: "desarrollo", fecha: null });
  });

  it("devuelve fecha null cuando hay sha pero falta BUILD_FECHA", () => {
    expect(obtenerVersion({ BUILD_SHA: "abcdef1234567" })).toEqual({
      sha: "abcdef1",
      fecha: null,
    });
  });

  it("devuelve fecha null cuando BUILD_FECHA esta vacio", () => {
    expect(obtenerVersion({ BUILD_SHA: "abcdef1234567", BUILD_FECHA: "" })).toEqual({
      sha: "abcdef1",
      fecha: null,
    });
  });

  it("devuelve fecha null cuando BUILD_FECHA no es una fecha valida", () => {
    expect(
      obtenerVersion({ BUILD_SHA: "abcdef1234567", BUILD_FECHA: "no-es-una-fecha" }),
    ).toEqual({ sha: "abcdef1", fecha: null });
  });

  it("no alarga un sha mas corto que 7 caracteres", () => {
    expect(obtenerVersion({ BUILD_SHA: "abc", BUILD_FECHA: "2026-12-20T10:00:00Z" })).toEqual({
      sha: "abc",
      fecha: "2026-12-20T10:00:00Z",
    });
  });
});
