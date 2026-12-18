// Genera un secreto TOTP nuevo (20 bytes aleatorios en base32) y lo muestra por
// stdout. No escribe ficheros: copia el valor a TOTP_SECRET en tu gestor de
// secretos y anadelo a la app de autenticacion con el URI o el QR.
//
// El QR se muestra solo si el paquete `qrcode-terminal` esta instalado; si no,
// se imprime unicamente el URI.
import { randomBytes } from "node:crypto";

const ALFABETO = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32Encode(bytes) {
  let bits = 0;
  let valor = 0;
  let salida = "";
  for (const byte of bytes) {
    valor = (valor << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      salida += ALFABETO[(valor >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    salida += ALFABETO[(valor << (5 - bits)) & 31];
  }
  return salida;
}

const secreto = base32Encode(randomBytes(20));
const uri = `otpauth://totp/job-radar:propietario?secret=${secreto}&issuer=job-radar`;

console.log("[INFO] Secreto TOTP generado. No se guarda en ningun fichero.");
console.log("");
console.log(`TOTP_SECRET=${secreto}`);
console.log("");
console.log(`URI: ${uri}`);

try {
  const { default: qr } = await import("qrcode-terminal");
  console.log("");
  qr.generate(uri, { small: true });
} catch {
  console.log("");
  console.log("[INFO] QR no disponible (paquete qrcode-terminal no instalado). Usa el URI.");
}

console.log("");
console.log("[WARNING] Guarda el valor ahora: no se puede recuperar despues.");
