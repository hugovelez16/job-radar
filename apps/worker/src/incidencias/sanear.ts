// Saneado de texto antes de llegar al registro de incidencias (ADR-0007). El texto de salida
// no contiene secretos en forma plana, base64, hexadecimal ni codificada en URL, ni tokens,
// URL, rutas absolutas, caracteres de control o invisibles ni sustitutos sueltos, y nunca
// supera el maximo pedido (por defecto LONGITUD_MAXIMA) en unidades UTF-16.

const LONGITUD_MAXIMA = 500;
const SUSTITUTO_SECRETO = "***";

// Variables cuyo valor es secreto por completo.
const VARIABLES_SECRETAS = [
  "TELEGRAM_BOT_TOKEN",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "DATABASE_URL",
  "TOTP_SECRET",
  "COOKIE_SECRET",
  "ASISTENTE_SECRETO_INTERNO",
  "INCIDENCIAS_API_TOKEN",
];
const PREFIJO_VARIABLES_WORKER = "JOB_RADAR_";
const LONGITUD_MINIMA_VARIABLE_WORKER = 4;

// Sin limite de palabra delante: el token puede ir pegado a "bot" en una URL sin esquema.
const TOKEN_TELEGRAM = /(?<!\d)\d{6,}:[A-Za-z0-9_-]{30,}/g;
const TOKEN_PREFIJO = /\b(?:sk-ant-|gh[opsur]_|github_pat_)[A-Za-z0-9_-]+/g;
const TOKEN_BEARER = /(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi;
// El esquema puede ir pegado a "_", letras o cifras; la mirada atras evita coste cuadratico.
const URL_CON_ESQUEMA = /(?<![a-z0-9+.-])[a-z0-9+.-]*:\/\/\S+/gi;
const RUTA_WINDOWS = /(?<![A-Za-z])[A-Za-z]:[\\/]\S*/g;
const RUTA_ABSOLUTA = /(?<![\w.~-])\/[\w.@+~-]+(?:\/[\w.@+~-]+)*/g;
// Control, formato (bidi, ancho cero, etiquetas), sustitutos sueltos e ignorables por defecto
// (selectores de variacion, relleno hangul) salvo tabulador, salto de linea y retorno.
const INVISIBLES = /(?![\t\n\r])[\p{Cf}\p{Cc}\p{Cs}\p{Default_Ignorable_Code_Point}\u{e0000}-\u{e007f}]/gu;
const SUSTITUTO_FINAL = /\p{Cs}$/u;
// Por debajo de esta longitud, un fragmento base64 sustituiria texto corriente.
const LONGITUD_MINIMA_FRAGMENTO = 8;

type EntornoLeible = Readonly<Record<string, string | undefined>>;

// Parte estable del base64 de un secreto precedido de otro texto ("usuario:secreto"): para
// cada alineacion posible, los caracteres que solo dependen del secreto.
function fragmentosBase64(secreto: string): string[] {
  const longitud = Buffer.byteLength(secreto);
  return [0, 1, 2]
    .map((desplazamiento) =>
      Buffer.concat([Buffer.alloc(desplazamiento), Buffer.from(secreto)])
        .toString("base64")
        .slice(
          Math.ceil((desplazamiento * 8) / 6),
          Math.floor(((desplazamiento + longitud) * 8) / 6),
        ),
    )
    .filter((fragmento) => fragmento.length >= LONGITUD_MINIMA_FRAGMENTO)
    .flatMap((fragmento) => [fragmento, fragmento.replace(/\+/g, "-").replace(/\//g, "_")]);
}

// Formas en que un secreto puede aparecer en un texto.
function variantesDe(secreto: string): string[] {
  const hex = Buffer.from(secreto).toString("hex");
  const url = encodeURIComponent(secreto.replace(INVISIBLES, ""));
  return [
    secreto,
    Buffer.from(secreto).toString("base64"),
    Buffer.from(secreto).toString("base64url"),
    ...fragmentosBase64(secreto),
    hex,
    hex.toUpperCase(),
    url,
    url.replace(/%[0-9A-F]{2}/g, (par) => par.toLowerCase()),
  ];
}

// Contrasena de DATABASE_URL, en forma cruda y decodificada. Una URL mal formada no aporta nada.
function contrasenaDeUrl(url: string | undefined): string[] {
  if (url === undefined || url === "") {
    return [];
  }
  let password: string;
  try {
    ({ password } = new URL(url));
  } catch {
    return [];
  }
  if (password === "") {
    return [];
  }
  try {
    return [password, decodeURIComponent(password)];
  } catch {
    return [password];
  }
}

// Valores de las variables sensibles del entorno. Se omiten los vacios y, en las JOB_RADAR_*,
// los de menos de 4 caracteres (demasiado cortos para sustituirlos sin ruido).
export function secretosDeEntorno(entorno: EntornoLeible): string[] {
  const valores = new Set<string>();
  const anadir = (valor: string | undefined): void => {
    if (valor !== undefined && valor !== "") {
      valores.add(valor);
    }
  };

  for (const nombre of VARIABLES_SECRETAS) {
    anadir(entorno[nombre]);
  }
  for (const [nombre, valor] of Object.entries(entorno)) {
    if (
      nombre.startsWith(PREFIJO_VARIABLES_WORKER) &&
      valor !== undefined &&
      valor.length >= LONGITUD_MINIMA_VARIABLE_WORKER
    ) {
      anadir(valor);
    }
  }
  for (const contrasena of contrasenaDeUrl(entorno.DATABASE_URL)) {
    anadir(contrasena);
  }
  return [...valores];
}

// Sustituye las formas de cada secreto por "***", la mas larga primero para no dejar restos.
function ocultarSecretos(texto: string, secretos: readonly string[]): string {
  const formas = new Set(
    secretos
      .filter((secreto) => secreto.length > 0)
      .flatMap(variantesDe)
      .sort((a, b) => b.length - a.length),
  );
  let limpio = texto;
  for (const forma of formas) {
    limpio = limpio.split(forma).join(SUSTITUTO_SECRETO);
  }
  return limpio;
}

export function sanearTexto(
  texto: string,
  secretos: readonly string[],
  maximo = LONGITUD_MAXIMA,
): string {
  // Los invisibles se quitan antes: partirian un secreto o un token sin que coincidiera.
  const sinSecretos = ocultarSecretos(texto.replace(INVISIBLES, ""), secretos);
  const limpio = sinSecretos
    .replace(URL_CON_ESQUEMA, "<url>")
    .replace(TOKEN_TELEGRAM, "<token>")
    .replace(TOKEN_PREFIJO, "<token>")
    .replace(TOKEN_BEARER, "$1<token>")
    .replace(RUTA_WINDOWS, "<ruta>")
    .replace(RUTA_ABSOLUTA, "<ruta>")
    .replace(/\s+/g, " ")
    .trim();
  // El recorte puede dejar la mitad de un par sustituto al final.
  return limpio.slice(0, maximo).replace(SUSTITUTO_FINAL, "");
}
