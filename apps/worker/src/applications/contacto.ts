// Extraccion del correo de contacto de una oferta. Es la unica fuente del destinatario
// de una candidatura: el modelo nunca lo ve ni lo decide.

import { validarCorreoElectronico } from "../mail/validacion.js";

const PATRON_CORREO = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;

// Buzones que no son una via de candidatura (avisos legales, automaticos o de abuso).
const LOCALES_DESCARTADOS = new Set([
  "noreply",
  "no-reply",
  "donotreply",
  "privacy",
  "privacidad",
  "dpo",
  "protecciondatos",
  "abuse",
  "postmaster",
]);

/**
 * Devuelve el correo de contacto de la oferta (en minusculas) solo si el texto contiene
 * exactamente una direccion valida distinta, tras descartar las de avisos legales o
 * automaticas. Con ninguna o con varias devuelve null.
 */
export function extraerCorreoContacto(texto: string): string | null {
  const distintos = new Set<string>();
  for (const coincidencia of texto.matchAll(PATRON_CORREO)) {
    const inicio = coincidencia.index ?? 0;
    const fin = inicio + coincidencia[0].length;
    // Una arroba pegada antes o despues indica una direccion mal formada ("a@@b.com").
    if (texto[inicio - 1] === "@" || texto[fin] === "@") {
      continue;
    }
    const correo = coincidencia[0].trim().toLowerCase();
    if (!validarCorreoElectronico(correo)) {
      continue;
    }
    const local = correo.slice(0, correo.indexOf("@"));
    if (LOCALES_DESCARTADOS.has(local)) {
      continue;
    }
    distintos.add(correo);
  }
  if (distintos.size !== 1) {
    return null;
  }
  return [...distintos][0] ?? null;
}
