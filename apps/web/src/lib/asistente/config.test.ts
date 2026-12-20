import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { asistenteActivo, urlInternaWorker } from "./config";

function secretoDeLongitud(longitud: number): string {
  return randomBytes(64).toString("hex").slice(0, longitud);
}

describe("asistenteActivo", () => {
  it("es true solo con ASISTENTE_ACTIVO=1 y un secreto de al menos 32 caracteres", () => {
    expect(
      asistenteActivo({
        ASISTENTE_ACTIVO: "1",
        ASISTENTE_SECRETO_INTERNO: secretoDeLongitud(64),
      }),
    ).toBe(true);
  });

  it("acepta un secreto de exactamente 32 caracteres", () => {
    expect(
      asistenteActivo({
        ASISTENTE_ACTIVO: "1",
        ASISTENTE_SECRETO_INTERNO: secretoDeLongitud(32),
      }),
    ).toBe(true);
  });

  it("es false con un secreto de 31 caracteres aunque el interruptor sea 1", () => {
    expect(
      asistenteActivo({
        ASISTENTE_ACTIVO: "1",
        ASISTENTE_SECRETO_INTERNO: secretoDeLongitud(31),
      }),
    ).toBe(false);
  });

  it("es false sin secreto", () => {
    expect(asistenteActivo({ ASISTENTE_ACTIVO: "1" })).toBe(false);
  });

  it.each(["0", "true", "yes", ""])("es false con ASISTENTE_ACTIVO='%s'", (valor) => {
    expect(
      asistenteActivo({
        ASISTENTE_ACTIVO: valor,
        ASISTENTE_SECRETO_INTERNO: secretoDeLongitud(64),
      }),
    ).toBe(false);
  });

  it("es false sin ASISTENTE_ACTIVO aunque el secreto sea valido", () => {
    expect(
      asistenteActivo({
        ASISTENTE_SECRETO_INTERNO: secretoDeLongitud(64),
      }),
    ).toBe(false);
  });
});

describe("urlInternaWorker", () => {
  it("usa ASISTENTE_URL_INTERNA cuando existe", () => {
    expect(
      urlInternaWorker({
        ASISTENTE_URL_INTERNA: "http://worker-prueba.invalid:9100",
        ASISTENTE_PUERTO: "9000",
      }),
    ).toBe("http://worker-prueba.invalid:9100");
  });

  it("compone http://worker con ASISTENTE_PUERTO si no hay URL interna", () => {
    expect(urlInternaWorker({ ASISTENTE_PUERTO: "9000" })).toBe("http://worker:9000");
  });

  it("usa el puerto 8081 por defecto", () => {
    expect(urlInternaWorker({})).toBe("http://worker:8081");
  });
});
