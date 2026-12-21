// Arranque de la funcion de candidatura por correo: servicio SMTP, texto del CV y gestor.
// Devuelve null (funcion desactivada, con su aviso) si falta alguna pieza. Nunca lanza y
// ningun mensaje incluye valores de configuracion, el CV ni direcciones.

import { open } from "node:fs/promises";
import {
  actualizarCuerpoBorrador,
  actualizarEstadoOferta,
  crearRepositorioEnvios,
  descartarBorrador,
  fijarMensajeBorrador,
  guardarBorrador,
  marcarBorradorEnviado,
  marcarEsperandoEdicion,
  obtenerBorrador,
  obtenerBorradorEsperandoEdicion,
  obtenerOfertaParaCandidatura,
  type Db,
} from "@job-radar/db";
import { stringify } from "yaml";
import type { AccionesCandidatura } from "../bot/callbacks.js";
import type { ClienteTelegram } from "../bot/telegram.js";
import { cargarLimitesCandidaturas } from "../mail/limites.js";
import { iniciarServicioCorreo } from "../mail/servicio.js";
import type { DependenciasPuntuacion } from "../run.js";
import { perfilParaModelo } from "../scoring/prompt.js";
import { crearGestorCandidaturas } from "./candidaturas.js";
import { redactarCarta } from "./redactor.js";

export const MAX_BYTES_CV_TEXTO = 100 * 1024;

export interface CandidaturasActivas {
  acciones: AccionesCandidatura;
  cerrar(): void;
}

export interface OpcionesIniciarCandidaturas {
  env: NodeJS.ProcessEnv;
  db: Db;
  cliente: ClienteTelegram;
  chatId: string;
  puntuacion: DependenciasPuntuacion | null;
}

const VARIABLES_SECRETAS = [
  "JOB_RADAR_SMTP_HOST",
  "JOB_RADAR_SMTP_USER",
  "JOB_RADAR_SMTP_PASS",
  "JOB_RADAR_SMTP_FROM",
  "JOB_RADAR_CV_PATH",
  "JOB_RADAR_CV_TEXTO_PATH",
] as const;

// Los errores de configuracion de mail/ nombran la variable sin su valor. Aun asi se
// eliminan los valores conocidos y, si el mensaje no tiene ese formato, solo sale el nombre.
function describirError(error: unknown, env: NodeJS.ProcessEnv): string {
  if (!(error instanceof Error) || !error.message.startsWith("[ERROR] ")) {
    return error instanceof Error ? error.name : "Error";
  }
  let mensaje = error.message;
  for (const variable of VARIABLES_SECRETAS) {
    const valor = env[variable]?.trim();
    if (valor) {
      mensaje = mensaje.split(valor).join("***");
    }
  }
  return mensaje;
}

// Lee el texto plano del CV. Lanza un error con mensaje fijo si no es legible, esta vacio
// o supera el limite; nunca incluye la ruta.
async function leerCvTexto(ruta: string): Promise<string> {
  let manejador;
  try {
    manejador = await open(ruta, "r");
  } catch {
    throw new Error("[ERROR] No se puede acceder al fichero indicado en JOB_RADAR_CV_TEXTO_PATH");
  }
  try {
    const info = await manejador.stat();
    if (!info.isFile()) {
      throw new Error("[ERROR] JOB_RADAR_CV_TEXTO_PATH debe apuntar a un fichero regular");
    }
    if (info.size > MAX_BYTES_CV_TEXTO) {
      throw new Error(
        `[ERROR] El fichero de JOB_RADAR_CV_TEXTO_PATH supera el limite de ${MAX_BYTES_CV_TEXTO} bytes`,
      );
    }
    const texto = (await manejador.readFile({ encoding: "utf8" })).trim();
    if (texto === "") {
      throw new Error("[ERROR] El fichero de JOB_RADAR_CV_TEXTO_PATH esta vacio");
    }
    return texto;
  } finally {
    await manejador.close();
  }
}

export async function iniciarCandidaturas(
  opciones: OpcionesIniciarCandidaturas,
): Promise<CandidaturasActivas | null> {
  const { env, db, cliente, chatId, puntuacion } = opciones;

  if (!env.JOB_RADAR_SMTP_HOST?.trim()) {
    console.warn(
      "[WARNING] Envio de candidaturas desactivado (sin JOB_RADAR_SMTP_HOST)",
    );
    return null;
  }
  if (puntuacion === null) {
    console.warn(
      "[WARNING] Envio de candidaturas desactivado: la redaccion con claude -p no esta disponible",
    );
    return null;
  }
  if (!env.JOB_RADAR_CV_TEXTO_PATH?.trim()) {
    console.warn("[WARNING] Envio de candidaturas desactivado (sin JOB_RADAR_CV_TEXTO_PATH)");
    return null;
  }

  try {
    const cvTexto = await leerCvTexto(env.JOB_RADAR_CV_TEXTO_PATH.trim());
    const limites = cargarLimitesCandidaturas(env.JOB_RADAR_PERFIL ?? "config/perfil.yaml");
    const servicio = await iniciarServicioCorreo({
      env,
      repositorio: crearRepositorioEnvios(db),
      limites,
    });
    const perfilYaml = stringify(perfilParaModelo(puntuacion.perfil)).trimEnd();
    const entornoRedactor = puntuacion.opciones.entorno;
    const registrarConsumoRedactor = puntuacion.opciones.registrarConsumo;

    const acciones = crearGestorCandidaturas({
      cliente,
      chatId,
      servicioCorreo: servicio,
      cvTexto,
      perfilYaml,
      redactor: (entrada) =>
        redactarCarta(entrada, {
          config: puntuacion.opciones.config,
          tope: puntuacion.opciones.tope,
          ...(entornoRedactor !== undefined ? { entorno: entornoRedactor } : {}),
          ...(registrarConsumoRedactor !== undefined
            ? { registrarConsumo: registrarConsumoRedactor }
            : {}),
        }),
      datos: {
        obtenerOfertaParaCandidatura: (ofertaId) => obtenerOfertaParaCandidatura(db, ofertaId),
        guardarBorrador: (datos) => guardarBorrador(db, datos),
        obtenerBorrador: (ofertaId) => obtenerBorrador(db, ofertaId),
        fijarMensajeBorrador: (ofertaId, mensajeId) =>
          fijarMensajeBorrador(db, ofertaId, mensajeId),
        actualizarCuerpoBorrador: (ofertaId, cuerpo) =>
          actualizarCuerpoBorrador(db, ofertaId, cuerpo),
        marcarEsperandoEdicion: (ofertaId) => marcarEsperandoEdicion(db, ofertaId),
        obtenerBorradorEsperandoEdicion: () => obtenerBorradorEsperandoEdicion(db),
        descartarBorrador: (ofertaId) => descartarBorrador(db, ofertaId),
        marcarBorradorEnviado: (ofertaId) => marcarBorradorEnviado(db, ofertaId),
        actualizarEstadoOferta: (ofertaId, estado) =>
          actualizarEstadoOferta(db, ofertaId, estado),
      },
    });
    console.log("[INFO] Envio de candidaturas por correo activado");
    return { acciones, cerrar: () => servicio.cerrar() };
  } catch (error) {
    console.error(
      `[ERROR] Envio de candidaturas desactivado: ${describirError(error, env)}`,
    );
    return null;
  }
}
