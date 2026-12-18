import { crearLimitador } from "./limitador";
import { firmarSesion, verificarSesion } from "./sesion";
import { verificarTotp } from "./totp";

export const NOMBRE_COOKIE = "sesion";
export const DURACION_SESION_SEG = 12 * 60 * 60;

const MAX_FALLOS = 5;
const VENTANA_FALLOS_MS = 15 * 60 * 1_000;
// Limite global de fallos, independiente del origen (un atacante puede rotar origenes).
const MAX_FALLOS_GLOBAL = 20;
const CLAVE_GLOBAL = "global";
const MIN_LARGO_COOKIE_SECRET = 32;
const MIN_LARGO_TOTP_SECRET = 16;

export interface ConfigAcceso {
  totpSecret: string;
  cookieSecret: string;
  ahora?: () => number;
}

export type ResultadoInicio = { ok: true; cookie: string; maxAgeSeg: number } | { ok: false };

export function crearAcceso(config: ConfigAcceso) {
  const ahora = config.ahora ?? Date.now;
  const limitador = crearLimitador({ max: MAX_FALLOS, ventanaMs: VENTANA_FALLOS_MS });
  const limitadorGlobal = crearLimitador({ max: MAX_FALLOS_GLOBAL, ventanaMs: VENTANA_FALLOS_MS });
  let ultimoPaso: number | null = null;

  return {
    // El fallo es siempre el mismo valor, sin distinguir el motivo.
    iniciarSesion(codigo: string, origen: string): ResultadoInicio {
      const instante = ahora();
      if (!limitador.permitir(origen, instante)) {
        return { ok: false };
      }
      if (limitadorGlobal.bloqueado(CLAVE_GLOBAL, instante)) {
        return { ok: false };
      }
      const resultado = verificarTotp(config.totpSecret, codigo, instante, ultimoPaso);
      if (!resultado.ok) {
        limitadorGlobal.registrar(CLAVE_GLOBAL, instante);
        return { ok: false };
      }
      ultimoPaso = resultado.paso;
      limitador.exito(origen);
      return {
        ok: true,
        cookie: firmarSesion(config.cookieSecret, instante, DURACION_SESION_SEG * 1_000),
        maxAgeSeg: DURACION_SESION_SEG,
      };
    },

    estaAutenticado(cookie: string | undefined): boolean {
      return verificarSesion(config.cookieSecret, cookie, ahora());
    },
  };
}

export type Acceso = ReturnType<typeof crearAcceso>;

let instancia: Acceso | undefined;

// Singleton perezoso: el estado (ultimo paso, limitador) vive en memoria del proceso.
export function obtenerAcceso(): Acceso {
  if (!instancia) {
    const totpSecret = process.env.TOTP_SECRET;
    const cookieSecret = process.env.COOKIE_SECRET;
    if (!totpSecret || !cookieSecret) {
      throw new Error("[ERROR] configuracion de acceso incompleta");
    }
    if (
      cookieSecret.length < MIN_LARGO_COOKIE_SECRET ||
      !/^[A-Za-z2-7]+=*$/.test(totpSecret) ||
      totpSecret.replace(/=+$/, "").length < MIN_LARGO_TOTP_SECRET
    ) {
      throw new Error("[ERROR] configuracion de acceso no valida");
    }
    instancia = crearAcceso({ totpSecret, cookieSecret });
  }
  return instancia;
}

// Solo para tests: descarta el singleton para releer las variables de entorno.
export function reiniciarAccesoParaTests(): void {
  instancia = undefined;
}
