import { createServer, type Server, type Socket } from "node:net";
import nodemailer from "nodemailer";
import type { ConfigCorreo } from "../../src/mail/config.js";
import { traducirErrorSmtp } from "../../src/mail/errores.js";
import type { MensajeSmtp, TransporteSmtp } from "../../src/mail/transporte.js";

export type ModoSmtpFalso =
  | { tipo: "ok" }
  | { tipo: "errorAuth"; incluirEcoCredenciales?: boolean }
  | { tipo: "destinatarioRechazado"; codigo?: number; texto?: string }
  | { tipo: "limiteProveedor"; codigo?: number; texto?: string; fase?: "MAIL" | "RCPT" | "DATA" }
  | { tipo: "cerrarAlConectar" };

export interface MensajeRecibidoSmtp {
  auth: { usuario: string; contrasena: string } | null;
  mailFrom: string;
  rcptTo: string[];
  rawMessage: string;
}

export interface OpcionesSmtpFalso {
  modo?: ModoSmtpFalso;
  anunciarStarttls?: boolean;
}

export interface ServidorSmtpFalso {
  puerto(): number;
  mensajesRecibidos(): MensajeRecibidoSmtp[];
  intentosAuth(): Array<{ usuario: string; contrasena: string }>;
  totalConexiones(): number;
  definirModo(modo: ModoSmtpFalso): void;
  cerrar(): Promise<void>;
}

function decodificarAuthPlain(payloadBase64: string): { usuario: string; contrasena: string } {
  const bruto = Buffer.from(payloadBase64.trim(), "base64").toString("utf8");
  const partes = bruto.split("\0");
  // Formato RFC 4616: [authzid]\0authcid\0passwd
  if (partes.length >= 3) {
    return { usuario: partes[1] ?? "", contrasena: partes[2] ?? "" };
  }
  return { usuario: partes[0] ?? "", contrasena: partes[1] ?? "" };
}

/**
 * Servidor SMTP simulado sobre `node:net` en `127.0.0.1` puerto efimero.
 * Solo para tests; nunca se usa en produccion.
 */
export async function iniciarSmtpFalso(
  opciones: OpcionesSmtpFalso = {},
): Promise<ServidorSmtpFalso> {
  let modoActual: ModoSmtpFalso = opciones.modo ?? { tipo: "ok" };
  const anunciarStarttls = opciones.anunciarStarttls ?? false;
  const mensajes: MensajeRecibidoSmtp[] = [];
  const auths: Array<{ usuario: string; contrasena: string }> = [];
  const socketsActivos = new Set<Socket>();
  let conexiones = 0;

  const servidor: Server = createServer((socket) => {
    conexiones += 1;
    socketsActivos.add(socket);
    socket.on("close", () => socketsActivos.delete(socket));

    if (modoActual.tipo === "cerrarAlConectar") {
      socket.destroy();
      return;
    }

    let buffer = "";
    let enDatos = false;
    let lineasDatos: string[] = [];
    let authActual: { usuario: string; contrasena: string } | null = null;
    let mailFrom = "";
    let rcptTo: string[] = [];
    let esperandoAuthPlain = false;
    let esperandoAuthLoginUsuario = false;
    let esperandoAuthLoginPass = false;
    let usuarioLoginTmp = "";

    const escribir = (linea: string): void => {
      if (!socket.destroyed) {
        socket.write(`${linea}\r\n`);
      }
    };

    escribir("220 smtp-falso.invalid ESMTP Listo");

    const procesarLinea = (linea: string): void => {
      if (enDatos) {
        if (linea === ".") {
          enDatos = false;
          const rawMessage = lineasDatos
            .map((l) => (l.startsWith("..") ? l.slice(1) : l))
            .join("\r\n");
          lineasDatos = [];
          if (modoActual.tipo === "limiteProveedor" && modoActual.fase === "DATA") {
            const codigo = modoActual.codigo ?? 550;
            const texto = modoActual.texto ?? "5.4.5 Daily user sending limit exceeded";
            escribir(`${codigo} ${texto}`);
            return;
          }
          mensajes.push({
            auth: authActual,
            mailFrom,
            rcptTo: [...rcptTo],
            rawMessage,
          });
          escribir("250 2.0.0 OK encolado");
          return;
        }
        lineasDatos.push(linea);
        return;
      }

      if (esperandoAuthPlain) {
        esperandoAuthPlain = false;
        const cred = decodificarAuthPlain(linea);
        auths.push(cred);
        if (modoActual.tipo === "errorAuth") {
          const eco = modoActual.incluirEcoCredenciales
            ? ` usuario=${cred.usuario} pass=${cred.contrasena}`
            : "";
          escribir(`535 5.7.8 Credenciales invalidas${eco}`);
          return;
        }
        authActual = cred;
        escribir("235 2.7.0 Autenticacion correcta");
        return;
      }

      if (esperandoAuthLoginUsuario) {
        esperandoAuthLoginUsuario = false;
        esperandoAuthLoginPass = true;
        usuarioLoginTmp = Buffer.from(linea.trim(), "base64").toString("utf8");
        escribir("334 UGFzc3dvcmQ6");
        return;
      }

      if (esperandoAuthLoginPass) {
        esperandoAuthLoginPass = false;
        const contrasena = Buffer.from(linea.trim(), "base64").toString("utf8");
        const cred = { usuario: usuarioLoginTmp, contrasena };
        auths.push(cred);
        if (modoActual.tipo === "errorAuth") {
          const eco = modoActual.incluirEcoCredenciales
            ? ` usuario=${cred.usuario} pass=${cred.contrasena}`
            : "";
          escribir(`535 5.7.8 Credenciales invalidas${eco}`);
          return;
        }
        authActual = cred;
        escribir("235 2.7.0 Autenticacion correcta");
        return;
      }

      const comandoUpper = linea.toUpperCase();
      if (comandoUpper.startsWith("EHLO")) {
        escribir("250-smtp-falso.invalid");
        if (anunciarStarttls) {
          escribir("250-STARTTLS");
        }
        escribir("250-AUTH PLAIN LOGIN");
        escribir("250 OK");
        return;
      }
      if (comandoUpper.startsWith("HELO")) {
        escribir("250 smtp-falso.invalid");
        return;
      }
      if (comandoUpper.startsWith("AUTH PLAIN")) {
        const resto = linea.slice("AUTH PLAIN".length).trim();
        if (resto === "") {
          esperandoAuthPlain = true;
          escribir("334 ");
          return;
        }
        const cred = decodificarAuthPlain(resto);
        auths.push(cred);
        if (modoActual.tipo === "errorAuth") {
          const eco = modoActual.incluirEcoCredenciales
            ? ` usuario=${cred.usuario} pass=${cred.contrasena}`
            : "";
          escribir(`535 5.7.8 Credenciales invalidas${eco}`);
          return;
        }
        authActual = cred;
        escribir("235 2.7.0 Autenticacion correcta");
        return;
      }
      if (comandoUpper === "AUTH LOGIN") {
        esperandoAuthLoginUsuario = true;
        escribir("334 VXNlcm5hbWU6");
        return;
      }
      if (comandoUpper.startsWith("MAIL FROM:")) {
        if (modoActual.tipo === "limiteProveedor" && modoActual.fase === "MAIL") {
          const codigo = modoActual.codigo ?? 421;
          const texto = modoActual.texto ?? "4.7.0 Rate limit exceeded";
          escribir(`${codigo} ${texto}`);
          return;
        }
        mailFrom = linea.slice("MAIL FROM:".length).trim().replace(/^<|>$/g, "");
        rcptTo = [];
        escribir("250 2.1.0 Remitente OK");
        return;
      }
      if (comandoUpper.startsWith("RCPT TO:")) {
        if (modoActual.tipo === "destinatarioRechazado") {
          const codigo = modoActual.codigo ?? 550;
          const texto = modoActual.texto ?? "5.1.1 User unknown";
          escribir(`${codigo} ${texto}`);
          return;
        }
        if (
          modoActual.tipo === "limiteProveedor" &&
          (modoActual.fase === undefined || modoActual.fase === "RCPT")
        ) {
          const codigo = modoActual.codigo ?? 450;
          const texto = modoActual.texto ?? "4.7.1 Daily user sending limit exceeded";
          escribir(`${codigo} ${texto}`);
          return;
        }
        rcptTo.push(linea.slice("RCPT TO:".length).trim().replace(/^<|>$/g, ""));
        escribir("250 2.1.5 Destinatario OK");
        return;
      }
      if (comandoUpper === "DATA") {
        enDatos = true;
        lineasDatos = [];
        escribir("354 Envie datos y termine con <CRLF>.<CRLF>");
        return;
      }
      if (comandoUpper === "RSET") {
        mailFrom = "";
        rcptTo = [];
        escribir("250 2.0.0 Reiniciado");
        return;
      }
      if (comandoUpper === "NOOP") {
        escribir("250 2.0.0 OK");
        return;
      }
      if (comandoUpper === "QUIT") {
        escribir("221 2.0.0 Adios");
        socket.end();
        return;
      }
      escribir("502 5.5.1 Comando no implementado");
    };

    socket.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      for (;;) {
        const idx = buffer.indexOf("\r\n");
        if (idx === -1) {
          break;
        }
        const linea = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        procesarLinea(linea);
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    servidor.once("error", reject);
    servidor.listen(0, "127.0.0.1", () => {
      servidor.off("error", reject);
      resolve();
    });
  });

  const direccion = servidor.address();
  if (!direccion || typeof direccion === "string") {
    throw new Error("[ERROR] No se pudo obtener el puerto del SMTP falso");
  }
  const puertoAsignado = direccion.port;

  return {
    puerto: () => puertoAsignado,
    mensajesRecibidos: () => [...mensajes],
    intentosAuth: () => [...auths],
    totalConexiones: () => conexiones,
    definirModo: (modo) => {
      modoActual = modo;
    },
    cerrar: async () => {
      for (const s of socketsActivos) {
        s.destroy();
      }
      await new Promise<void>((resolve) => {
        servidor.close(() => resolve());
      });
    },
  };
}

/**
 * Transporte SMTP sin TLS exclusivo para tests contra el servidor simulado en loopback.
 */
export function crearTransporteSmtpPrueba(config: ConfigCorreo): TransporteSmtp {
  const transporter = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: false,
    ignoreTLS: true,
    disableFileAccess: true,
    disableUrlAccess: true,
    auth: {
      user: config.user,
      pass: config.pass,
    },
    logger: false,
    debug: false,
  });

  return {
    async enviar(mensaje: MensajeSmtp): Promise<void> {
      try {
        await transporter.sendMail({
          from: mensaje.from,
          to: mensaje.to,
          subject: mensaje.subject,
          text: mensaje.text,
          attachments: [
            {
              filename: mensaje.adjuntoCv.nombre,
              content: mensaje.adjuntoCv.contenido,
              contentType: "application/pdf",
            },
          ],
        });
      } catch (error) {
        throw traducirErrorSmtp(error, config);
      }
    },
    cerrar(): void {
      transporter.close();
    },
  };
}
