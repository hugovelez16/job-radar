import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { leerConfigCorreo, validarArchivoCv } from "../src/mail/config.js";
import { cargarLimitesCandidaturas, leerLimitesCandidaturas } from "../src/mail/limites.js";

const RUTA_PERFIL_REAL = fileURLToPath(
  new URL("../../../config/perfil.yaml", import.meta.url),
);

function generarValoresPrueba() {
  const id = randomUUID();
  return {
    host: `smtp-${id}.invalid`,
    port: "465",
    user: `usuario-${id}@example.invalid`,
    pass: randomBytes(18).toString("base64url"),
    from: `remitente-${id}@example.invalid`,
    cvPath: `/tmp/cv-${id}.pdf`,
  };
}

function entornoValido(overrides: Record<string, string | undefined> = {}) {
  const v = generarValoresPrueba();
  return {
    valores: v,
    env: {
      JOB_RADAR_SMTP_HOST: v.host,
      JOB_RADAR_SMTP_PORT: v.port,
      JOB_RADAR_SMTP_USER: v.user,
      JOB_RADAR_SMTP_PASS: v.pass,
      JOB_RADAR_SMTP_FROM: v.from,
      JOB_RADAR_CV_PATH: v.cvPath,
      ...overrides,
    },
  };
}

function capturarMensaje(operacion: () => unknown): string {
  try {
    operacion();
  } catch (error) {
    if (error instanceof Error) {
      return error.message;
    }
    throw new Error("Error inesperado", { cause: error });
  }
  throw new Error("Se esperaba que lanzara un error");
}

describe("leerConfigCorreo", () => {
  it("lee la configuracion completa con puerto por defecto 465", () => {
    const { valores, env } = entornoValido({ JOB_RADAR_SMTP_PORT: undefined });

    const config = leerConfigCorreo(env);

    expect(config).toEqual({
      host: valores.host,
      port: 465,
      user: valores.user,
      pass: valores.pass,
      from: valores.from,
      cvPath: valores.cvPath,
    });
  });

  it("acepta puerto 587 explicito", () => {
    const { env } = entornoValido({ JOB_RADAR_SMTP_PORT: "587" });

    expect(leerConfigCorreo(env).port).toBe(587);
  });

  it.each([
    "JOB_RADAR_SMTP_HOST",
    "JOB_RADAR_SMTP_USER",
    "JOB_RADAR_SMTP_PASS",
    "JOB_RADAR_SMTP_FROM",
    "JOB_RADAR_CV_PATH",
  ])("falla con [ERROR] claro si falta %s sin exponer ningun valor", (variable) => {
    const { valores, env } = entornoValido({ [variable]: undefined });

    const mensaje = capturarMensaje(() => leerConfigCorreo(env));

    expect(mensaje.startsWith("[ERROR]")).toBe(true);
    expect(mensaje).toContain(variable);
    expect(mensaje).not.toContain(valores.pass);
    expect(mensaje).not.toContain(valores.user);
    expect(mensaje).not.toContain(valores.host);
    expect(mensaje).not.toContain(valores.from);
    expect(mensaje).not.toContain(valores.cvPath);
  });

  it.each(["0", "65536", "-1", "abc", "465.5", "0x1d1"])(
    "rechaza puerto invalido %s",
    (puerto) => {
      const { valores, env } = entornoValido({ JOB_RADAR_SMTP_PORT: puerto });

      const mensaje = capturarMensaje(() => leerConfigCorreo(env));

      expect(mensaje.startsWith("[ERROR]")).toBe(true);
      expect(mensaje).toContain("JOB_RADAR_SMTP_PORT");
      expect(mensaje).not.toContain(valores.pass);
    },
  );

  it("rechaza host con espacios o saltos de linea sin exponer su valor", () => {
    const { valores, env } = entornoValido({ JOB_RADAR_SMTP_HOST: "smtp.invalid\r\nEXTRA" });

    const mensaje = capturarMensaje(() => leerConfigCorreo(env));

    expect(mensaje.startsWith("[ERROR]")).toBe(true);
    expect(mensaje).toContain("JOB_RADAR_SMTP_HOST");
    expect(mensaje).not.toContain("smtp.invalid");
    expect(mensaje).not.toContain(valores.pass);
  });

  it("rechaza remitente invalido sin exponer su valor", () => {
    const { valores, env } = entornoValido({ JOB_RADAR_SMTP_FROM: "no-es-un-correo" });

    const mensaje = capturarMensaje(() => leerConfigCorreo(env));

    expect(mensaje.startsWith("[ERROR]")).toBe(true);
    expect(mensaje).toContain("JOB_RADAR_SMTP_FROM");
    expect(mensaje).not.toContain("no-es-un-correo");
    expect(mensaje).not.toContain(valores.pass);
  });

  it("rechaza caracteres de control en usuario o contrasena sin exponerlos", () => {
    const passInvalido = `${randomBytes(8).toString("hex")}\r\n`;
    const { env } = entornoValido({ JOB_RADAR_SMTP_PASS: passInvalido });

    const mensaje = capturarMensaje(() => leerConfigCorreo(env));

    expect(mensaje.startsWith("[ERROR]")).toBe(true);
    expect(mensaje).toContain("JOB_RADAR_SMTP_PASS");
    expect(mensaje).not.toContain(passInvalido.trim());
  });
});

describe("validarArchivoCv", () => {
  const dirsTemporales: string[] = [];

  afterEach(() => {
    while (dirsTemporales.length > 0) {
      const dir = dirsTemporales.pop();
      if (dir) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it("acepta un fichero PDF temporal no vacio", async () => {
    const dir = mkdtempSync(join(tmpdir(), "job-radar-cv-"));
    dirsTemporales.push(dir);
    const ruta = join(dir, "cv-prueba.pdf");
    writeFileSync(ruta, "%PDF-1.4\ncontenido de prueba\n");

    await expect(validarArchivoCv(ruta)).resolves.toBeUndefined();
  });

  it("rechaza un fichero inexistente sin exponer la ruta", async () => {
    const rutaSecreta = `/tmp/ruta-secreta-${randomUUID()}/mi-cv.pdf`;

    await expect(validarArchivoCv(rutaSecreta)).rejects.toThrow(/JOB_RADAR_CV_PATH/);
    try {
      await validarArchivoCv(rutaSecreta);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      expect(msg).not.toContain(rutaSecreta);
      expect(msg).not.toContain("mi-cv.pdf");
    }
  });

  it("rechaza un directorio o un fichero vacio sin exponer la ruta", async () => {
    const dir = mkdtempSync(join(tmpdir(), "job-radar-cv-"));
    dirsTemporales.push(dir);
    const rutaVacia = join(dir, "vacio.pdf");
    writeFileSync(rutaVacia, "");

    await expect(validarArchivoCv(dir)).rejects.toThrow(/JOB_RADAR_CV_PATH/);
    await expect(validarArchivoCv(rutaVacia)).rejects.toThrow(/JOB_RADAR_CV_PATH/);
  });
});

describe("limites de candidaturas", () => {
  it("lee los limites reales desde config/perfil.yaml", () => {
    const limites = cargarLimitesCandidaturas(RUTA_PERFIL_REAL);

    expect(limites).toEqual({
      maxEnviosDia: 10,
      pausaMinimaMinutos: 10,
    });
  });

  it("rechaza un perfil sin seccion candidaturas", () => {
    expect(() => leerLimitesCandidaturas({ version: 1 })).toThrow(/candidaturas/);
  });

  it("rechaza max_envios_dia mayor que 10 y acepta 10", () => {
    expect(
      leerLimitesCandidaturas({ candidaturas: { max_envios_dia: 10, pausa_minima_minutos: 10 } }),
    ).toEqual({ maxEnviosDia: 10, pausaMinimaMinutos: 10 });

    expect(() =>
      leerLimitesCandidaturas({ candidaturas: { max_envios_dia: 11, pausa_minima_minutos: 10 } }),
    ).toThrow(/max_envios_dia/);
  });
});
