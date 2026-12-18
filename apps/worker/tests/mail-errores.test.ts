import { randomBytes, randomUUID } from "node:crypto";
import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import {
  ErrorAutenticacionSmtp,
  ErrorDestinatarioRechazadoSmtp,
  ErrorLimiteProveedorSmtp,
  ErrorSmtp,
  sanearSecretos,
  traducirErrorSmtp,
  type SecretosCorreo,
} from "../src/mail/errores.js";

function crearSecretosPrueba(): SecretosCorreo {
  const id = randomUUID();
  return {
    host: `smtp-${id}.invalid`,
    user: `usuario-${id}@example.invalid`,
    pass: randomBytes(18).toString("base64url"),
    from: `remitente-${id}@example.invalid`,
    cvPath: `/tmp/cv-privado-${id}.pdf`,
  };
}

function afirmarSinSecretos(error: unknown, secretos: SecretosCorreo): void {
  const texto = error instanceof Error ? `${error.message}\n${inspect(error)}` : inspect(error);
  const b64Pass = Buffer.from(secretos.pass, "utf8").toString("base64");
  const b64User = Buffer.from(secretos.user, "utf8").toString("base64");
  const b64Plain = Buffer.from(`\0${secretos.user}\0${secretos.pass}`, "utf8").toString("base64");

  expect(texto).not.toContain(secretos.pass);
  expect(texto).not.toContain(secretos.user);
  expect(texto).not.toContain(secretos.host);
  expect(texto).not.toContain(secretos.from);
  expect(texto).not.toContain(secretos.cvPath);
  expect(texto).not.toContain(b64Pass);
  expect(texto).not.toContain(b64User);
  expect(texto).not.toContain(b64Plain);
}

describe("errores SMTP y saneamiento", () => {
  it("sanea secretos literales y sus codificaciones base64", () => {
    const s = crearSecretosPrueba();
    const b64Plain = Buffer.from(`\0${s.user}\0${s.pass}`, "utf8").toString("base64");
    const bruto = `Fallo en ${s.host} user=${s.user} pass=${s.pass} auth=${b64Plain} cv=${s.cvPath} from=${s.from}`;

    const saneado = sanearSecretos(bruto, s);

    expect(saneado).not.toContain(s.pass);
    expect(saneado).not.toContain(s.user);
    expect(saneado).not.toContain(s.host);
    expect(saneado).not.toContain(s.from);
    expect(saneado).not.toContain(s.cvPath);
    expect(saneado).not.toContain(b64Plain);
  });

  it("traduce errores de autenticacion (EAUTH / 535) sin exponer credenciales ni cause crudo", () => {
    const s = crearSecretosPrueba();
    const bruto = Object.assign(
      new Error(`Invalid login: 535-5.7.8 ${s.user} ${s.pass}`),
      {
        code: "EAUTH",
        responseCode: 535,
        command: "AUTH PLAIN",
        response: `535 5.7.8 Bad credentials for ${s.user} pass=${s.pass}`,
      },
    );

    const traducido = traducirErrorSmtp(bruto, s);

    expect(traducido).toBeInstanceOf(ErrorAutenticacionSmtp);
    expect(traducido.codigo).toBe("autenticacion");
    expect(traducido.codigoSmtp).toBe(535);
    afirmarSinSecretos(traducido, s);
  });

  it("traduce errores de destinatario rechazado (550 5.1.1 / EENVELOPE)", () => {
    const s = crearSecretosPrueba();
    const bruto = Object.assign(new Error(`550 5.1.1 User unknown via ${s.host}`), {
      code: "EENVELOPE",
      responseCode: 550,
      command: "RCPT TO",
      response: "550 5.1.1 The email account does not exist",
    });

    const traducido = traducirErrorSmtp(bruto, s);

    expect(traducido).toBeInstanceOf(ErrorDestinatarioRechazadoSmtp);
    expect(traducido.codigo).toBe("destinatario_rechazado");
    expect(traducido.codigoSmtp).toBe(550);
    afirmarSinSecretos(traducido, s);
  });

  it.each([
    { responseCode: 421, response: "421 4.7.0 Too many connections" },
    { responseCode: 452, response: "452 4.5.3 Too many recipients" },
    { responseCode: 450, response: "450 4.7.1 Rate limit exceeded" },
    { responseCode: 550, response: "550 5.4.5 Daily user sending limit exceeded" },
  ])("traduce errores de limite del proveedor ($responseCode)", ({ responseCode, response }) => {
    const s = crearSecretosPrueba();
    const bruto = Object.assign(new Error(`${response} (${s.user})`), {
      responseCode,
      response,
    });

    const traducido = traducirErrorSmtp(bruto, s);

    expect(traducido).toBeInstanceOf(ErrorLimiteProveedorSmtp);
    expect(traducido.codigo).toBe("limite_proveedor");
    expect(traducido.codigoSmtp).toBe(responseCode);
    afirmarSinSecretos(traducido, s);
  });

  it("traduce errores de red y TLS a ErrorSmtp sin filtrar secretos", () => {
    const s = crearSecretosPrueba();
    const bruto = Object.assign(new Error(`connect ETIMEDOUT ${s.host}:465`), {
      code: "ETIMEDOUT",
    });

    const traducido = traducirErrorSmtp(bruto, s);

    expect(traducido).toBeInstanceOf(ErrorSmtp);
    expect(traducido.codigo).toBe("conexion");
    afirmarSinSecretos(traducido, s);
  });

  it.each([
    { code: "ETLS" },
    { code: "CERT_HAS_EXPIRED" },
    { code: "DEPTH_ZERO_SELF_SIGNED_CERT" },
    { code: "ERR_TLS_CERT_ALTNAME_INVALID" },
    { command: "STARTTLS" },
  ])("clasifica errores TLS concretos (%j)", (campos) => {
    const s = crearSecretosPrueba();
    const bruto = Object.assign(new Error(`Fallo TLS en ${s.host}`), campos);

    const traducido = traducirErrorSmtp(bruto, s);

    expect(traducido.codigo).toBe("tls");
    afirmarSinSecretos(traducido, s);
  });

  it("no clasifica como TLS un error generico que solo menciona la palabra tls en el mensaje", () => {
    const s = crearSecretosPrueba();
    const bruto = new Error(`Error cualquiera mencionando tls en ${s.host}`);

    const traducido = traducirErrorSmtp(bruto, s);

    expect(traducido.codigo).toBe("desconocido");
    afirmarSinSecretos(traducido, s);
  });
});
