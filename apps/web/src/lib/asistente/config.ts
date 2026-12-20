// Configuracion del asistente en la web (ADR-0006). Lee solo variables de entorno; el secreto
// nunca se devuelve ni sale del servidor.

type Entorno = Record<string, string | undefined>;

const LONGITUD_MINIMA_SECRETO = 32;
const PUERTO_POR_DEFECTO = "8081";

export function asistenteActivo(env: Entorno = process.env): boolean {
  return (
    env.ASISTENTE_ACTIVO === "1" &&
    (env.ASISTENTE_SECRETO_INTERNO ?? "").length >= LONGITUD_MINIMA_SECRETO
  );
}

export function urlInternaWorker(env: Entorno = process.env): string {
  const url = env.ASISTENTE_URL_INTERNA;
  if (url !== undefined && url !== "") {
    return url;
  }
  const puerto = env.ASISTENTE_PUERTO;
  return `http://worker:${puerto !== undefined && puerto !== "" ? puerto : PUERTO_POR_DEFECTO}`;
}
