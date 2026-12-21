import { describe, expect, it } from "vitest";
import { extraerCorreoContacto } from "./contacto.js";

describe("extraerCorreoContacto", () => {
  it("devuelve el unico correo del texto", () => {
    expect(extraerCorreoContacto("Envia tu CV a rrhh@acme-ejemplo.test para postular.")).toBe(
      "rrhh@acme-ejemplo.test",
    );
  });

  it("normaliza a minusculas", () => {
    expect(extraerCorreoContacto("Escribe a Empleo@Acme-Ejemplo.TEST")).toBe(
      "empleo@acme-ejemplo.test",
    );
  });

  it("devuelve null si no hay correos", () => {
    expect(extraerCorreoContacto("Aplica desde nuestra web, sin correo.")).toBeNull();
    expect(extraerCorreoContacto("")).toBeNull();
  });

  it("devuelve null con dos correos distintos", () => {
    expect(extraerCorreoContacto("Escribe a a@acme-ejemplo.test o a b@acme-ejemplo.test")).toBeNull();
  });

  it("devuelve ese correo si el mismo aparece repetido, tambien con distinta capitalizacion", () => {
    expect(
      extraerCorreoContacto("Contacto: jobs@acme-ejemplo.test. Repite: JOBS@acme-ejemplo.test"),
    ).toBe("jobs@acme-ejemplo.test");
  });

  it.each([
    "noreply",
    "no-reply",
    "donotreply",
    "privacy",
    "privacidad",
    "dpo",
    "protecciondatos",
    "abuse",
    "postmaster",
  ])("descarta el local %s", (local) => {
    expect(extraerCorreoContacto(`Contacto automatico: ${local}@acme-ejemplo.test`)).toBeNull();
  });

  it("descarta noreply en mayusculas", () => {
    expect(extraerCorreoContacto("NoReply@Acme-Ejemplo.test")).toBeNull();
  });

  it("ignora los correos descartados y devuelve el unico valido restante", () => {
    expect(
      extraerCorreoContacto(
        "Postula a talento@acme-ejemplo.test. Datos personales: privacy@acme-ejemplo.test, dpo@acme-ejemplo.test",
      ),
    ).toBe("talento@acme-ejemplo.test");
  });

  it("no descarta locales que solo contienen una palabra vetada como subcadena", () => {
    expect(extraerCorreoContacto("dpo.rrhh@acme-ejemplo.test")).toBe("dpo.rrhh@acme-ejemplo.test");
  });

  it("descarta un correo invalido", () => {
    expect(extraerCorreoContacto("Escribe a persona@sin-punto")).toBeNull();
    expect(extraerCorreoContacto("persona@@acme-ejemplo.test")).toBeNull();
  });

  it("extrae el correo rodeado de puntuacion", () => {
    expect(extraerCorreoContacto("(rrhh@acme-ejemplo.test)")).toBe("rrhh@acme-ejemplo.test");
    expect(extraerCorreoContacto("<rrhh@acme-ejemplo.test>,")).toBe("rrhh@acme-ejemplo.test");
    expect(extraerCorreoContacto("Contacto: rrhh@acme-ejemplo.test.")).toBe(
      "rrhh@acme-ejemplo.test",
    );
    expect(extraerCorreoContacto('"rrhh@acme-ejemplo.test";')).toBe("rrhh@acme-ejemplo.test");
  });

  it("extrae el correo de un enlace mailto:", () => {
    expect(extraerCorreoContacto("Aplica: mailto:rrhh@acme-ejemplo.test?subject=Hola")).toBe(
      "rrhh@acme-ejemplo.test",
    );
    expect(extraerCorreoContacto("mailto:rrhh@acme-ejemplo.test")).toBe("rrhh@acme-ejemplo.test");
  });

  it("cuenta como uno el correo repetido en texto y en mailto:", () => {
    expect(
      extraerCorreoContacto("rrhh@acme-ejemplo.test o mailto:RRHH@acme-ejemplo.test"),
    ).toBe("rrhh@acme-ejemplo.test");
  });

  it("extrae el correo en medio de varias lineas", () => {
    expect(extraerCorreoContacto("Requisitos:\n- TypeScript\n\nEnvia CV a: empleo@acme-ejemplo.test\nGracias")).toBe(
      "empleo@acme-ejemplo.test",
    );
  });
});
