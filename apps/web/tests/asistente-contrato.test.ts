import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../src/app/api/asistente/mensajes/route";
import { NOMBRE_COOKIE, obtenerAcceso, reiniciarAccesoParaTests } from "../src/lib/auth/acceso";
import { codigoTotp } from "../src/lib/auth/totp";
import type { EjecucionCli } from "../../worker/src/asistente/ejecutar-cli";
import { crearVerificador } from "../../worker/src/asistente/firma";
import type { LecturasAsistente } from "../../worker/src/asistente/herramientas";
import {
  crearServicioAsistente,
  type MensajeSesion,
  type RepositorioAsistente,
} from "../../worker/src/asistente/servicio";
import {
  iniciarServidorInterno,
  type ServidorInterno,
} from "../../worker/src/asistente/servidor";
import type { ConfigAsistente } from "../../worker/src/asistente/tipos";
import type { ControlTopes } from "../../worker/src/asistente/topes";

const ALFABETO = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const CLAVES_ENTORNO = [
  "TOTP_SECRET",
  "COOKIE_SECRET",
  "ASISTENTE_ACTIVO",
  "ASISTENTE_SECRETO_INTERNO",
  "ASISTENTE_URL_INTERNA",
] as const;
const entornoAnterior = Object.fromEntries(
  CLAVES_ENTORNO.map((clave) => [clave, process.env[clave]]),
);
const AHORA = new Date("2026-03-15T10:00:00Z");

function base32Aleatorio(): string {
  return Array.from(randomBytes(32), (byte) => ALFABETO[byte % 32]).join("");
}

function crearRepositorioEnMemoria(): {
  repositorio: RepositorioAsistente;
  filas: (MensajeSesion & { sesionId: string })[];
} {
  const filas: (MensajeSesion & { sesionId: string })[] = [];
  let secuencia = 0;

  const repositorio: RepositorioAsistente = {
    async registrarMensaje(datos) {
      secuencia += 1;
      filas.push({
        id: secuencia,
        sesionId: datos.sesionId,
        rol: datos.rol,
        texto: datos.texto,
        resultado: datos.resultado,
        creadoEn: AHORA,
      });
      return { id: secuencia };
    },
    async finalizarMensaje(id, datos) {
      const fila = filas.find((f) => f.id === id);
      if (fila) {
        fila.texto = datos.texto;
        fila.resultado = datos.resultado;
      }
      return fila ?? null;
    },
    async listarMensajes(sesionId, limite) {
      const de = filas.filter((f) => f.sesionId === sesionId);
      return limite === undefined ? de : de.slice(-limite);
    },
    async resumirSesion(sesionId) {
      const de = filas.filter((f) => f.sesionId === sesionId);
      const ultima = de.reduce<Date | null>(
        (max, f) => (max === null || f.creadoEn > max ? f.creadoEn : max),
        null,
      );
      return {
        mensajesUsuario: de.filter((f) => f.rol === "usuario").length,
        ultimaActividad: ultima,
      };
    },
    async listarPropuestasPendientes() {
      return [];
    },
  };

  return { repositorio, filas };
}

function crearLecturasMinimas(): LecturasAsistente {
  return {
    buscarOfertas: async () => [],
    obtenerDetalle: async () => null,
    obtenerPuntuacion: async () => ({ existeOferta: false, puntuacion: null }),
    contarOfertas: async () => [],
    perfilBusqueda: () => ({}),
  };
}

let totpSecret: string;
let servidor: ServidorInterno | null = null;

beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  totpSecret = base32Aleatorio();
  const secretoInterno = randomBytes(32).toString("hex");
  process.env.TOTP_SECRET = totpSecret;
  process.env.COOKIE_SECRET = randomBytes(32).toString("hex");
  process.env.ASISTENTE_ACTIVO = "1";
  process.env.ASISTENTE_SECRETO_INTERNO = secretoInterno;
  reiniciarAccesoParaTests();

  const { repositorio } = crearRepositorioEnMemoria();
  const topes: ControlTopes = {
    evaluar: async () => ({ ok: true, liberar: () => undefined }),
    estado: async () => ({ mensajesRestantesSesion: 14, mensajesRestantesDia: 19 }),
  };
  const config: ConfigAsistente = {
    activo: true,
    secreto: secretoInterno,
    puerto: 0,
    maxMensajesSesion: 15,
    maxMensajesDia: 20,
    reservaPuntuacion: 10,
    maxTurnos: 8,
    timeoutMs: 120_000,
    modelo: "sonnet",
    ejecutable: "claude",
  };
  const ejecutarCli = async (): Promise<EjecucionCli> => ({
    estado: "terminada",
    stdout: JSON.stringify({
      result: "Hay dos ofertas nuevas esta semana.",
      is_error: false,
      num_turns: 2,
      usage: { input_tokens: 10 },
      total_cost_usd: 0.01,
    }),
  });

  const servicio = crearServicioAsistente({
    config,
    topes,
    repositorio,
    lecturas: crearLecturasMinimas(),
    entorno: { NODE_ENV: "test", PATH: "/usr/bin" },
    ejecutarCli,
    ahora: () => AHORA,
    servidorHerramientas: { comando: "node", argumentos: ["servidor-falso.js"] },
  });

  servidor = await iniciarServidorInterno({
    config,
    servicio,
    verificador: crearVerificador({ secreto: secretoInterno }),
    puerto: 0,
  });
  process.env.ASISTENTE_URL_INTERNA = `http://127.0.0.1:${String(servidor.puerto)}`;
});

afterEach(async () => {
  await servidor?.cerrar();
  servidor = null;
  vi.restoreAllMocks();
});

afterAll(() => {
  for (const clave of CLAVES_ENTORNO) {
    const valor = entornoAnterior[clave];
    if (valor === undefined) {
      delete process.env[clave];
    } else {
      process.env[clave] = valor;
    }
  }
  reiniciarAccesoParaTests();
});

function crearCookieValida(): string {
  const acceso = obtenerAcceso().iniciarSesion(codigoTotp(totpSecret, Date.now()), "9.9.9.9");
  if (!acceso.ok) {
    throw new Error("[ERROR] no se pudo iniciar sesion en el test de contrato");
  }
  return `${NOMBRE_COOKIE}=${acceso.cookie}`;
}

function peticionAutenticada(
  cuerpo: { sesionId: string | null; texto: string },
  cookie: string,
): NextRequest {
  return new NextRequest("http://localhost/api/asistente/mensajes", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      host: "localhost",
      origin: "http://localhost",
      "x-forwarded-for": "9.9.9.9",
      cookie,
    },
    body: JSON.stringify(cuerpo),
  });
}

describe("Contrato worker <-> web POST /api/asistente/mensajes", () => {
  it("acepta de punta a punta la respuesta del worker con id de identidad entero y conserva el hilo", async () => {
    const cookie = crearCookieValida();
    const primera = await POST(
      peticionAutenticada({ sesionId: null, texto: "Que ofertas hay?" }, cookie),
    );
    expect(primera.status).toBe(200);
    const datosPrimera = (await primera.json()) as {
      sesionId: string;
      mensajeId: unknown;
      respuesta: string;
      propuestas: unknown[];
    };
    expect(datosPrimera.sesionId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    expect(typeof datosPrimera.mensajeId).toBe("string");
    expect(datosPrimera.mensajeId).toBe("2");
    expect(datosPrimera.respuesta).toBe("Hay dos ofertas nuevas esta semana.");
    expect(datosPrimera.propuestas).toEqual([]);

    const segunda = await POST(
      peticionAutenticada({ sesionId: datosPrimera.sesionId, texto: "Y la segunda?" }, cookie),
    );
    expect(segunda.status).toBe(200);
    const datosSegunda = (await segunda.json()) as {
      sesionId: string;
      mensajeId: unknown;
      respuesta: string;
      propuestas: unknown[];
    };
    expect(datosSegunda.sesionId).toBe(datosPrimera.sesionId);
    expect(typeof datosSegunda.mensajeId).toBe("string");
    expect(datosSegunda.mensajeId).toBe("4");
  });
});
