import { describe, expect, it } from "vitest";
import { ErrorValidacionCorreo } from "../src/mail/errores.js";
import {
  normalizarDestinatario,
  validarAsunto,
  validarCuerpo,
  validarSolicitudEnvio,
} from "../src/mail/validacion.js";

describe("validacion de correo", () => {
  it("normaliza el destinatario quitando espacios y pasando a minusculas", () => {
    expect(normalizarDestinatario("  RRHH.Equipo@Example.INVALID  ")).toBe(
      "rrhh.equipo@example.invalid",
    );
    expect(normalizarDestinatario("User.Name+tag_1-2%ok@Example.INVALID")).toBe(
      "user.name+tag_1-2%ok@example.invalid",
    );
  });

  it.each([
    "",
    "sin-arroba",
    "a@b",
    "a@b.c",
    "dos direcciones@example.invalid, otro@example.invalid",
    "a@example.invalid; b@example.invalid",
    "Nombre <a@example.invalid>",
    "a@example.invalid\r\nBcc: atacante@example.invalid",
    "a@example.invalid\n",
    "a\0@example.invalid",
    "a:b@x.com",
    'a"b@x.com',
    "a(b)@x.com",
    "a\\b@x.com",
    ".inicio@x.com",
    "fin.@x.com",
    "dos..puntos@x.com",
  ])("rechaza destinatario no valido (%s)", (correo) => {
    expect(() => normalizarDestinatario(correo)).toThrow(ErrorValidacionCorreo);
  });

  it("rechaza inyeccion de cabeceras (CR/LF/NUL) en el asunto", () => {
    expect(() => validarAsunto("Asunto\r\nBcc: alguien@example.invalid")).toThrow(
      ErrorValidacionCorreo,
    );
    expect(() => validarAsunto("Asunto\nCc: alguien@example.invalid")).toThrow(
      ErrorValidacionCorreo,
    );
    expect(() => validarAsunto("Asunto\0")).toThrow(ErrorValidacionCorreo);
  });

  it("rechaza asunto vacio o demasiado largo", () => {
    expect(() => validarAsunto("   ")).toThrow(ErrorValidacionCorreo);
    expect(() => validarAsunto("a".repeat(201))).toThrow(ErrorValidacionCorreo);
    expect(validarAsunto("  Candidatura DevOps  ")).toBe("Candidatura DevOps");
  });

  it("rechaza cuerpo vacio, con NUL o demasiado largo", () => {
    expect(() => validarCuerpo("   ")).toThrow(ErrorValidacionCorreo);
    expect(() => validarCuerpo("Texto\0oculto")).toThrow(ErrorValidacionCorreo);
    expect(() => validarCuerpo("a".repeat(20_001))).toThrow(ErrorValidacionCorreo);
    expect(validarCuerpo("Hola,\nAdjunto mi CV.")).toBe("Hola,\nAdjunto mi CV.");
  });

  it("valida una solicitud completa", () => {
    const validada = validarSolicitudEnvio({
      destino: { tipo: "oferta", ofertaId: 42 },
      destinatario: "  Talento@Example.INVALID ",
      origenDestinatario: "oferta",
      asunto: "Candidatura puesto DevOps",
      cuerpo: "Buenos dias,\nAdjunto mi CV.",
      aprobadoEn: new Date("2026-04-10T10:00:00.000Z"),
    });

    expect(validada).toEqual({
      destino: { tipo: "oferta", ofertaId: 42 },
      destinatario: "talento@example.invalid",
      origenDestinatario: "oferta",
      asunto: "Candidatura puesto DevOps",
      cuerpo: "Buenos dias,\nAdjunto mi CV.",
      aprobadoEn: new Date("2026-04-10T10:00:00.000Z"),
    });
  });

  it("rechaza destino con id no valido o fecha invalida", () => {
    expect(() =>
      validarSolicitudEnvio({
        destino: { tipo: "oferta", ofertaId: 0 },
        destinatario: "a@example.invalid",
        origenDestinatario: "oferta",
        asunto: "Asunto",
        cuerpo: "Cuerpo",
        aprobadoEn: new Date(),
      }),
    ).toThrow(ErrorValidacionCorreo);

    expect(() =>
      validarSolicitudEnvio({
        destino: { tipo: "empresa", empresaId: 1 },
        destinatario: "a@example.invalid",
        origenDestinatario: "manual",
        asunto: "Asunto",
        cuerpo: "Cuerpo",
        aprobadoEn: new Date("invalida"),
      }),
    ).toThrow(ErrorValidacionCorreo);
  });
});
