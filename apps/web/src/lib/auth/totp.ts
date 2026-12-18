import { createHmac, timingSafeEqual } from "node:crypto";

// TOTP segun RFC 6238: SHA1, 6 digitos, paso de 30 s.
const PASO_MS = 30_000;
const DIGITOS = 6;
const ALFABETO_BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export type ResultadoTotp = { ok: true; paso: number } | { ok: false };

export function base32Decode(texto: string): Buffer {
  const limpio = texto.replace(/=+$/, "").replace(/\s+/g, "").toUpperCase();
  let bits = 0;
  let valor = 0;
  const bytes: number[] = [];
  for (const caracter of limpio) {
    const indice = ALFABETO_BASE32.indexOf(caracter);
    if (indice === -1) {
      throw new Error("[ERROR] secreto base32 no valido");
    }
    valor = (valor << 5) | indice;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((valor >>> bits) & 0xff);
    }
  }
  return Buffer.from(bytes);
}

function codigoDePaso(clave: Buffer, paso: number): string {
  const contador = Buffer.alloc(8);
  contador.writeBigUInt64BE(BigInt(Math.max(paso, 0)));
  const hmac = createHmac("sha1", clave).update(contador).digest();
  const desplazamiento = (hmac[hmac.length - 1] as number) & 0x0f;
  const binario = hmac.readUInt32BE(desplazamiento) & 0x7fffffff;
  return String(binario % 10 ** DIGITOS).padStart(DIGITOS, "0");
}

// Codigo del instante `ahoraMs`, desplazado `desfase` pasos.
export function codigoTotp(secretoBase32: string, ahoraMs: number, desfase = 0): string {
  const paso = Math.floor(ahoraMs / PASO_MS) + desfase;
  return codigoDePaso(base32Decode(secretoBase32), paso);
}

function iguales(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

// Acepta el paso actual y +-1. Rechaza pasos ya usados (paso <= ultimoPaso).
export function verificarTotp(
  secretoBase32: string,
  codigo: string,
  ahoraMs: number,
  ultimoPaso: number | null,
): ResultadoTotp {
  if (!/^\d{6}$/.test(codigo)) {
    return { ok: false };
  }
  const clave = base32Decode(secretoBase32);
  const actual = Math.floor(ahoraMs / PASO_MS);
  let aceptado: number | null = null;
  // Se recorren siempre las tres ventanas, sin salida anticipada.
  for (const desfase of [-1, 0, 1]) {
    const paso = actual + desfase;
    const coincide = iguales(codigoDePaso(clave, paso), codigo);
    if (coincide && aceptado === null && (ultimoPaso === null || paso > ultimoPaso)) {
      aceptado = paso;
    }
  }
  return aceptado === null ? { ok: false } : { ok: true, paso: aceptado };
}
