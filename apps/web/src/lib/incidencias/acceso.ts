import { createHash, timingSafeEqual } from "node:crypto";
import { crearLimitador } from "../auth/limitador";
import { origenDe } from "../auth/origen";

// Autenticacion de la API de incidencias (ADR-0007): token Bearer de servicio, independiente
// de la sesion web. Sin token configurado (o de menos de 32 caracteres) nadie se autentica.
const NOMBRE_VARIABLE = "INCIDENCIAS_API_TOKEN";
const MINIMO_TOKEN = 32;
const MINUTO_MS = 60_000;
const VENTANA_FALLIDOS_MS = 15 * MINUTO_MS;
const MAX_VALIDOS_POR_MINUTO = 60;
const MAX_FALLIDOS_POR_ORIGEN = 10;
const MAX_FALLIDOS_GLOBAL = 100;
const CLAVE_GLOBAL = "global";

interface Limites {
  validos: ReturnType<typeof crearLimitador>;
  fallidosPorOrigen: ReturnType<typeof crearLimitador>;
  fallidosGlobal: ReturnType<typeof crearLimitador>;
}

function crearLimites(): Limites {
  return {
    validos: crearLimitador({ max: MAX_VALIDOS_POR_MINUTO, ventanaMs: MINUTO_MS }),
    fallidosPorOrigen: crearLimitador({
      max: MAX_FALLIDOS_POR_ORIGEN,
      ventanaMs: VENTANA_FALLIDOS_MS,
    }),
    fallidosGlobal: crearLimitador({ max: MAX_FALLIDOS_GLOBAL, ventanaMs: VENTANA_FALLIDOS_MS }),
  };
}

let limites = crearLimites();

function sha256(valor: string): Buffer {
  return createHash("sha256").update(valor).digest();
}

// Compara los hash y no los textos: la longitud del token presentado no se filtra.
function tokenValido(request: Request): boolean {
  const configurado = process.env[NOMBRE_VARIABLE] ?? "";
  if (configurado.length < MINIMO_TOKEN) {
    return false;
  }
  const cabecera = request.headers.get("authorization") ?? "";
  if (!cabecera.startsWith("Bearer ")) {
    return false;
  }
  return timingSafeEqual(sha256(cabecera.slice("Bearer ".length)), sha256(configurado));
}

/**
 * Devuelve null si la peticion puede seguir. Si no, una respuesta sin cuerpo: 401 para un
 * token ausente o incorrecto, 429 si se supera el limite de su grupo.
 */
export function autorizar(request: Request, ahoraMs: number = Date.now()): Response | null {
  if (tokenValido(request)) {
    if (limites.validos.permitir(CLAVE_GLOBAL, ahoraMs)) {
      return null;
    }
    return new Response(null, { status: 429 });
  }

  const origen = origenDe(request);
  if (
    limites.fallidosPorOrigen.bloqueado(origen, ahoraMs) ||
    limites.fallidosGlobal.bloqueado(CLAVE_GLOBAL, ahoraMs)
  ) {
    return new Response(null, { status: 429 });
  }
  limites.fallidosPorOrigen.registrar(origen, ahoraMs);
  limites.fallidosGlobal.registrar(CLAVE_GLOBAL, ahoraMs);
  return new Response(null, { status: 401 });
}

// Solo para pruebas: vacia los contadores en memoria.
export function reiniciarLimitesParaTests(): void {
  limites = crearLimites();
}
