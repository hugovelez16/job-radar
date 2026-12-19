import type { Avisador, CausaAviso } from "./bot/avisar-error.js";
import type { ResumenPasada } from "./run.js";

const MINIMO_FALLOS_CLAUDE = 3;
const CODIGOS_RED = new Set(["ECONNREFUSED", "ENOTFOUND", "ETIMEDOUT", "ECONNRESET"]);
const CODIGOS_POSTGRES_CAIDA = new Set(["57P01", "57P03"]);

function codigoDe(error: unknown): string | undefined {
  if (typeof error === "object" && error !== null && "code" in error) {
    const { code } = error;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

function esCodigoDeBd(code: string | undefined): boolean {
  if (code === undefined) {
    return false;
  }
  return CODIGOS_RED.has(code) || code.startsWith("08") || CODIGOS_POSTGRES_CAIDA.has(code);
}

// Avisa o da por recuperadas las causas que se deducen del resumen de una pasada.
// Los detalles son texto fijo: nunca se copian mensajes de error ni datos de ofertas.
export async function avisarResultadoPasada(
  avisador: Avisador,
  resumen: ResumenPasada,
): Promise<void> {
  if (resumen.resultado === "error") {
    await avisador.fallo("pasada_error", "Fallaron todas las empresas de la pasada");
  } else {
    await avisador.recuperada("pasada_error");
  }

  const { topeAlcanzado, fallos } = resumen.claude;
  if (topeAlcanzado > 0) {
    await avisador.fallo(
      "tope_diario",
      `Hay ${topeAlcanzado} ofertas sin puntuar por el tope diario de llamadas a Claude`,
    );
  } else if (resumen.ofertasPuntuadas > 0) {
    await avisador.recuperada("tope_diario");
  }

  if (fallos >= MINIMO_FALLOS_CLAUDE && resumen.ofertasPuntuadas === 0) {
    await avisador.fallo("claude_fallos", `Fallaron ${fallos} puntuaciones con Claude en la pasada`);
  } else if (resumen.ofertasPuntuadas > 0) {
    await avisador.recuperada("claude_fallos");
  }
}

// Distingue una base de datos inaccesible de otros errores de la pasada.
export function causaDeErrorPasada(error: unknown): CausaAviso {
  const causa = typeof error === "object" && error !== null && "cause" in error ? error.cause : undefined;
  return esCodigoDeBd(codigoDe(error)) || esCodigoDeBd(codigoDe(causa))
    ? "bd_inaccesible"
    : "pasada_error";
}
