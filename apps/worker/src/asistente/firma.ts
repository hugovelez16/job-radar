import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// Firma de peticiones entre la web y el worker (ADR-0006, punto 5). HMAC-SHA256 sobre metodo, ruta
// con consulta, marca, nonce y SHA-256 del cuerpo. Cualquier fallo se rechaza sin dar la causa.

export const CABECERA_MARCA = "X-Asistente-Marca";
export const CABECERA_NONCE = "X-Asistente-Nonce";
export const CABECERA_FIRMA = "X-Asistente-Firma";

const VENTANA_MS_DEFECTO = 60_000;

export interface PartesFirma {
  metodo: string;
  rutaConConsulta: string;
  marca: string;
  nonce: string;
  cuerpo: string | Buffer;
}

export type CabecerasFirma = Record<
  typeof CABECERA_MARCA | typeof CABECERA_NONCE | typeof CABECERA_FIRMA,
  string
>;

export function calcularFirma(secreto: string, partes: PartesFirma): string {
  const hashCuerpo = createHash("sha256").update(partes.cuerpo).digest("hex");
  const mensaje = [
    partes.metodo.toUpperCase(),
    partes.rutaConConsulta,
    partes.marca,
    partes.nonce,
    hashCuerpo,
  ].join("\n");
  return createHmac("sha256", secreto).update(mensaje).digest("hex");
}

export function firmarPeticion(
  secreto: string,
  peticion: { metodo: string; rutaConConsulta: string; cuerpo: string | Buffer },
  opciones: { ahora?: () => number; nonce?: string } = {},
): CabecerasFirma {
  const marca = String((opciones.ahora ?? Date.now)());
  const nonce = opciones.nonce ?? randomBytes(16).toString("hex");
  const firma = calcularFirma(secreto, { ...peticion, marca, nonce });
  return {
    [CABECERA_MARCA]: marca,
    [CABECERA_NONCE]: nonce,
    [CABECERA_FIRMA]: firma,
  };
}

export interface EntradaVerificacion {
  cabeceras: Record<string, string | string[] | undefined>;
  metodo: string;
  rutaConConsulta: string;
  cuerpo: string | Buffer;
}

export interface Verificador {
  verificar(entrada: EntradaVerificacion): { ok: true } | { ok: false };
}

function valorCabecera(
  cabeceras: Record<string, string | string[] | undefined>,
  nombre: string,
): string | null {
  const buscado = nombre.toLowerCase();
  for (const [clave, valor] of Object.entries(cabeceras)) {
    if (clave.toLowerCase() === buscado) {
      return typeof valor === "string" ? valor : null;
    }
  }
  return null;
}

export function crearVerificador(opciones: {
  secreto: string;
  ahora?: () => number;
  ventanaMs?: number;
}): Verificador {
  const { secreto } = opciones;
  const ahora = opciones.ahora ?? Date.now;
  const ventanaMs = opciones.ventanaMs ?? VENTANA_MS_DEFECTO;
  // nonce -> instante a partir del cual ya no puede repetirse con una marca valida.
  const vistos = new Map<string, number>();

  return {
    verificar(entrada) {
      const ahoraMs = ahora();
      for (const [nonce, caduca] of vistos) {
        if (caduca < ahoraMs) {
          vistos.delete(nonce);
        }
      }

      const marca = valorCabecera(entrada.cabeceras, CABECERA_MARCA);
      const nonce = valorCabecera(entrada.cabeceras, CABECERA_NONCE);
      const firma = valorCabecera(entrada.cabeceras, CABECERA_FIRMA);
      if (marca === null || nonce === null || firma === null) {
        return { ok: false };
      }
      if (!/^\d{1,16}$/.test(marca) || !/^[0-9a-f]{32}$/.test(nonce) || !/^[0-9a-f]{64}$/.test(firma)) {
        return { ok: false };
      }
      const marcaMs = Number(marca);
      if (Math.abs(ahoraMs - marcaMs) > ventanaMs) {
        return { ok: false };
      }

      const esperada = Buffer.from(
        calcularFirma(secreto, {
          metodo: entrada.metodo,
          rutaConConsulta: entrada.rutaConConsulta,
          marca,
          nonce,
          cuerpo: entrada.cuerpo,
        }),
        "utf8",
      );
      const recibida = Buffer.from(firma, "utf8");
      if (esperada.length !== recibida.length || !timingSafeEqual(esperada, recibida)) {
        return { ok: false };
      }

      if (vistos.has(nonce)) {
        return { ok: false };
      }
      vistos.set(nonce, marcaMs + ventanaMs);
      return { ok: true };
    },
  };
}
