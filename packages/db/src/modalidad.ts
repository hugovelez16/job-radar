// Deteccion de la modalidad de trabajo de una oferta (remoto, hibrido, presencial).
//
// Fuentes por prioridad: modalidadAts > ubicacion > titulo > texto. Se usa la primera
// fuente que decide una modalidad; las siguientes no se consultan. Criterio de
// contradiccion: gana la fuente mas especifica y estructurada (el campo del ATS y la
// ubicacion) sobre el titulo y, sobre todo, sobre la descripcion, que suele mencionar
// politicas generales de la empresa.
//
// Dentro de una misma fuente: remoto tiene precedencia sobre hibrido, y este sobre
// presencial ("Remote or hybrid" es remoto; "Hybrid or on-site" es hibrido). Una
// negacion de remoto ("no remoto", "not remote", "non-remote") cuenta como presencial,
// salvo que la misma fuente diga hibrido ("no remoto, hibrido" es hibrido).
//
// En ubicacion y titulo vale la palabra suelta. En el texto solo cuentan frases fuertes
// de contexto laboral ("fully remote", "remote role", "modelo hibrido"...), porque el
// texto es largo y no confiable ("customers worldwide" no indica nada).
//
// El texto se trata como dato no confiable: se trocea una sola vez en tokens con una
// expresion lineal y se comparan tokens, sin expresiones con cuantificadores anidados.

export type ModalidadOferta = "remoto" | "hibrido" | "presencial" | "desconocida";

export interface EntradaModalidad {
  ubicacion?: string | null;
  titulo?: string | null;
  texto?: string | null;
  modalidadAts?: string | null;
}

export const MODALIDADES_FILTRABLES = ["remoto", "hibrido", "presencial"] as const;
export type ModalidadFiltrable = (typeof MODALIDADES_FILTRABLES)[number];

type Decidida = Exclude<ModalidadOferta, "desconocida">;

const PALABRAS_REMOTO = new Set(["remoto", "remota", "remote"]);
const PALABRAS_HIBRIDO = new Set(["hibrido", "hibrida", "hybrid"]);
const NEGADORES = new Set(["no", "not", "non"]);
const VENTANA_NEGACION = 3;

// Palabras de contexto laboral que, junto a la clave, forman una frase fuerte en el texto.
const REMOTO_DESPUES = new Set([
  "role",
  "position",
  "job",
  "work",
  "working",
  "opportunity",
  "first",
  "friendly",
  "policy",
]);
const REMOTO_ANTES = new Set([
  "fully",
  "totally",
  "completamente",
  "totalmente",
  "100",
  "puesto",
  "trabajo",
  "modalidad",
  "posicion",
  "oferta",
]);
const HIBRIDO_DESPUES = new Set([
  "work",
  "working",
  "model",
  "role",
  "position",
  "schedule",
  "environment",
  "policy",
  "setup",
  "arrangement",
  "job",
  "opportunity",
]);
const HIBRIDO_ANTES = new Set([
  "modelo",
  "trabajo",
  "modalidad",
  "puesto",
  "esquema",
  "regimen",
  "jornada",
  "formato",
]);
const PRESENCIAL_DESPUES = new Set(["role", "position", "job", "work", "team", "only", "policy"]);
const PRESENCIAL_ANTES = new Set([
  "fully",
  "totally",
  "100",
  "puesto",
  "trabajo",
  "modalidad",
  "posicion",
  "totalmente",
  "es",
]);

function normalizar(texto: string): string {
  return texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

// Los signos de puntuacion se conservan como tokens para acotar las negaciones a la frase.
const FRONTERAS = new Set([",", ".", ";", ":", "!", "?", "(", ")", "\n"]);

function tokenizar(textoNormalizado: string): string[] {
  return textoNormalizado.match(/[a-z0-9]+|[,.;:!?()\n]/g) ?? [];
}

function modalidadDelAts(valor: string | null | undefined): Decidida | null {
  if (!valor) {
    return null;
  }
  const limpio = normalizar(valor).replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
  switch (limpio) {
    case "remote":
    case "remoto":
    case "remota":
      return "remoto";
    case "hybrid":
    case "hibrido":
    case "hibrida":
      return "hibrido";
    case "onsite":
    case "on site":
    case "in office":
    case "inoffice":
    case "presencial":
      return "presencial";
    default:
      return null;
  }
}

function esRemotoFalso(tokens: string[], i: number): boolean {
  const siguiente = tokens[i + 1];
  if (siguiente === "control" || siguiente === "sensing" || siguiente === "access") {
    return true;
  }
  return siguiente === "procedure" && tokens[i + 2] === "call";
}

function esHibridoFalso(tokens: string[], i: number): boolean {
  if (tokens[i] === "hybrid") {
    const siguiente = tokens[i + 1];
    return siguiente === "cloud" || siguiente === "app" || siguiente === "apps" || siguiente === "architecture";
  }
  const anterior = tokens[i - 1];
  return anterior === "arquitectura" || anterior === "nube" || anterior === "cloud";
}

function haySiguiente(tokens: string[], i: number, conjunto: Set<string>): boolean {
  const t = tokens[i + 1];
  return t !== undefined && conjunto.has(t);
}

function hayAnterior(tokens: string[], i: number, conjunto: Set<string>): boolean {
  const t = tokens[i - 1];
  return t !== undefined && conjunto.has(t);
}

// Hay un negador en los pocos tokens previos al inicio de la frase, sin cruzar fronteras.
function estaNegado(tokens: string[], inicio: number): boolean {
  for (let k = inicio - 1; k >= 0 && k >= inicio - VENTANA_NEGACION; k--) {
    const t = tokens[k] as string;
    if (FRONTERAS.has(t)) {
      return false;
    }
    if (NEGADORES.has(t)) {
      return true;
    }
  }
  return false;
}

function modalidadDeTexto(texto: string | null | undefined, estricto: boolean): Decidida | null {
  if (!texto || texto.trim() === "") {
    return null;
  }
  const tokens = tokenizar(normalizar(texto));
  let remoto = false;
  let hibrido = false;
  let presencial = false;

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i] as string;

    if (PALABRAS_REMOTO.has(t)) {
      if (esRemotoFalso(tokens, i)) {
        continue;
      }
      const conAntes = hayAnterior(tokens, i, REMOTO_ANTES);
      const conContexto = conAntes || haySiguiente(tokens, i, REMOTO_DESPUES);
      const inicio = conAntes ? i - 1 : i;
      if (estaNegado(tokens, inicio)) {
        presencial = true;
      } else if (!estricto || conContexto) {
        remoto = true;
      }
    } else if (t === "teletrabajo") {
      remoto = true;
    } else if (t === "work" && tokens[i + 1] === "from" && tokens[i + 2] === "home") {
      remoto = true;
    } else if (t === "trabajo" && tokens[i + 1] === "a" && tokens[i + 2] === "distancia") {
      remoto = true;
    } else if (!estricto && (t === "anywhere" || t === "worldwide" || t === "distributed" || t === "wfh")) {
      remoto = true;
    } else if (PALABRAS_HIBRIDO.has(t)) {
      if (esHibridoFalso(tokens, i)) {
        continue;
      }
      const conAntes = hayAnterior(tokens, i, HIBRIDO_ANTES);
      const conContexto = conAntes || haySiguiente(tokens, i, HIBRIDO_DESPUES);
      const inicio = conAntes ? i - 1 : i;
      if ((!estricto || conContexto) && !estaNegado(tokens, inicio)) {
        hibrido = true;
      }
    } else if (t === "presencial" || t === "onsite" || t === "inoffice") {
      if (esPresencial(tokens, i, i, estricto) && !estaNegado(tokens, i)) {
        presencial = true;
      }
    } else if (
      (t === "on" && tokens[i + 1] === "site") ||
      (t === "in" && tokens[i + 1] === "office")
    ) {
      if (esPresencial(tokens, i, i + 1, estricto) && !estaNegado(tokens, i)) {
        presencial = true;
      }
    }
  }

  if (remoto) {
    return "remoto";
  }
  if (hibrido) {
    return "hibrido";
  }
  return presencial ? "presencial" : null;
}

function esPresencial(tokens: string[], primero: number, ultimo: number, estricto: boolean): boolean {
  if (!estricto) {
    return true;
  }
  return hayAnterior(tokens, primero, PRESENCIAL_ANTES) || haySiguiente(tokens, ultimo, PRESENCIAL_DESPUES);
}

export function detectarModalidad(entrada: EntradaModalidad): ModalidadOferta {
  const delAts = modalidadDelAts(entrada.modalidadAts);
  if (delAts) {
    return delAts;
  }
  return (
    modalidadDeTexto(entrada.ubicacion, false) ??
    modalidadDeTexto(entrada.titulo, false) ??
    modalidadDeTexto(entrada.texto, true) ??
    "desconocida"
  );
}
