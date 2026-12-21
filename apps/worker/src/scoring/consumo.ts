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
// Tope por campo: un valor mayor (o un sobre anomalo) se recorta, no rechaza el sobre.
const TOPE_TOKENS_CAMPO = 100_000_000;
// Coste por encima de este valor (dolares) se considera anomalo y no se guarda.
const TOPE_COSTE_USD = 1_000_000;

function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === "object" && valor !== null && !Array.isArray(valor);
}

function esEnteroNoNegativo(valor: unknown): valor is number {
  return typeof valor === "number" && Number.isSafeInteger(valor) && valor >= 0;
}

// Devuelve el campo como entero >= 0 recortado a TOPE_TOKENS_CAMPO; ausente cuenta como 0;
// presente y no valido, null.
function leerCampo(uso: Record<string, unknown>, nombre: string): number | null {
  if (!(nombre in uso) || uso[nombre] === undefined) {
    return 0;
  }
  const valor = uso[nombre];
  return esEnteroNoNegativo(valor) ? Math.min(valor, TOPE_TOKENS_CAMPO) : null;
}

// Coste como texto decimal solo si es un numero finito, >= 0 y menor que TOPE_COSTE_USD.
function leerCoste(valor: unknown): string | null {
  if (typeof valor !== "number" || !Number.isFinite(valor) || valor < 0 || valor >= TOPE_COSTE_USD) {
    return null;
  }
  return String(valor);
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

  return {
    tokensEntrada,
    tokensSalida,
    costeUsd: leerCoste(sobre.total_cost_usd),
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
