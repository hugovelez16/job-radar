import { createHmac, timingSafeEqual } from "node:crypto";

// Token: "<caducidad en ms>.<firma HMAC-SHA256 en hex>". La firma es hex para que
// alterar cualquier caracter la invalide siempre.
const FORMATO = /^(\d{1,16})\.([0-9a-f]{64})$/;

function firmar(secreto: string, payload: string): string {
  return createHmac("sha256", secreto).update(payload).digest("hex");
}

export function firmarSesion(secreto: string, ahoraMs: number, duracionMs: number): string {
  const payload = String(ahoraMs + duracionMs);
  return `${payload}.${firmar(secreto, payload)}`;
}

export function verificarSesion(
  secreto: string,
  token: string | undefined,
  ahoraMs: number,
): boolean {
  if (!token) {
    return false;
  }
  const partes = FORMATO.exec(token);
  if (!partes) {
    return false;
  }
  const payload = partes[1] as string;
  const firma = Buffer.from(partes[2] as string, "hex");
  const esperada = Buffer.from(firmar(secreto, payload), "hex");
  if (firma.length !== esperada.length || !timingSafeEqual(firma, esperada)) {
    return false;
  }
  return Number(payload) > ahoraMs;
}
