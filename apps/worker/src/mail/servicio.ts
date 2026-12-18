import type { RepositorioEnvios } from "@job-radar/db";
import { leerArchivoCv, leerConfigCorreo, validarArchivoCv, type ConfigCorreo } from "./config.js";
import {
  EnvioDuplicadoError,
  ErrorSmtp,
  PausaMinimaEnviosError,
  TopeDiarioEnviosError,
  traducirErrorSmtp,
} from "./errores.js";
import type { LimitesCandidaturas } from "./limites.js";
import {
  crearTransporteSmtp,
  type OpcionesTransporteSmtp,
  type TransporteSmtp,
} from "./transporte.js";
import { validarSolicitudEnvio, type SolicitudEnvio } from "./validacion.js";

export interface ResultadoEnvio {
  envioId: number;
  estado: "enviado";
  destinatario: string;
  enviadoEn: Date;
}

export interface ServicioCorreo {
  enviar(solicitud: SolicitudEnvio): Promise<ResultadoEnvio>;
  cerrar(): void;
}

export interface OpcionesServicioCorreo {
  config: ConfigCorreo;
  repositorio: RepositorioEnvios;
  limites: LimitesCandidaturas;
  transporte?: TransporteSmtp;
  ahora?: () => Date;
}

export interface OpcionesInicioServicioCorreo {
  env: Readonly<Record<string, string | undefined>>;
  repositorio: RepositorioEnvios;
  limites: LimitesCandidaturas;
  ahora?: () => Date;
  opcionesTransporte?: OpcionesTransporteSmtp;
}

/**
 * Servicio de envio de candidaturas uno a uno por SMTP.
 * Aplica comprobacion de duplicados, tope diario y pausa minima de forma atomica
 * en la base de datos antes de enviar, adjunta el CV fijo de `JOB_RADAR_CV_PATH`
 * y traduce cualquier fallo SMTP sin exponer credenciales.
 */
export function crearServicioCorreo({
  config,
  repositorio,
  limites,
  transporte = crearTransporteSmtp(config),
  ahora = () => new Date(),
}: OpcionesServicioCorreo): ServicioCorreo {
  return {
    async enviar(solicitudCruda: SolicitudEnvio): Promise<ResultadoEnvio> {
      const solicitud = validarSolicitudEnvio(solicitudCruda);
      const adjuntoCv = await leerArchivoCv(config.cvPath);
      const instanteReserva = ahora();

      const reserva = await repositorio.reservarEnvio({
        destino: solicitud.destino,
        destinatario: solicitud.destinatario,
        origenDestinatario: solicitud.origenDestinatario,
        asunto: solicitud.asunto,
        aprobadoEn: solicitud.aprobadoEn,
        ahora: instanteReserva,
        maxEnviosDia: limites.maxEnviosDia,
        pausaMinimaMinutos: limites.pausaMinimaMinutos,
      });

      if (reserva.estado === "duplicado") {
        throw new EnvioDuplicadoError(reserva.envioId, reserva.estadoActual);
      }
      if (reserva.estado === "en_curso") {
        throw new EnvioDuplicadoError(reserva.envioId, "pendiente");
      }
      if (reserva.estado === "tope_diario") {
        throw new TopeDiarioEnviosError(reserva.envioId, reserva.enviadosHoy, reserva.maximo);
      }
      if (reserva.estado === "pausa_minima") {
        const disponibleEn = new Date(
          reserva.ultimaActividad.getTime() + reserva.pausaMinimaMinutos * 60_000,
        );
        throw new PausaMinimaEnviosError(
          reserva.envioId,
          reserva.pausaMinimaMinutos,
          disponibleEn,
        );
      }

      try {
        await transporte.enviar({
          from: config.from,
          to: solicitud.destinatario,
          subject: solicitud.asunto,
          text: solicitud.cuerpo,
          adjuntoCv,
        });
      } catch (error) {
        const errorSmtp = error instanceof ErrorSmtp ? error : traducirErrorSmtp(error, config);
        await repositorio.marcarFallido(reserva.envioId, errorSmtp.message);
        throw errorSmtp;
      }

      const enviadoEn = ahora();
      await repositorio.marcarEnviado(reserva.envioId, enviadoEn);
      return {
        envioId: reserva.envioId,
        estado: "enviado",
        destinatario: solicitud.destinatario,
        enviadoEn,
      };
    },

    cerrar(): void {
      transporte.cerrar();
    },
  };
}

/**
 * Valida la configuracion SMTP y la existencia del CV al arrancar antes de devolver el servicio.
 */
export async function iniciarServicioCorreo({
  env,
  repositorio,
  limites,
  ahora,
  opcionesTransporte,
}: OpcionesInicioServicioCorreo): Promise<ServicioCorreo> {
  const config = leerConfigCorreo(env);
  await validarArchivoCv(config.cvPath);
  const transporte = crearTransporteSmtp(config, opcionesTransporte);
  return crearServicioCorreo({
    config,
    repositorio,
    limites,
    transporte,
    ahora,
  });
}
