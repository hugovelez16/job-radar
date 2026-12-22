// Saneado y validacion del texto que cruza la frontera del agente de incidencias.
// Sin dependencias de npm: solo node:.

// Patrones de secretos conocidos. Se buscan tambien en las versiones decodificadas.
const PATRONES_SECRETO = [
  /sk-ant-[A-Za-z0-9_-]{8,}/,
  /gh[pousr]_[A-Za-z0-9_]{20,}/,
  /github_pat_[A-Za-z0-9_]{20,}/,
  /\d{6,}:[A-Za-z0-9_-]{30,}/,
  /[a-z][a-z0-9+.-]*:\/\/[^\s/@]+:[^\s/@]+@/i,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /eyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/,
];

const TRAMO_BASE64 = /[A-Za-z0-9+/_-]{24,}={0,2}/g;
const CONTROL_O_FORMATO = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const URL_O_ESQUEMA = /https?:\/\/|www\.|[a-z][a-z0-9+.-]*:\/\//i;

// Formas en que un secreto puede aparecer en texto: literal, base64, base64url y URL.
function variantesSecreto(secreto) {
  return [
    secreto,
    Buffer.from(secreto).toString('base64'),
    Buffer.from(secreto).toString('base64url'),
    encodeURIComponent(secreto),
  ];
}

function contieneSecretoLiteral(texto, secretos) {
  return secretos.some(
    (secreto) =>
      typeof secreto === 'string' &&
      secreto.length >= 8 &&
      variantesSecreto(secreto).some((variante) => texto.includes(variante)),
  );
}

function coincidePatron(texto) {
  return PATRONES_SECRETO.some((patron) => patron.test(texto));
}

// Verdadero si el texto contiene un secreto conocido o un patron de credencial.
// Revisa el texto tal cual, decodificado por URL y cada tramo base64 de 24 o mas caracteres.
export function detectarSecreto(texto, secretos = []) {
  const candidatos = [texto];
  try {
    candidatos.push(decodeURIComponent(texto));
  } catch {
    // Secuencias % no válidas: solo se revisa el texto original.
  }
  for (const tramo of texto.matchAll(TRAMO_BASE64)) {
    candidatos.push(Buffer.from(tramo[0], 'base64').toString('utf8'));
  }
  return candidatos.some(
    (candidato) => coincidePatron(candidato) || contieneSecretoLiteral(candidato, secretos),
  );
}

// Texto de salida del modelo: cadena no vacia, dentro del maximo, sin controles ni
// saltos de linea, sin URL ni esquemas y sin bloques de codigo de triple comilla.
export function textoValido(texto, maximo) {
  if (typeof texto !== 'string' || texto.trim() === '') return false;
  if (texto.length > maximo) return false;
  if (CONTROL_O_FORMATO.test(texto)) return false;
  if (URL_O_ESQUEMA.test(texto)) return false;
  if (texto.includes('```')) return false;
  return true;
}

// Prepara texto para GitHub: sin bloques de codigo, sin menciones ni referencias
// automaticas y sin etiquetas HTML.
export function neutralizar(texto) {
  return String(texto)
    .replaceAll('`', "'")
    .replaceAll('@', '(at)')
    .replaceAll('#', 'n.')
    .replace(/[<>]/g, '');
}
