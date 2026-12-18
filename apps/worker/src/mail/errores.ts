export interface SecretosCorreo {
  host: string;
  user: string;
  pass: string;
  from: string;
  cvPath: string;
}

export type CodigoErrorSmtp =
  | "autenticacion"
  | "destinatario_rechazado"
  | "limite_proveedor"
  | "conexion"
  | "tls"
  | "desconocido";

/**
 * Reemplaza secretos y sus codificaciones base64 (incluyendo AUTH PLAIN) por `***`
 * para que nunca lleguen a logs, errores ni base de datos.
 */
export function sanearSecretos(texto: string, secretos: SecretosCorreo): string {
  const candidatos = new Set<string>();
  const agregar = (valor: string): void => {
    if (valor.length > 0) {
      candidatos.add(valor);
    }
  };

  agregar(secretos.pass);
  agregar(secretos.user);
  agregar(secretos.host);
  agregar(secretos.from);
  agregar(secretos.cvPath);
  if (secretos.pass.length > 0) {
    agregar(Buffer.from(secretos.pass, "utf8").toString("base64"));
  }
  if (secretos.user.length > 0) {
    agregar(Buffer.from(secretos.user, "utf8").toString("base64"));
  }
  if (secretos.user.length > 0 && secretos.pass.length > 0) {
    agregar(Buffer.from(`\0${secretos.user}\0${secretos.pass}`, "utf8").toString("base64"));
  }

  let resultado = texto;
  const ordenados = [...candidatos].sort((a, b) => b.length - a.length);
  for (const secreto of ordenados) {
    resultado = resultado.split(secreto).join("***");
  }
  return resultado;
}

export class ErrorValidacionCorreo extends Error {
  constructor(mensaje: string) {
    super(mensaje);
    this.name = "ErrorValidacionCorreo";
  }
}

export class TopeDiarioEnviosError extends Error {
  constructor(
    readonly envioId: number,
    readonly enviadosHoy: number,
    readonly maximo: number,
  ) {
    super(`Tope diario de envios alcanzado (${enviadosHoy}/${maximo}); envio ${envioId} queda pendiente`);
    this.name = "TopeDiarioEnviosError";
  }
}

export class PausaMinimaEnviosError extends Error {
  constructor(
    readonly envioId: number,
    readonly pausaMinimaMinutos: number,
    readonly disponibleEn: Date,
  ) {
    super(
      `Pausa minima de ${pausaMinimaMinutos} min no cumplida; envio ${envioId} queda pendiente hasta ${disponibleEn.toISOString()}`,
    );
    this.name = "PausaMinimaEnviosError";
  }
}

export class EnvioDuplicadoError extends Error {
  constructor(
    readonly envioId: number,
    readonly estadoActual: string,
  ) {
    super(`Envio duplicado para este destino y destinatario (id=${envioId}, estado=${estadoActual})`);
    this.name = "EnvioDuplicadoError";
  }
}

export class ErrorSmtp extends Error {
  constructor(
    readonly codigo: CodigoErrorSmtp,
    mensaje: string,
    readonly codigoSmtp?: number,
  ) {
    super(mensaje);
    this.name = "ErrorSmtp";
  }
}

export class ErrorAutenticacionSmtp extends ErrorSmtp {
  constructor(codigoSmtp?: number) {
    super(
      "autenticacion",
      codigoSmtp !== undefined
        ? `Autenticacion SMTP rechazada (codigo ${codigoSmtp})`
        : "Autenticacion SMTP rechazada",
      codigoSmtp,
    );
    this.name = "ErrorAutenticacionSmtp";
  }
}

export class ErrorDestinatarioRechazadoSmtp extends ErrorSmtp {
  constructor(codigoSmtp?: number) {
    super(
      "destinatario_rechazado",
      codigoSmtp !== undefined
        ? `Destinatario rechazado por el servidor SMTP (codigo ${codigoSmtp})`
        : "Destinatario rechazado por el servidor SMTP",
      codigoSmtp,
    );
    this.name = "ErrorDestinatarioRechazadoSmtp";
  }
}

export class ErrorLimiteProveedorSmtp extends ErrorSmtp {
  constructor(codigoSmtp?: number) {
    super(
      "limite_proveedor",
      codigoSmtp !== undefined
        ? `Limite de envio del proveedor SMTP alcanzado (codigo ${codigoSmtp})`
        : "Limite de envio del proveedor SMTP alcanzado",
      codigoSmtp,
    );
    this.name = "ErrorLimiteProveedorSmtp";
  }
}

interface ErrorNodemailerLike {
  code?: unknown;
  responseCode?: unknown;
  command?: unknown;
  response?: unknown;
  message?: unknown;
}

function leerNumero(valor: unknown): number | undefined {
  return typeof valor === "number" && Number.isInteger(valor) ? valor : undefined;
}

function leerTexto(valor: unknown): string {
  return typeof valor === "string" ? valor : "";
}

const CODIGOS_ERROR_TLS = new Set([
  "ETLS",
  "EPROTO",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "CERT_HAS_EXPIRED",
  "CERT_NOT_YET_VALID",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "ERR_TLS_CERT_ALTNAME_INVALID",
  "HOSTNAME_MISMATCH",
  "UNABLE_TO_GET_ISSUER_CERT",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "CERT_UNTRUSTED",
  "CERT_REVOKED",
  "ERR_SSL_WRONG_VERSION_NUMBER",
  "ERR_SSL_PROTOCOL_ERROR",
]);

function esErrorTls(code: string, command: string): boolean {
  return (
    CODIGOS_ERROR_TLS.has(code) ||
    code.startsWith("ERR_TLS_") ||
    code.startsWith("ERR_SSL_") ||
    command === "STARTTLS"
  );
}

/**
 * Traduce un error de transporte SMTP a un error tipado sin exponer credenciales ni
 * adjuntar `cause` crudo (nodemailer puede incluir host, usuario o payload AUTH).
 */
export function traducirErrorSmtp(error: unknown, secretos: SecretosCorreo): ErrorSmtp {
  if (error instanceof ErrorSmtp) {
    return error;
  }

  const info = (error instanceof Object ? error : {}) as ErrorNodemailerLike;
  const code = leerTexto(info.code).toUpperCase();
  const command = leerTexto(info.command).toUpperCase();
  const responseCode = leerNumero(info.responseCode);
  const textoBruto = `${leerTexto(info.response)} ${leerTexto(info.message)}`.toLowerCase();

  // 1. Autenticacion
  if (
    code === "EAUTH" ||
    command.startsWith("AUTH") ||
    responseCode === 535 ||
    responseCode === 534 ||
    responseCode === 530
  ) {
    return new ErrorAutenticacionSmtp(responseCode);
  }

  // 2. Limite del proveedor / rate limit / cuota (antes de destinatario porque algunos 550 son 5.4.5)
  const esLimitePorTexto =
    textoBruto.includes("5.4.5") ||
    textoBruto.includes("4.7.0") ||
    textoBruto.includes("4.7.1") ||
    textoBruto.includes("sending limit") ||
    textoBruto.includes("rate limit") ||
    textoBruto.includes("daily user") ||
    textoBruto.includes("quota") ||
    textoBruto.includes("too many");
  if (
    responseCode === 421 ||
    responseCode === 452 ||
    (responseCode === 450 && esLimitePorTexto) ||
    (responseCode === 550 && esLimitePorTexto) ||
    esLimitePorTexto
  ) {
    return new ErrorLimiteProveedorSmtp(responseCode);
  }

  // 3. Destinatario rechazado
  if (
    code === "EENVELOPE" ||
    command === "RCPT TO" ||
    responseCode === 550 ||
    responseCode === 551 ||
    responseCode === 553
  ) {
    return new ErrorDestinatarioRechazadoSmtp(responseCode);
  }

  // 4. TLS
  if (esErrorTls(code, command)) {
    return new ErrorSmtp("tls", "Fallo al establecer sesion TLS con el servidor SMTP", responseCode);
  }

  // 5. Red / conexion / timeout
  if (
    code === "ECONNECTION" ||
    code === "ETIMEDOUT" ||
    code === "ESOCKET" ||
    code === "ECONNREFUSED" ||
    code === "EHOSTUNREACH" ||
    code === "ENOTFOUND"
  ) {
    return new ErrorSmtp(
      "conexion",
      `Error de conexion con el servidor SMTP (${code})`,
      responseCode,
    );
  }

  const detalle = sanearSecretos(leerTexto(info.message) || "Error SMTP desconocido", secretos);
  return new ErrorSmtp("desconocido", `Error SMTP: ${detalle}`, responseCode);
}
