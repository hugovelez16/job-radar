// Lectura del uso de tokens del sobre que devuelve `claude -p --output-format json`.
// Solo se extraen cifras: nunca el texto de la oferta, la respuesta ni otros campos del sobre.

export interface ConsumoLlamada {
  tokensEntrada: number;
  tokensSalida: number;
  // Coste en dolares como texto decimal, o null si el CLI no lo informa como numero.
  costeUsd: string | null;
}

const CAMPOS_ENTRADA = ["input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"] as const;
const CAMPO_SALIDA = "output_tokens";

function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === "object" && valor !== null && !Array.isArray(valor);
}

function esEnteroNoNegativo(valor: unknown): valor is number {
  return typeof valor === "number" && Number.isSafeInteger(valor) && valor >= 0;
}

// Devuelve el campo como entero >= 0; ausente cuenta como 0; presente y no valido, null.
function leerCampo(uso: Record<string, unknown>, nombre: string): number | null {
  if (!(nombre in uso) || uso[nombre] === undefined) {
    return 0;
  }
  const valor = uso[nombre];
  return esEnteroNoNegativo(valor) ? valor : null;
}

// Devuelve null si el sobre no trae un objeto `usage` valido. Nunca lanza.
export function leerConsumoCli(sobre: unknown): ConsumoLlamada | null {
  if (!esObjeto(sobre) || !esObjeto(sobre.usage)) {
    return null;
  }
  const uso = sobre.usage;

  let tokensEntrada = 0;
  for (const nombre of CAMPOS_ENTRADA) {
    const valor = leerCampo(uso, nombre);
    if (valor === null) {
      return null;
    }
    tokensEntrada += valor;
  }
  const tokensSalida = leerCampo(uso, CAMPO_SALIDA);
  if (tokensSalida === null) {
    return null;
  }

  const coste = sobre.total_cost_usd;
  return {
    tokensEntrada,
    tokensSalida,
    costeUsd: typeof coste === "number" ? String(coste) : null,
  };
}

// Lee el consumo de la salida textual del CLI. Null si no es JSON o no trae usage valido.
export function leerConsumoSalida(stdout: string): ConsumoLlamada | null {
  try {
    return leerConsumoCli(JSON.parse(stdout.trim()));
  } catch {
    return null;
  }
}
