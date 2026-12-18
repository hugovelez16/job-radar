import type { DestinoCandidatura, OrigenDestinatario } from "@job-radar/db";
import { ErrorValidacionCorreo } from "./errores.js";

export const MAX_LONGITUD_CORREO = 254;
export const MAX_LONGITUD_LOCAL_CORREO = 64;
export const MAX_LONGITUD_ASUNTO = 200;
export const MAX_LONGITUD_CUERPO = 20_000;

export interface SolicitudEnvio {
  destino: DestinoCandidatura;
  destinatario: string;
  origenDestinatario: OrigenDestinatario;
  asunto: string;
  cuerpo: string;
  aprobadoEn: Date;
}

function contieneCaracterControl(texto: string): boolean {
  for (let i = 0; i < texto.length; i += 1) {
    const codigo = texto.charCodeAt(i);
    if (codigo < 0x20 || codigo === 0x7f) {
      return true;
    }
  }
  return false;
}

/** Valida una direccion de correo simple sin nombre ni saltos de linea ni separadores multiples. */
export function validarCorreoElectronico(correo: string): boolean {
  if (correo.length === 0 || correo.length > MAX_LONGITUD_CORREO) {
    return false;
  }
  if (contieneCaracterControl(correo) || /[\s,;<>]/.test(correo)) {
    return false;
  }
  const partes = correo.split("@");
  if (partes.length !== 2) {
    return false;
  }
  const [local, dominio] = partes as [string, string];
  if (local.length === 0 || local.length > MAX_LONGITUD_LOCAL_CORREO) {
    return false;
  }
  if (!/^[A-Za-z0-9._%+-]+$/.test(local) || local.startsWith(".") || local.endsWith(".") || local.includes("..")) {
    return false;
  }
  if (dominio.length < 3 || !dominio.includes(".")) {
    return false;
  }
  if (dominio.startsWith(".") || dominio.endsWith(".") || dominio.includes("..")) {
    return false;
  }
  const etiquetas = dominio.split(".");
  const tld = etiquetas[etiquetas.length - 1] ?? "";
  if (tld.length < 2) {
    return false;
  }
  return etiquetas.every((etiqueta) => /^[a-zA-Z0-9-]+$/.test(etiqueta) && !etiqueta.startsWith("-") && !etiqueta.endsWith("-"));
}

/** Normaliza y valida el correo destinatario; lanza ErrorValidacionCorreo si no es valido. */
export function normalizarDestinatario(destinatario: string): string {
  if (contieneCaracterControl(destinatario)) {
    throw new ErrorValidacionCorreo("El destinatario contiene caracteres de control no permitidos");
  }
  const normalizado = destinatario.trim().toLowerCase();
  if (!validarCorreoElectronico(normalizado)) {
    throw new ErrorValidacionCorreo("El destinatario no es una direccion de correo valida");
  }
  return normalizado;
}

/** Valida el asunto: no vacio, sin caracteres de control ni saltos de linea, longitud acotada. */
export function validarAsunto(asunto: string): string {
  if (contieneCaracterControl(asunto)) {
    throw new ErrorValidacionCorreo("El asunto contiene caracteres de control no permitidos");
  }
  const limpio = asunto.trim();
  if (limpio.length === 0) {
    throw new ErrorValidacionCorreo("El asunto no puede estar vacio");
  }
  if (limpio.length > MAX_LONGITUD_ASUNTO) {
    throw new ErrorValidacionCorreo(`El asunto supera el maximo de ${MAX_LONGITUD_ASUNTO} caracteres`);
  }
  return limpio;
}

/** Valida el cuerpo en texto plano: no vacio, sin NUL, longitud acotada. */
export function validarCuerpo(cuerpo: string): string {
  if (cuerpo.includes("\0")) {
    throw new ErrorValidacionCorreo("El cuerpo contiene caracteres NUL no permitidos");
  }
  if (cuerpo.trim().length === 0) {
    throw new ErrorValidacionCorreo("El cuerpo del correo no puede estar vacio");
  }
  if (cuerpo.length > MAX_LONGITUD_CUERPO) {
    throw new ErrorValidacionCorreo(`El cuerpo supera el maximo de ${MAX_LONGITUD_CUERPO} caracteres`);
  }
  return cuerpo;
}

/** Valida y normaliza una solicitud de envio completa antes de tocar la base de datos o el SMTP. */
export function validarSolicitudEnvio(solicitud: SolicitudEnvio): SolicitudEnvio {
  if (solicitud.destino.tipo === "oferta") {
    if (!Number.isInteger(solicitud.destino.ofertaId) || solicitud.destino.ofertaId <= 0) {
      throw new ErrorValidacionCorreo("El id de la oferta debe ser un entero positivo");
    }
  } else if (solicitud.destino.tipo === "empresa") {
    if (!Number.isInteger(solicitud.destino.empresaId) || solicitud.destino.empresaId <= 0) {
      throw new ErrorValidacionCorreo("El id de la empresa debe ser un entero positivo");
    }
  } else {
    throw new ErrorValidacionCorreo("El destino de la candidatura no es valido");
  }

  if (solicitud.origenDestinatario !== "oferta" && solicitud.origenDestinatario !== "manual") {
    throw new ErrorValidacionCorreo("El origen del destinatario debe ser 'oferta' o 'manual'");
  }

  if (!(solicitud.aprobadoEn instanceof Date) || Number.isNaN(solicitud.aprobadoEn.getTime())) {
    throw new ErrorValidacionCorreo("La fecha de aprobacion no es valida");
  }

  return {
    destino: solicitud.destino,
    destinatario: normalizarDestinatario(solicitud.destinatario),
    origenDestinatario: solicitud.origenDestinatario,
    asunto: validarAsunto(solicitud.asunto),
    cuerpo: validarCuerpo(solicitud.cuerpo),
    aprobadoEn: new Date(solicitud.aprobadoEn.getTime()),
  };
}
