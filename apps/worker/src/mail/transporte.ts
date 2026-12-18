import nodemailer from "nodemailer";
import type { ArchivoCv, ConfigCorreo } from "./config.js";
import { traducirErrorSmtp } from "./errores.js";

export interface MensajeSmtp {
  from: string;
  to: string;
  subject: string;
  text: string;
  adjuntoCv: ArchivoCv;
}

export interface TransporteSmtp {
  enviar(mensaje: MensajeSmtp): Promise<void>;
  cerrar(): void;
}

/**
 * Crea un transporte SMTP de solo envio con nodemailer.
 * Exige TLS siempre (puerto 465 con TLS directo o STARTTLS obligatorio en otros puertos).
 */
export function crearTransporteSmtp(config: ConfigCorreo): TransporteSmtp {
  const transporter = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.port === 465,
    requireTLS: config.port !== 465,
    auth: {
      user: config.user,
      pass: config.pass,
    },
    tls: {
      minVersion: "TLSv1.2",
      rejectUnauthorized: true,
    },
    disableFileAccess: true,
    disableUrlAccess: true,
    logger: false,
    debug: false,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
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
