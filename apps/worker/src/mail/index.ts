export {
  MAX_BYTES_CV,
  PUERTO_SMTP_POR_DEFECTO,
  leerArchivoCv,
  leerConfigCorreo,
  validarArchivoCv,
  type ArchivoCv,
  type ConfigCorreo,
} from "./config.js";
export {
  EnvioDuplicadoError,
  ErrorAutenticacionSmtp,
  ErrorDestinatarioRechazadoSmtp,
  ErrorLimiteProveedorSmtp,
  ErrorSmtp,
  ErrorValidacionCorreo,
  PausaMinimaEnviosError,
  TopeDiarioEnviosError,
  sanearSecretos,
  traducirErrorSmtp,
  type CodigoErrorSmtp,
  type SecretosCorreo,
} from "./errores.js";
export {
  cargarLimitesCandidaturas,
  leerLimitesCandidaturas,
  type LimitesCandidaturas,
} from "./limites.js";
export {
  crearServicioCorreo,
  iniciarServicioCorreo,
  type OpcionesInicioServicioCorreo,
  type OpcionesServicioCorreo,
  type ResultadoEnvio,
  type ServicioCorreo,
} from "./servicio.js";
export {
  crearTransporteSmtp,
  type MensajeSmtp,
  type OpcionesTransporteSmtp,
  type TransporteSmtp,
} from "./transporte.js";
export {
  MAX_LONGITUD_ASUNTO,
  MAX_LONGITUD_CORREO,
  MAX_LONGITUD_CUERPO,
  MAX_LONGITUD_LOCAL_CORREO,
  normalizarDestinatario,
  validarAsunto,
  validarCorreoElectronico,
  validarCuerpo,
  validarSolicitudEnvio,
  type SolicitudEnvio,
} from "./validacion.js";
