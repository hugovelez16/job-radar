// Gestor del flujo de candidatura por correo con aprobacion en Telegram (ADR-0004):
// preparar el borrador, enviarlo, editarlo o descartarlo.
//
// Seguridad:
// - El destinatario sale solo de extraerCorreoContacto sobre el texto de la oferta, tanto al
//   preparar como al enviar. El modelo no lo recibe ni lo devuelve.
// - Enviar exige el boton del propietario; el tope diario, la pausa minima y los duplicados
//   los aplica el servicio de correo.
// - Cada boton Enviar lleva la version del borrador. Cada intento de envio consume la version
//   (un solo UPDATE): un boton de un intento anterior no envia nada. Tras un fallo, una
//   edicion o un envio cortado el borrador se reemite con botones nuevos.
// - El texto mostrado al chat ante un fallo de envio es fijo por tipo de error: nunca se
//   reenvia el mensaje de la excepcion, que podria arrastrar datos de configuracion.

import type { Borrador, DatosBorrador, EstadoAccion, OfertaParaCandidatura } from "@job-radar/db";
import {
  datosBotonCandidatura,
  type AccionesCandidatura,
  type ResultadoTextoCandidatura,
} from "../bot/callbacks.js";
import type { BotonTelegram, ClienteTelegram } from "../bot/telegram.js";
import {
  EnvioDuplicadoError,
  ErrorSmtp,
  ErrorValidacionCorreo,
  PausaMinimaEnviosError,
  TopeDiarioEnviosError,
  type CodigoErrorSmtp,
} from "../mail/errores.js";
import type { ServicioCorreo } from "../mail/servicio.js";
import { extraerCorreoContacto } from "./contacto.js";
import {
  MAX_LONGITUD_CUERPO_CARTA,
  type EntradaRedactor,
  type RazonErrorRedaccion,
  type ResultadoRedaccion,
  sinFormatoInvisible,
} from "./redactor.js";

// Funciones de datos sin la conexion: en arranque.ts se enlazan a la BD.
export interface DatosCandidaturas {
  obtenerOfertaParaCandidatura(ofertaId: number): Promise<OfertaParaCandidatura | null>;
  guardarBorrador(datos: DatosBorrador): Promise<Borrador | null>;
  obtenerBorrador(ofertaId: number): Promise<Borrador | null>;
  fijarMensajeBorrador(ofertaId: number, mensajeId: number): Promise<void>;
  actualizarCuerpoBorrador(ofertaId: number, cuerpo: string): Promise<boolean>;
  marcarEsperandoEdicion(ofertaId: number): Promise<boolean>;
  obtenerBorradorEsperandoEdicion(): Promise<Borrador | null>;
  descartarBorrador(ofertaId: number): Promise<boolean>;
  marcarBorradorEnviado(ofertaId: number): Promise<boolean>;
  actualizarEstadoOferta(ofertaId: number, estado: EstadoAccion): Promise<boolean>;
  consumirVersionBorrador(ofertaId: number, version: number): Promise<Borrador | null>;
  renovarVersionBorrador(ofertaId: number): Promise<Borrador | null>;
}

export interface DepsGestorCandidaturas {
  cliente: Pick<ClienteTelegram, "enviarMensaje" | "quitarBotones">;
  chatId: string;
  datos: DatosCandidaturas;
  servicioCorreo: Pick<ServicioCorreo, "enviar">;
  redactor: (entrada: EntradaRedactor) => Promise<ResultadoRedaccion>;
  cvTexto: string;
  perfilYaml: string;
  ahora?: () => Date;
  // Solo recibe el nombre del tipo de error inesperado, nunca su mensaje.
  log?: { error(mensaje: string): void };
}

const TEXTO_RAZON_REDACCION: Record<RazonErrorRedaccion, string> = {
  tope_diario: "Tope diario de llamadas alcanzado; prueba manana",
  timeout: "El redactor tardo demasiado; reintenta",
  fallo_ejecucion: "No se pudo ejecutar el redactor",
  error_api: "El servicio del redactor devolvio un error",
  salida_invalida: "El redactor devolvio un borrador no valido; reintenta",
};

const TEXTO_ERROR_SMTP: Record<CodigoErrorSmtp, string> = {
  autenticacion: "El servidor de correo rechazo la autenticacion",
  destinatario_rechazado: "El servidor de correo rechazo al destinatario",
  limite_proveedor: "El proveedor de correo alcanzo su limite de envio",
  conexion: "No se pudo conectar con el servidor de correo",
  tls: "Fallo la sesion segura con el servidor de correo",
  desconocido: "Error desconocido del servidor de correo",
};

function formatearBorrador(borrador: Borrador): string {
  return [
    "Borrador de candidatura",
    `Para: ${borrador.destinatario}`,
    `Asunto: ${borrador.asunto}`,
    "Adjunto: CV",
    "",
    borrador.cuerpo,
  ].join("\n");
}

function botonesBorrador(borrador: Borrador): BotonTelegram[] {
  return [
    {
      texto: "Enviar",
      datos: datosBotonCandidatura(borrador.ofertaId, "enviar", borrador.version),
    },
    { texto: "Editar", datos: datosBotonCandidatura(borrador.ofertaId, "editar") },
    { texto: "Descartar", datos: datosBotonCandidatura(borrador.ofertaId, "descartar") },
  ];
}

function textoFalloEnvio(error: unknown, destinatario: string): string {
  if (error instanceof TopeDiarioEnviosError) {
    return `Tope diario de envios alcanzado (${error.enviadosHoy}/${error.maximo}). El borrador sigue pendiente.`;
  }
  if (error instanceof PausaMinimaEnviosError) {
    return `Pausa minima entre envios no cumplida (${error.pausaMinimaMinutos} min). Disponible desde ${error.disponibleEn.toISOString()}. El borrador sigue pendiente.`;
  }
  if (error instanceof EnvioDuplicadoError) {
    return `Ya existe un envio a ${destinatario} para esta oferta (estado: ${error.estadoActual}). No se envia de nuevo. El borrador sigue pendiente.`;
  }
  if (error instanceof ErrorSmtp) {
    return `No se envio: ${TEXTO_ERROR_SMTP[error.codigo]}. El borrador sigue pendiente.`;
  }
  if (error instanceof ErrorValidacionCorreo) {
    return "No se envio: el borrador no cumple las reglas de validacion del correo. El borrador sigue pendiente.";
  }
  return "No se envio por un fallo inesperado. El borrador sigue pendiente. Comprueba la carpeta de enviados antes de volver a pulsar Enviar.";
}

export function crearGestorCandidaturas(deps: DepsGestorCandidaturas): AccionesCandidatura {
  const { cliente, chatId, datos, servicioCorreo, redactor, cvTexto, perfilYaml } = deps;
  const ahora = deps.ahora ?? (() => new Date());
  const log = deps.log ?? { error: (mensaje: string) => console.error(mensaje) };
  // Bloqueo en proceso: una segunda pulsacion de Enviar (o de Preparar) mientras la primera
  // sigue en curso no hace nada.
  const enviando = new Set<number>();
  const preparando = new Set<number>();

  const registrarFallo = (contexto: string, error: unknown): void => {
    log.error(`[ERROR] Candidaturas: ${contexto}: ${error instanceof Error ? error.name : "Error"}`);
  };

  // Un fallo al quitar botones no debe interrumpir el flujo.
  const quitarBotonesSeguro = async (mensajeId: number | null): Promise<void> => {
    if (mensajeId === null) {
      return;
    }
    try {
      await cliente.quitarBotones(chatId, mensajeId);
    } catch (error) {
      registrarFallo("no se pudieron quitar los botones", error);
    }
  };

  const avisar = async (texto: string, botones?: BotonTelegram[]): Promise<number | undefined> => {
    try {
      return await cliente.enviarMensaje(chatId, texto, botones);
    } catch (error) {
      registrarFallo("no se pudo enviar el mensaje a Telegram", error);
      return undefined;
    }
  };

  // Sube la version del borrador (invalida los Enviar emitidos) y lo vuelve a mostrar con
  // botones nuevos. No lanza: un fallo aqui no cambia el resultado del flujo que lo llama.
  const reemitir = async (ofertaId: number): Promise<void> => {
    try {
      const renovado = await datos.renovarVersionBorrador(ofertaId);
      if (renovado === null) {
        return;
      }
      // Primero el mensaje nuevo: si Telegram falla, el anterior conserva sus botones.
      const mensajeAnterior = renovado.mensajeId;
      const mensajeId = await avisar(formatearBorrador(renovado), botonesBorrador(renovado));
      if (mensajeId === undefined) {
        return;
      }
      await quitarBotonesSeguro(mensajeAnterior);
      await datos.fijarMensajeBorrador(ofertaId, mensajeId);
    } catch (error) {
      registrarFallo("no se pudo reemitir el borrador", error);
    }
  };

  async function preparar(ofertaId: number): Promise<string> {
    if (preparando.has(ofertaId)) {
      return "Ya se esta preparando este borrador";
    }
    preparando.add(ofertaId);
    try {
      const oferta = await datos.obtenerOfertaParaCandidatura(ofertaId);
      if (oferta === null) {
        return "Oferta no encontrada";
      }
      // El destinatario sale solo del texto de la oferta.
      const correo = extraerCorreoContacto(oferta.texto);
      if (correo === null) {
        return "La oferta no publica un unico correo de contacto";
      }
      const existente = await datos.obtenerBorrador(ofertaId);
      if (existente?.estado === "enviado") {
        return "La candidatura de esta oferta ya se envio";
      }

      const carta = await redactor({
        titulo: oferta.titulo,
        empresa: oferta.empresa,
        texto: oferta.texto,
        perfilYaml,
        cvTexto,
      });
      if (carta.estado !== "ok") {
        return TEXTO_RAZON_REDACCION[carta.razon];
      }

      // El borrador pendiente anterior pierde los botones: Enviar desde un mensaje viejo
      // no debe enviar el borrador nuevo.
      if (existente?.estado === "pendiente") {
        await quitarBotonesSeguro(existente.mensajeId);
      }

      const borrador = await datos.guardarBorrador({
        ofertaId,
        destinatario: correo,
        asunto: carta.asunto,
        cuerpo: carta.cuerpo,
      });
      if (borrador === null) {
        return "La candidatura de esta oferta ya se envio";
      }

      const mensajeId = await cliente.enviarMensaje(
        chatId,
        formatearBorrador(borrador),
        botonesBorrador(borrador),
      );
      if (mensajeId !== undefined) {
        await datos.fijarMensajeBorrador(ofertaId, mensajeId);
      }
      return "Borrador preparado";
    } catch (error) {
      registrarFallo("no se pudo preparar el borrador", error);
      return "No se pudo preparar el borrador";
    } finally {
      preparando.delete(ofertaId);
    }
  }

  async function enviar(ofertaId: number, version: number): Promise<string> {
    if (enviando.has(ofertaId)) {
      return "Envio en curso";
    }
    enviando.add(ofertaId);
    try {
      // Instante de la pulsacion: es la aprobacion del propietario.
      const aprobadoEn = ahora();

      const existente = await datos.obtenerBorrador(ofertaId);
      if (existente === null) {
        return "No hay borrador para esta oferta";
      }
      if (existente.estado !== "pendiente") {
        return "El borrador ya no esta pendiente";
      }

      // Cada intento consume la version del boton antes de cualquier comprobacion posterior:
      // un fallo despues deja el boton consumido. La fila devuelta es la vigente: su cuerpo,
      // su asunto y su destinatario son los que se envian.
      const borrador = await datos.consumirVersionBorrador(ofertaId, version);
      if (borrador === null) {
        await avisar(
          "No se envio: ese boton es de un intento anterior del borrador. Comprueba la carpeta de enviados antes de volver a pulsar Enviar. Despues revisa el borrador en el mensaje nuevo.",
        );
        await reemitir(ofertaId);
        return "No se envio: boton de un intento anterior";
      }

      // Se vuelve a extraer el correo de la oferta: debe coincidir con el de la fila consumida.
      const oferta = await datos.obtenerOfertaParaCandidatura(ofertaId);
      const correo = oferta === null ? null : extraerCorreoContacto(oferta.texto);
      if (correo === null || correo !== borrador.destinatario) {
        await avisar(
          "No se envio: el correo de contacto de la oferta ya no coincide con el del borrador. Descarta el borrador y prepara uno nuevo.",
        );
        return "El correo de la oferta cambio; no se envio";
      }

      try {
        await servicioCorreo.enviar({
          destino: { tipo: "oferta", ofertaId },
          destinatario: correo,
          origenDestinatario: "oferta",
          asunto: borrador.asunto,
          cuerpo: borrador.cuerpo,
          aprobadoEn,
        });
      } catch (error) {
        if (
          !(error instanceof TopeDiarioEnviosError) &&
          !(error instanceof PausaMinimaEnviosError) &&
          !(error instanceof EnvioDuplicadoError) &&
          !(error instanceof ErrorSmtp) &&
          !(error instanceof ErrorValidacionCorreo)
        ) {
          registrarFallo("fallo inesperado del servicio de correo", error);
        }
        const texto = textoFalloEnvio(error, correo);
        await avisar(texto);
        await reemitir(ofertaId);
        return texto;
      }

      // El correo ya salio: un fallo posterior no debe provocar un segundo envio.
      try {
        await datos.marcarBorradorEnviado(ofertaId);
        await datos.actualizarEstadoOferta(ofertaId, "aplicada");
      } catch (error) {
        registrarFallo("no se pudo registrar el envio en la oferta", error);
      }
      await quitarBotonesSeguro(borrador.mensajeId);
      await avisar(`Candidatura enviada\nPara: ${correo}\nAsunto: ${borrador.asunto}`);
      return "Candidatura enviada";
    } catch (error) {
      registrarFallo("no se pudo enviar la candidatura", error);
      return "No se pudo enviar la candidatura";
    } finally {
      enviando.delete(ofertaId);
    }
  }

  async function editar(ofertaId: number): Promise<string> {
    try {
      const marcado = await datos.marcarEsperandoEdicion(ofertaId);
      if (!marcado) {
        return "No hay un borrador pendiente que editar";
      }
      await cliente.enviarMensaje(
        chatId,
        `Escribe el nuevo cuerpo del correo en un solo mensaje (maximo ${MAX_LONGITUD_CUERPO_CARTA} caracteres). El asunto no cambia.`,
      );
      return "Escribe el nuevo cuerpo";
    } catch (error) {
      registrarFallo("no se pudo iniciar la edicion", error);
      return "No se pudo iniciar la edicion";
    }
  }

  async function descartar(ofertaId: number): Promise<string> {
    try {
      const borrador = await datos.obtenerBorrador(ofertaId);
      const descartado = await datos.descartarBorrador(ofertaId);
      if (!descartado) {
        return "No hay un borrador pendiente que descartar";
      }
      await quitarBotonesSeguro(borrador?.mensajeId ?? null);
      return "Borrador descartado";
    } catch (error) {
      registrarFallo("no se pudo descartar el borrador", error);
      return "No se pudo descartar el borrador";
    }
  }

  async function recibirTexto(texto: string): Promise<ResultadoTextoCandidatura> {
    let pendiente: Borrador | null;
    try {
      pendiente = await datos.obtenerBorradorEsperandoEdicion();
    } catch (error) {
      registrarFallo("no se pudo consultar la edicion pendiente", error);
      return "sin_edicion";
    }
    if (pendiente === null) {
      return "sin_edicion";
    }

    const cuerpo = texto.trim();
    if (cuerpo.length === 0 || cuerpo.length > MAX_LONGITUD_CUERPO_CARTA) {
      await avisar(
        `El cuerpo debe tener entre 1 y ${MAX_LONGITUD_CUERPO_CARTA} caracteres. Envia otro texto; el borrador no ha cambiado.`,
      );
      return "rechazado";
    }
    if (!sinFormatoInvisible(cuerpo)) {
      await avisar(
        "El cuerpo contiene caracteres de formato invisibles no permitidos. Envia otro texto; el borrador no ha cambiado.",
      );
      return "rechazado";
    }

    try {
      const aplicado = await datos.actualizarCuerpoBorrador(pendiente.ofertaId, cuerpo);
      if (!aplicado) {
        return "sin_edicion";
      }
      const actualizado = await datos.obtenerBorrador(pendiente.ofertaId);
      if (actualizado === null) {
        return "sin_edicion";
      }
      // El borrador anterior pierde los botones: el nuevo mensaje es el vigente.
      await quitarBotonesSeguro(pendiente.mensajeId);
      const mensajeId = await cliente.enviarMensaje(
        chatId,
        formatearBorrador(actualizado),
        botonesBorrador(actualizado),
      );
      if (mensajeId !== undefined) {
        await datos.fijarMensajeBorrador(pendiente.ofertaId, mensajeId);
      }
      return "aplicado";
    } catch (error) {
      registrarFallo("no se pudo aplicar la edicion", error);
      return "rechazado";
    }
  }

  return { preparar, enviar, editar, descartar, recibirTexto };
}
