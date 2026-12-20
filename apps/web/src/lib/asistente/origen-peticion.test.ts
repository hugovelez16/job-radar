import { describe, expect, it } from "vitest";
import { origenPermitido } from "./origen-peticion";

function peticion(cabeceras: Record<string, string>): { headers: { get(nombre: string): string | null } } {
  const valores = new Headers(cabeceras);
  return { headers: { get: (nombre: string) => valores.get(nombre) } };
}

describe("origenPermitido", () => {
  it("acepta un Origin cuyo host coincide con x-forwarded-host", () => {
    expect(
      origenPermitido(
        peticion({
          origin: "https://job-radar.home.internal",
          "x-forwarded-host": "job-radar.home.internal",
        }),
      ),
    ).toBe(true);
  });

  it("acepta un Origin con puerto cuando el host incluye el mismo puerto", () => {
    expect(
      origenPermitido(peticion({ origin: "http://localhost:3000", host: "localhost:3000" })),
    ).toBe(true);
  });

  it("usa la cabecera Host si falta x-forwarded-host", () => {
    expect(
      origenPermitido(peticion({ origin: "http://localhost:3000", host: "localhost:3000" })),
    ).toBe(true);
  });

  it("compara solo el host: el esquema del Origin no cuenta", () => {
    expect(
      origenPermitido(
        peticion({
          origin: "http://job-radar.home.internal",
          "x-forwarded-host": "job-radar.home.internal",
        }),
      ),
    ).toBe(true);
  });

  it("usa solo el primer valor de x-forwarded-host", () => {
    const cabeceras = { "x-forwarded-host": "a.internal, b.internal" };

    expect(origenPermitido(peticion({ ...cabeceras, origin: "https://a.internal" }))).toBe(true);
    expect(origenPermitido(peticion({ ...cabeceras, origin: "https://b.internal" }))).toBe(false);
  });

  it("prefiere x-forwarded-host frente a Host", () => {
    expect(
      origenPermitido(
        peticion({
          origin: "https://job-radar.home.internal",
          host: "web-interna:3000",
          "x-forwarded-host": "job-radar.home.internal",
        }),
      ),
    ).toBe(true);
  });

  it("rechaza un host distinto al de la cabecera", () => {
    expect(
      origenPermitido(
        peticion({
          origin: "https://evil.invalid",
          "x-forwarded-host": "job-radar.home.internal",
        }),
      ),
    ).toBe(false);
  });

  it("rechaza una peticion sin cabecera Origin", () => {
    expect(origenPermitido(peticion({ "x-forwarded-host": "job-radar.home.internal" }))).toBe(false);
  });

  it.each(["no es una url", "null", ""])("rechaza un Origin invalido ('%s') sin lanzar excepcion", (origen) => {
    expect(
      origenPermitido(
        peticion({ origin: origen, "x-forwarded-host": "job-radar.home.internal" }),
      ),
    ).toBe(false);
  });

  it("rechaza si no hay ni x-forwarded-host ni Host con el que comparar", () => {
    expect(origenPermitido(peticion({ origin: "https://job-radar.home.internal" }))).toBe(false);
  });
});
