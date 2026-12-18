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

export interface OpcionesTransporteSmtp {
  /**
   * Solo para tests contra un servidor SMTP simulado en loopback (`127.0.0.1`, `::1` o `localhost`).
   * Rechaza cualquier otro host.
   */
  permitirSinTlsSoloPruebas?: boolean;
}

export interface TransporteSmtp {
  enviar(mensaje: MensajeSmtp): Promise<void>;
  cerrar(): void;
}

const HOSTS_LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);

/**
 * Crea un transporte SMTP de solo envio con nodemailer.
 * En produccion exige TLS (puerto 465 con TLS directo o STARTTLS obligatorio en otros puertos).
 */
export function crearTransporteSmtp(
  config: ConfigCorreo,
  opciones: OpcionesTransporteSmtp = {},
): TransporteSmtp {
  const sinTls = opciones.permitirSinTlsSoloPruebas === true;
  if (sinTls && !HOSTS_LOOPBACK.has(config.host)) {
    throw new Error(
      "[ERROR] permitirSinTlsSoloPruebas solo se permite con un host loopback en tests",
    );
  }

  const transporter = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: sinTls ? false : config.port === 465,
    requireTLS: !sinTls && config.port !== 465,
    ignoreTLS: sinTls,
    auth: {
      user: config.user,
      pass: config.pass,
    },
    tls: {
      minVersion: "TLSv1.2",
      rejectUnauthorized: true,
    },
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
