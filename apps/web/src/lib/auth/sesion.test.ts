import { describe, it, expect } from "vitest";
import { firmarSesion, verificarSesion } from "./sesion";

const DURACION_MS = 60_000;
const AHORA = 1_700_000_000_000;

// Altera un caracter del token sin depender de su formato interno.
function alterarCaracter(token: string, indice: number): string {
  const nuevo = token[indice] === "a" ? "b" : "a";
  return token.slice(0, indice) + nuevo + token.slice(indice + 1);
}

describe("firmarSesion y verificarSesion", () => {
  const secreto = crypto.randomUUID();
  const otroSecreto = crypto.randomUUID();

  it("acepta un token vigente firmado con el mismo secreto", () => {
    const token = firmarSesion(secreto, AHORA, DURACION_MS);

    expect(verificarSesion(secreto, token, AHORA + 1_000)).toBe(true);
  });

  it("rechaza un token caducado", () => {
    const token = firmarSesion(secreto, AHORA, DURACION_MS);

    expect(verificarSesion(secreto, token, AHORA + DURACION_MS + 1_000)).toBe(false);
  });

  it("no incluye el secreto en el token", () => {
    const token = firmarSesion(secreto, AHORA, DURACION_MS);

    expect(token).not.toContain(secreto);
  });

  it("rechaza un token con el payload alterado", () => {
    const token = firmarSesion(secreto, AHORA, DURACION_MS);

    expect(verificarSesion(secreto, alterarCaracter(token, 0), AHORA + 1_000)).toBe(false);
  });

  it("rechaza un token con la firma alterada", () => {
    const token = firmarSesion(secreto, AHORA, DURACION_MS);

    expect(verificarSesion(secreto, alterarCaracter(token, token.length - 1), AHORA + 1_000)).toBe(
      false,
    );
  });

  it("rechaza un token firmado con otro secreto", () => {
    const token = firmarSesion(otroSecreto, AHORA, DURACION_MS);

    expect(verificarSesion(secreto, token, AHORA + 1_000)).toBe(false);
  });

  it("rechaza la verificacion con un secreto distinto del de la firma", () => {
    const token = firmarSesion(secreto, AHORA, DURACION_MS);

    expect(verificarSesion(otroSecreto, token, AHORA + 1_000)).toBe(false);
  });

  it("rechaza un token indefinido o vacio", () => {
    expect(verificarSesion(secreto, undefined, AHORA)).toBe(false);
    expect(verificarSesion(secreto, "", AHORA)).toBe(false);
  });

  it("rechaza un valor que no tiene formato de token", () => {
    expect(verificarSesion(secreto, "no-es-un-token", AHORA)).toBe(false);
  });
});
