import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { inspect } from "node:util";
import {
  createDb,
  crearRepositorioEnvios,
  empresas,
  envios,
  ofertas,
  type Db,
  type DestinoCandidatura,
  type RepositorioEnvios,
  type ResultadoReservaEnvio,
  type SolicitudReservaEnvio,
} from "@job-radar/db";
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ConfigCorreo } from "../src/mail/config.js";
import {
  EnvioDuplicadoError,
  ErrorAutenticacionSmtp,
  ErrorDestinatarioRechazadoSmtp,
  ErrorLimiteProveedorSmtp,
  ErrorSmtp,
  ErrorValidacionCorreo,
  PausaMinimaEnviosError,
  TopeDiarioEnviosError,
} from "../src/mail/errores.js";
import {
  crearServicioCorreo,
  crearTransporteSmtp,
  iniciarServicioCorreo,
} from "../src/mail/index.js";
import { iniciarSmtpFalso, type ServidorSmtpFalso } from "./helpers/smtp-falso.js";

// Mismo bloqueo consultivo que packages/db/tests/helpers.ts y apps/worker/tests/tope.test.ts.
const LOCK_KEY = 42_423_001;
const MIGRATIONS_FOLDER = fileURLToPath(new URL("../../../packages/db/drizzle", import.meta.url));

interface RegistroMemoria {
  id: number;
  destinoKey: string;
  destinatario: string;
  asunto: string;
  estado: "pendiente" | "enviado" | "fallido";
  reservadoEn: Date | null;
  enviadoEn: Date | null;
  error: string | null;
}

function claveDestino(destino: DestinoCandidatura): string {
  return destino.tipo === "oferta" ? `oferta:${destino.ofertaId}` : `empresa:${destino.empresaId}`;
}

function crearRepositorioMemoria(): RepositorioEnvios & { filas(): RegistroMemoria[] } {
  const registros: RegistroMemoria[] = [];
  let siguienteId = 1;

  return {
    filas: () => registros.map((r) => ({ ...r })),
    async reservarEnvio(s: SolicitudReservaEnvio): Promise<ResultadoReservaEnvio> {
      const dest = s.destinatario.trim().toLowerCase();
      const key = claveDestino(s.destino);
      const existente = registros.find((r) => r.destinoKey === key && r.destinatario === dest);

      if (existente) {
        if (existente.estado === "enviado" || existente.estado === "fallido") {
          return { estado: "duplicado", envioId: existente.id, estadoActual: existente.estado };
        }
        if (existente.reservadoEn !== null) {
          return { estado: "en_curso", envioId: existente.id };
        }
      }

      const inicioDia = Date.UTC(
        s.ahora.getUTCFullYear(),
        s.ahora.getUTCMonth(),
        s.ahora.getUTCDate(),
        0,
        0,
        0,
        0,
      );
      const enviadosHoy = registros.filter(
        (r) =>
          (r.estado === "enviado" && r.enviadoEn !== null && r.enviadoEn.getTime() >= inicioDia) ||
          (r.estado === "pendiente" &&
            r.reservadoEn !== null &&
            r.reservadoEn.getTime() >= inicioDia),
      ).length;

      const asegurarPendiente = (): number => {
        if (existente) return existente.id;
        const nuevo: RegistroMemoria = {
          id: siguienteId++,
          destinoKey: key,
          destinatario: dest,
          asunto: s.asunto,
          estado: "pendiente",
          reservadoEn: null,
          enviadoEn: null,
          error: null,
        };
        registros.push(nuevo);
        return nuevo.id;
      };

      if (s.maxEnviosDia <= 0 || enviadosHoy >= s.maxEnviosDia) {
        return {
          estado: "tope_diario",
          envioId: asegurarPendiente(),
          enviadosHoy,
          maximo: s.maxEnviosDia,
        };
      }

      const marcas = registros
        .map((r) =>
          r.estado === "enviado" ? r.enviadoEn : r.estado === "pendiente" ? r.reservadoEn : null,
        )
        .filter((f): f is Date => f !== null);
      const ultimaActividad =
        marcas.length === 0
          ? null
          : new Date(Math.max(...marcas.map((m) => m.getTime())));

      if (s.pausaMinimaMinutos > 0 && ultimaActividad !== null) {
        if (s.ahora.getTime() - ultimaActividad.getTime() < s.pausaMinimaMinutos * 60_000) {
          return {
            estado: "pausa_minima",
            envioId: asegurarPendiente(),
            ultimaActividad,
            pausaMinimaMinutos: s.pausaMinimaMinutos,
          };
        }
      }

      if (existente) {
        existente.reservadoEn = s.ahora;
        existente.asunto = s.asunto;
        return { estado: "reservado", envioId: existente.id };
      }

      const nuevo: RegistroMemoria = {
        id: siguienteId++,
        destinoKey: key,
        destinatario: dest,
        asunto: s.asunto,
        estado: "pendiente",
        reservadoEn: s.ahora,
        enviadoEn: null,
        error: null,
      };
      registros.push(nuevo);
      return { estado: "reservado", envioId: nuevo.id };
    },
    async marcarEnviado(envioId: number, enviadoEn: Date): Promise<void> {
      const fila = registros.find((r) => r.id === envioId);
      if (fila) {
        fila.estado = "enviado";
        fila.enviadoEn = enviadoEn;
        fila.reservadoEn = null;
        fila.error = null;
      }
    },
    async marcarFallido(envioId: number, mensajeError: string): Promise<void> {
      const fila = registros.find((r) => r.id === envioId);
      if (fila) {
        fila.estado = "fallido";
        fila.reservadoEn = null;
        fila.error = mensajeError;
      }
    },
  };
}

function crearCvTemporal(): { dir: string; cvPath: string; contenido: Buffer } {
  const dir = mkdtempSync(join(tmpdir(), "job-radar-mail-test-"));
  const cvPath = join(dir, "cv-candidato.pdf");
  const contenido = Buffer.from(`%PDF-1.4\nCV simulado ${randomUUID()}\n`, "utf8");
  writeFileSync(cvPath, contenido);
  return { dir, cvPath, contenido };
}

function crearConfigPrueba(puerto: number, cvPath: string): ConfigCorreo {
  const id = randomUUID();
  return {
    host: "127.0.0.1",
    port: puerto,
    user: `usuario-${id}@example.invalid`,
    pass: randomBytes(18).toString("base64url"),
    from: `remitente-${id}@example.invalid`,
    cvPath,
  };
}

function afirmarSinSecretos(texto: string, config: ConfigCorreo): void {
  const b64Pass = Buffer.from(config.pass, "utf8").toString("base64");
  const b64User = Buffer.from(config.user, "utf8").toString("base64");
  expect(texto).not.toContain(config.pass);
  expect(texto).not.toContain(config.user);
  expect(texto).not.toContain(config.from);
  expect(texto).not.toContain(config.cvPath);
  expect(texto).not.toContain(b64Pass);
  expect(texto).not.toContain(b64User);
}

describe("servicio de correo SMTP (con servidor simulado)", () => {
  let smtp: ServidorSmtpFalso;
  let dirTemporal: string | null = null;

  beforeEach(async () => {
    smtp = await iniciarSmtpFalso();
  });

  afterEach(async () => {
    await smtp.cerrar();
    if (dirTemporal) {
      rmSync(dirTemporal, { recursive: true, force: true });
      dirTemporal = null;
    }
  });

  it("envia el correo por SMTP con el CV adjunto y registra estado enviado", async () => {
    const cv = crearCvTemporal();
    dirTemporal = cv.dir;
    const config = crearConfigPrueba(smtp.puerto(), cv.cvPath);
    const repo = crearRepositorioMemoria();
    const ahora = new Date("2026-04-10T10:00:00.000Z");

    const servicio = crearServicioCorreo({
      config,
      repositorio: repo,
      limites: { maxEnviosDia: 10, pausaMinimaMinutos: 10 },
      transporte: crearTransporteSmtp(config, { permitirSinTlsSoloPruebas: true }),
      ahora: () => ahora,
    });

    const resultado = await servicio.enviar({
      destino: { tipo: "oferta", ofertaId: 1 },
      destinatario: "  RRHH@Empresa.INVALID ",
      origenDestinatario: "oferta",
      asunto: "Candidatura DevOps",
      cuerpo: "Buenos dias,\nAdjunto mi CV para el puesto.",
      aprobadoEn: new Date("2026-04-10T09:59:00.000Z"),
    });
    servicio.cerrar();

    expect(resultado).toEqual({
      envioId: 1,
      estado: "enviado",
      destinatario: "rrhh@empresa.invalid",
      enviadoEn: ahora,
    });

    const recibidos = smtp.mensajesRecibidos();
    expect(recibidos).toHaveLength(1);
    const msg = recibidos[0]!;
    expect(msg.auth).toEqual({ usuario: config.user, contrasena: config.pass });
    expect(msg.mailFrom).toBe(config.from);
    expect(msg.rcptTo).toEqual(["rrhh@empresa.invalid"]);
    expect(msg.rawMessage).toContain("Subject: Candidatura DevOps");
    expect(msg.rawMessage).toContain("Adjunto mi CV para el puesto.");
    expect(msg.rawMessage).toContain("application/pdf");
    expect(msg.rawMessage).toContain("filename=cv-candidato.pdf");
    expect(msg.rawMessage.replace(/\r?\n/g, "")).toContain(cv.contenido.toString("base64"));

    expect(repo.filas()[0]).toMatchObject({
      id: 1,
      estado: "enviado",
      destinatario: "rrhh@empresa.invalid",
      error: null,
    });
  });

  it("aplica el tope diario y deja la candidatura pendiente sin conectar al SMTP", async () => {
    const cv = crearCvTemporal();
    dirTemporal = cv.dir;
    const config = crearConfigPrueba(smtp.puerto(), cv.cvPath);
    const repo = crearRepositorioMemoria();
    let reloj = new Date("2026-04-10T10:00:00.000Z");

    const servicio = crearServicioCorreo({
      config,
      repositorio: repo,
      limites: { maxEnviosDia: 1, pausaMinimaMinutos: 0 },
      transporte: crearTransporteSmtp(config, { permitirSinTlsSoloPruebas: true }),
      ahora: () => reloj,
    });

    await servicio.enviar({
      destino: { tipo: "oferta", ofertaId: 1 },
      destinatario: "uno@empresa.invalid",
      origenDestinatario: "oferta",
      asunto: "Uno",
      cuerpo: "Carta uno",
      aprobadoEn: reloj,
    });

    await expect(
      servicio.enviar({
        destino: { tipo: "oferta", ofertaId: 2 },
        destinatario: "dos@empresa.invalid",
        origenDestinatario: "oferta",
        asunto: "Dos",
        cuerpo: "Carta dos",
        aprobadoEn: reloj,
      }),
    ).rejects.toThrow(TopeDiarioEnviosError);

    expect(smtp.mensajesRecibidos()).toHaveLength(1);
    expect(repo.filas().find((f) => f.destinatario === "dos@empresa.invalid")).toMatchObject({
      estado: "pendiente",
      reservadoEn: null,
    });

    // Al dia UTC siguiente se envia sin perder la candidatura.
    reloj = new Date("2026-04-11T00:01:00.000Z");
    const segundo = await servicio.enviar({
      destino: { tipo: "oferta", ofertaId: 2 },
      destinatario: "dos@empresa.invalid",
      origenDestinatario: "oferta",
      asunto: "Dos",
      cuerpo: "Carta dos",
      aprobadoEn: reloj,
    });
    servicio.cerrar();

    expect(segundo.estado).toBe("enviado");
    expect(smtp.mensajesRecibidos()).toHaveLength(2);
  });

  it("aplica la pausa minima entre envios y deja la candidatura pendiente", async () => {
    const cv = crearCvTemporal();
    dirTemporal = cv.dir;
    const config = crearConfigPrueba(smtp.puerto(), cv.cvPath);
    const repo = crearRepositorioMemoria();
    let reloj = new Date("2026-04-10T10:00:00.000Z");

    const servicio = crearServicioCorreo({
      config,
      repositorio: repo,
      limites: { maxEnviosDia: 10, pausaMinimaMinutos: 10 },
      transporte: crearTransporteSmtp(config, { permitirSinTlsSoloPruebas: true }),
      ahora: () => reloj,
    });

    await servicio.enviar({
      destino: { tipo: "oferta", ofertaId: 1 },
      destinatario: "uno@empresa.invalid",
      origenDestinatario: "oferta",
      asunto: "Uno",
      cuerpo: "Carta uno",
      aprobadoEn: reloj,
    });

    reloj = new Date("2026-04-10T10:05:00.000Z");
    await expect(
      servicio.enviar({
        destino: { tipo: "oferta", ofertaId: 2 },
        destinatario: "dos@empresa.invalid",
        origenDestinatario: "oferta",
        asunto: "Dos",
        cuerpo: "Carta dos",
        aprobadoEn: reloj,
      }),
    ).rejects.toThrow(PausaMinimaEnviosError);

    expect(smtp.mensajesRecibidos()).toHaveLength(1);
    expect(repo.filas().find((f) => f.destinatario === "dos@empresa.invalid")).toMatchObject({
      estado: "pendiente",
      reservadoEn: null,
    });

    reloj = new Date("2026-04-10T10:10:00.000Z");
    const segundo = await servicio.enviar({
      destino: { tipo: "oferta", ofertaId: 2 },
      destinatario: "dos@empresa.invalid",
      origenDestinatario: "oferta",
      asunto: "Dos",
      cuerpo: "Carta dos",
      aprobadoEn: reloj,
    });
    servicio.cerrar();

    expect(segundo.estado).toBe("enviado");
    expect(smtp.mensajesRecibidos()).toHaveLength(2);
  });

  it("impide enviar dos veces la misma candidatura al mismo destinatario", async () => {
    const cv = crearCvTemporal();
    dirTemporal = cv.dir;
    const config = crearConfigPrueba(smtp.puerto(), cv.cvPath);
    const repo = crearRepositorioMemoria();

    const servicio = crearServicioCorreo({
      config,
      repositorio: repo,
      limites: { maxEnviosDia: 10, pausaMinimaMinutos: 0 },
      transporte: crearTransporteSmtp(config, { permitirSinTlsSoloPruebas: true }),
    });

    await servicio.enviar({
      destino: { tipo: "empresa", empresaId: 7 },
      destinatario: "talento@empresa.invalid",
      origenDestinatario: "manual",
      asunto: "Candidatura",
      cuerpo: "Hola",
      aprobadoEn: new Date(),
    });

    await expect(
      servicio.enviar({
        destino: { tipo: "empresa", empresaId: 7 },
        destinatario: "TALENTO@empresa.invalid",
        origenDestinatario: "manual",
        asunto: "Candidatura",
        cuerpo: "Hola",
        aprobadoEn: new Date(),
      }),
    ).rejects.toThrow(EnvioDuplicadoError);
    servicio.cerrar();

    expect(smtp.mensajesRecibidos()).toHaveLength(1);
  });

  it("traduce el fallo de autenticacion SMTP a ErrorAutenticacionSmtp sin exponer credenciales", async () => {
    const cv = crearCvTemporal();
    dirTemporal = cv.dir;
    const config = crearConfigPrueba(smtp.puerto(), cv.cvPath);
    const repo = crearRepositorioMemoria();
    smtp.definirModo({ tipo: "errorAuth", incluirEcoCredenciales: true });

    const servicio = crearServicioCorreo({
      config,
      repositorio: repo,
      limites: { maxEnviosDia: 10, pausaMinimaMinutos: 0 },
      transporte: crearTransporteSmtp(config, { permitirSinTlsSoloPruebas: true }),
    });

    let capturado: unknown;
    try {
      await servicio.enviar({
        destino: { tipo: "oferta", ofertaId: 9 },
        destinatario: "rrhh@empresa.invalid",
        origenDestinatario: "oferta",
        asunto: "Candidatura",
        cuerpo: "Hola",
        aprobadoEn: new Date(),
      });
    } catch (error) {
      capturado = error;
    } finally {
      servicio.cerrar();
    }

    expect(capturado).toBeInstanceOf(ErrorAutenticacionSmtp);
    afirmarSinSecretos(inspect(capturado), config);
    const fila = repo.filas()[0]!;
    expect(fila.estado).toBe("fallido");
    afirmarSinSecretos(fila.error ?? "", config);
  });

  it("traduce destinatario rechazado (550 5.1.1) a ErrorDestinatarioRechazadoSmtp", async () => {
    const cv = crearCvTemporal();
    dirTemporal = cv.dir;
    const config = crearConfigPrueba(smtp.puerto(), cv.cvPath);
    const repo = crearRepositorioMemoria();
    smtp.definirModo({ tipo: "destinatarioRechazado" });

    const servicio = crearServicioCorreo({
      config,
      repositorio: repo,
      limites: { maxEnviosDia: 10, pausaMinimaMinutos: 0 },
      transporte: crearTransporteSmtp(config, { permitirSinTlsSoloPruebas: true }),
    });

    await expect(
      servicio.enviar({
        destino: { tipo: "oferta", ofertaId: 10 },
        destinatario: "inexistente@empresa.invalid",
        origenDestinatario: "oferta",
        asunto: "Candidatura",
        cuerpo: "Hola",
        aprobadoEn: new Date(),
      }),
    ).rejects.toThrow(ErrorDestinatarioRechazadoSmtp);
    servicio.cerrar();

    expect(repo.filas()[0]?.estado).toBe("fallido");
  });

  it("traduce limite del proveedor (450 / 421 / 550 5.4.5) a ErrorLimiteProveedorSmtp", async () => {
    const cv = crearCvTemporal();
    dirTemporal = cv.dir;
    const config = crearConfigPrueba(smtp.puerto(), cv.cvPath);
    const repo = crearRepositorioMemoria();
    smtp.definirModo({ tipo: "limiteProveedor", codigo: 550, texto: "5.4.5 Daily user sending limit exceeded", fase: "DATA" });

    const servicio = crearServicioCorreo({
      config,
      repositorio: repo,
      limites: { maxEnviosDia: 10, pausaMinimaMinutos: 0 },
      transporte: crearTransporteSmtp(config, { permitirSinTlsSoloPruebas: true }),
    });

    await expect(
      servicio.enviar({
        destino: { tipo: "oferta", ofertaId: 11 },
        destinatario: "rrhh@empresa.invalid",
        origenDestinatario: "oferta",
        asunto: "Candidatura",
        cuerpo: "Hola",
        aprobadoEn: new Date(),
      }),
    ).rejects.toThrow(ErrorLimiteProveedorSmtp);
    servicio.cerrar();

    expect(repo.filas()[0]?.estado).toBe("fallido");
  });

  it("rechaza inyeccion de cabeceras en el asunto antes de reservar ni conectar", async () => {
    const cv = crearCvTemporal();
    dirTemporal = cv.dir;
    const config = crearConfigPrueba(smtp.puerto(), cv.cvPath);
    const repo = crearRepositorioMemoria();

    const servicio = crearServicioCorreo({
      config,
      repositorio: repo,
      limites: { maxEnviosDia: 10, pausaMinimaMinutos: 0 },
      transporte: crearTransporteSmtp(config, { permitirSinTlsSoloPruebas: true }),
    });

    await expect(
      servicio.enviar({
        destino: { tipo: "oferta", ofertaId: 12 },
        destinatario: "rrhh@empresa.invalid",
        origenDestinatario: "oferta",
        asunto: "Candidatura\r\nBcc: atacante@empresa.invalid",
        cuerpo: "Hola",
        aprobadoEn: new Date(),
      }),
    ).rejects.toThrow(ErrorValidacionCorreo);
    servicio.cerrar();

    expect(repo.filas()).toHaveLength(0);
    expect(smtp.totalConexiones()).toBe(0);
  });

  describe("endurecimiento TLS y arranque", () => {
    it("rechaza permitirSinTlsSoloPruebas con un host no-loopback", () => {
      const config: ConfigCorreo = {
        host: "smtp.externo.invalid",
        port: 587,
        user: `u-${randomUUID()}@example.invalid`,
        pass: randomBytes(16).toString("base64url"),
        from: `f-${randomUUID()}@example.invalid`,
        cvPath: "/tmp/cv.pdf",
      };

      expect(() => crearTransporteSmtp(config, { permitirSinTlsSoloPruebas: true })).toThrow(
        /loopback/i,
      );
    });

    it("sin permitirSinTlsSoloPruebas exige STARTTLS y no envia credenciales en claro", async () => {
      const cv = crearCvTemporal();
      dirTemporal = cv.dir;
      const config = crearConfigPrueba(smtp.puerto(), cv.cvPath);
      const repo = crearRepositorioMemoria();

      const servicio = crearServicioCorreo({
        config,
        repositorio: repo,
        limites: { maxEnviosDia: 10, pausaMinimaMinutos: 0 },
        transporte: crearTransporteSmtp(config),
      });

      await expect(
        servicio.enviar({
          destino: { tipo: "oferta", ofertaId: 13 },
          destinatario: "rrhh@empresa.invalid",
          origenDestinatario: "oferta",
          asunto: "Candidatura",
          cuerpo: "Hola",
          aprobadoEn: new Date(),
        }),
      ).rejects.toThrow(ErrorSmtp);
      servicio.cerrar();

      expect(smtp.intentosAuth()).toHaveLength(0);
    });

    it("iniciarServicioCorreo falla al arrancar si falta una variable o el CV no existe", async () => {
      const repo = crearRepositorioMemoria();
      const pass = randomBytes(16).toString("base64url");

      await expect(
        iniciarServicioCorreo({
          env: {
            JOB_RADAR_SMTP_HOST: "127.0.0.1",
            JOB_RADAR_SMTP_PORT: String(smtp.puerto()),
            JOB_RADAR_SMTP_USER: `u-${randomUUID()}@example.invalid`,
            JOB_RADAR_SMTP_PASS: pass,
            JOB_RADAR_SMTP_FROM: `f-${randomUUID()}@example.invalid`,
            JOB_RADAR_CV_PATH: `/tmp/inexistente-${randomUUID()}.pdf`,
          },
          repositorio: repo,
          limites: { maxEnviosDia: 10, pausaMinimaMinutos: 10 },
          opcionesTransporte: { permitirSinTlsSoloPruebas: true },
        }),
      ).rejects.toThrow(/JOB_RADAR_CV_PATH/);
    });
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("integracion servicioCorreo + PostgreSQL 16", () => {
  let pool: pg.Pool;
  let lockClient: pg.Client;
  let db: Db;
  let empresaId: number;
  let smtp: ServidorSmtpFalso;
  let dirTemporal: string | null = null;

  beforeAll(async () => {
    const url = process.env.TEST_DATABASE_URL as string;
    lockClient = new pg.Client({ connectionString: url });
    await lockClient.connect();
    await lockClient.query("SELECT pg_advisory_lock($1)", [LOCK_KEY]);

    const creado = createDb(url);
    pool = creado.pool;
    db = creado.db;
    try {
      await db.execute(sql`DROP SCHEMA IF EXISTS drizzle CASCADE`);
      await db.execute(sql`DROP SCHEMA IF EXISTS public CASCADE`);
      await db.execute(sql`CREATE SCHEMA public`);
      await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
    } catch (error) {
      await pool.end();
      await lockClient.end();
      throw error;
    }
  }, 60_000);

  beforeEach(async () => {
    await db.execute(
      sql`TRUNCATE TABLE empresas, ofertas, puntuaciones, estados_oferta, ejecuciones, envios RESTART IDENTITY CASCADE`,
    );
    const [empresa] = await db
      .insert(empresas)
      .values({ nombre: "Acme", estado: "aprobada", ats: "greenhouse", atsSlug: "acme" })
      .returning({ id: empresas.id });
    if (!empresa) throw new Error("No se pudo insertar empresa");
    empresaId = empresa.id;
    smtp = await iniciarSmtpFalso();
  });

  afterEach(async () => {
    await smtp.cerrar();
    if (dirTemporal) {
      rmSync(dirTemporal, { recursive: true, force: true });
      dirTemporal = null;
    }
  });

  afterAll(async () => {
    await pool.end();
    await lockClient.end();
  });

  async function crearOferta(idExterno: string): Promise<number> {
    const [oferta] = await db
      .insert(ofertas)
      .values({
        empresaId,
        ats: "greenhouse",
        atsSlug: "acme",
        idExterno,
        titulo: `Puesto ${idExterno}`,
        texto: "Descripcion",
        url: `https://example.invalid/${idExterno}`,
      })
      .returning({ id: ofertas.id });
    if (!oferta) throw new Error("No se pudo insertar oferta");
    return oferta.id;
  }

  it("persiste el envio en PostgreSQL y rechaza el duplicado", async () => {
    const cv = crearCvTemporal();
    dirTemporal = cv.dir;
    const config = crearConfigPrueba(smtp.puerto(), cv.cvPath);
    const ofertaId = await crearOferta("1");

    const servicio = await iniciarServicioCorreo({
      env: {
        JOB_RADAR_SMTP_HOST: config.host,
        JOB_RADAR_SMTP_PORT: String(config.port),
        JOB_RADAR_SMTP_USER: config.user,
        JOB_RADAR_SMTP_PASS: config.pass,
        JOB_RADAR_SMTP_FROM: config.from,
        JOB_RADAR_CV_PATH: config.cvPath,
      },
      repositorio: crearRepositorioEnvios(db),
      limites: { maxEnviosDia: 10, pausaMinimaMinutos: 10 },
      opcionesTransporte: { permitirSinTlsSoloPruebas: true },
    });

    const res = await servicio.enviar({
      destino: { tipo: "oferta", ofertaId },
      destinatario: "rrhh@acme.invalid",
      origenDestinatario: "oferta",
      asunto: "Candidatura",
      cuerpo: "Hola",
      aprobadoEn: new Date(),
    });

    await expect(
      servicio.enviar({
        destino: { tipo: "oferta", ofertaId },
        destinatario: "RRHH@acme.invalid",
        origenDestinatario: "oferta",
        asunto: "Candidatura",
        cuerpo: "Hola",
        aprobadoEn: new Date(),
      }),
    ).rejects.toThrow(EnvioDuplicadoError);
    servicio.cerrar();

    const [fila] = await db.select().from(envios).where(eq(envios.id, res.envioId));
    expect(fila?.estado).toBe("enviado");
    expect(smtp.mensajesRecibidos()).toHaveLength(1);
  });

  it("en llamadas concurrentes con tope 1 solo envia un correo y el otro queda pendiente", async () => {
    const cv = crearCvTemporal();
    dirTemporal = cv.dir;
    const config = crearConfigPrueba(smtp.puerto(), cv.cvPath);
    const oferta1 = await crearOferta("c1");
    const oferta2 = await crearOferta("c2");

    const servicio = crearServicioCorreo({
      config,
      repositorio: crearRepositorioEnvios(db),
      limites: { maxEnviosDia: 1, pausaMinimaMinutos: 10 },
      transporte: crearTransporteSmtp(config, { permitirSinTlsSoloPruebas: true }),
    });

    const resultados = await Promise.allSettled([
      servicio.enviar({
        destino: { tipo: "oferta", ofertaId: oferta1 },
        destinatario: "uno@acme.invalid",
        origenDestinatario: "oferta",
        asunto: "Uno",
        cuerpo: "Hola",
        aprobadoEn: new Date(),
      }),
      servicio.enviar({
        destino: { tipo: "oferta", ofertaId: oferta2 },
        destinatario: "dos@acme.invalid",
        origenDestinatario: "oferta",
        asunto: "Dos",
        cuerpo: "Hola",
        aprobadoEn: new Date(),
      }),
    ]);
    servicio.cerrar();

    expect(resultados.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(resultados.filter((r) => r.status === "rejected")).toHaveLength(1);
    expect(smtp.mensajesRecibidos()).toHaveLength(1);

    const filas = await db.select().from(envios);
    expect(filas.map((f) => f.estado).sort()).toEqual(["enviado", "pendiente"]);
  });

  it("guarda el fallo en la tabla envios sin ninguna credencial", async () => {
    const cv = crearCvTemporal();
    dirTemporal = cv.dir;
    const config = crearConfigPrueba(smtp.puerto(), cv.cvPath);
    const ofertaId = await crearOferta("fallo");
    smtp.definirModo({ tipo: "errorAuth", incluirEcoCredenciales: true });

    const servicio = crearServicioCorreo({
      config,
      repositorio: crearRepositorioEnvios(db),
      limites: { maxEnviosDia: 10, pausaMinimaMinutos: 0 },
      transporte: crearTransporteSmtp(config, { permitirSinTlsSoloPruebas: true }),
    });

    await expect(
      servicio.enviar({
        destino: { tipo: "oferta", ofertaId },
        destinatario: "rrhh@acme.invalid",
        origenDestinatario: "oferta",
        asunto: "Candidatura",
        cuerpo: "Hola",
        aprobadoEn: new Date(),
      }),
    ).rejects.toThrow(ErrorAutenticacionSmtp);
    servicio.cerrar();

    const [fila] = await db.select().from(envios);
    expect(fila?.estado).toBe("fallido");
    afirmarSinSecretos(fila?.error ?? "", config);
  });
});
