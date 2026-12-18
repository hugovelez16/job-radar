import { readFile, stat } from "node:fs/promises";
import { basename } from "node:path";
import { validarCorreoElectronico } from "./validacion.js";

export const PUERTO_SMTP_POR_DEFECTO = 465;
export const MAX_BYTES_CV = 10 * 1024 * 1024;

export interface ConfigCorreo {
  host: string;
  port: number;
  user: string;
  pass: string;
  from: string;
  cvPath: string;
}

export interface ArchivoCv {
  nombre: string;
  contenido: Buffer;
}

type Entorno = Readonly<Record<string, string | undefined>>;

function tieneControl(valor: string): boolean {
  for (let i = 0; i < valor.length; i += 1) {
    const codigo = valor.charCodeAt(i);
    if (codigo < 0x20 || codigo === 0x7f) {
      return true;
    }
  }
  return false;
}

function leerObligatoria(env: Entorno, nombre: string): string {
  const bruto = env[nombre];
  if (bruto === undefined || bruto.trim() === "") {
    throw new Error(`[ERROR] Variable de entorno obligatoria no definida: ${nombre}`);
  }
  if (tieneControl(bruto)) {
    throw new Error(`[ERROR] La variable ${nombre} contiene caracteres de control no permitidos`);
  }
  return bruto.trim();
}

function leerPuerto(valor: string | undefined): number {
  const limpio = (valor ?? "").trim();
  if (limpio === "") {
    return PUERTO_SMTP_POR_DEFECTO;
  }
  if (!/^[0-9]+$/.test(limpio)) {
    throw new Error("[ERROR] JOB_RADAR_SMTP_PORT debe ser un entero entre 1 y 65535");
  }
  const numero = Number(limpio);
  if (numero < 1 || numero > 65535) {
    throw new Error("[ERROR] JOB_RADAR_SMTP_PORT debe ser un entero entre 1 y 65535");
  }
  return numero;
}

/**
 * Lee y valida la configuracion SMTP desde variables de entorno.
 * Nunca incluye valores de variables ni credenciales en los mensajes de error.
 */
export function leerConfigCorreo(env: Entorno): ConfigCorreo {
  const host = leerObligatoria(env, "JOB_RADAR_SMTP_HOST");
  if (/\s/.test(host)) {
    throw new Error("[ERROR] JOB_RADAR_SMTP_HOST no es valido");
  }

  const port = leerPuerto(env.JOB_RADAR_SMTP_PORT);
  const user = leerObligatoria(env, "JOB_RADAR_SMTP_USER");
  const pass = leerObligatoria(env, "JOB_RADAR_SMTP_PASS");
  const from = leerObligatoria(env, "JOB_RADAR_SMTP_FROM");
  if (!validarCorreoElectronico(from)) {
    throw new Error("[ERROR] JOB_RADAR_SMTP_FROM no es una direccion de correo valida");
  }

  const cvPath = leerObligatoria(env, "JOB_RADAR_CV_PATH");

  return { host, port, user, pass, from, cvPath };
}

function sanearNombreAdjunto(cvPath: string): string {
  const base = basename(cvPath).replace(/[\r\n\0"/\\]/g, "_").trim();
  return base === "" || base === "." || base === ".." ? "CV.pdf" : base;
}

/** Valida que `JOB_RADAR_CV_PATH` apunta a un fichero legible, no vacio y dentro del limite. */
export async function validarArchivoCv(cvPath: string): Promise<void> {
  let info;
  try {
    info = await stat(cvPath);
  } catch {
    throw new Error("[ERROR] No se puede acceder al fichero indicado en JOB_RADAR_CV_PATH");
  }
  if (!info.isFile()) {
    throw new Error("[ERROR] JOB_RADAR_CV_PATH debe apuntar a un fichero regular");
  }
  if (info.size <= 0) {
    throw new Error("[ERROR] El fichero indicado en JOB_RADAR_CV_PATH esta vacio");
  }
  if (info.size > MAX_BYTES_CV) {
    throw new Error(
      `[ERROR] El fichero indicado en JOB_RADAR_CV_PATH supera el limite de ${MAX_BYTES_CV} bytes`,
    );
  }
}

/** Valida y lee el contenido del CV desde `JOB_RADAR_CV_PATH`. Nunca expone la ruta en errores. */
export async function leerArchivoCv(cvPath: string): Promise<ArchivoCv> {
  await validarArchivoCv(cvPath);
  let contenido: Buffer;
  try {
    contenido = await readFile(cvPath);
  } catch {
    throw new Error("[ERROR] No se pudo leer el fichero indicado en JOB_RADAR_CV_PATH");
  }
  return {
    nombre: sanearNombreAdjunto(cvPath),
    contenido,
  };
}
