export interface PeticionConOrigen {
  url: string;
  headers: {
    get(nombre: string): string | null;
  };
}

const CARACTERES_HOST = /^[A-Za-z0-9.\-:[\]]+$/;
const PATRON_IPV6 = /^\[([0-9a-fA-F:.]+)\](?::([1-9]\d{0,4}))?$/;
const PATRON_PUERTO = /^[1-9]\d{0,4}$/;
const PATRON_ETIQUETA = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;
const PATRON_SOLO_DIGITOS = /^\d+$/;
const PATRON_OCTETO_IPV4 = /^(?:0|[1-9]\d*)$/;

function esPuertoValido(puerto: string): boolean {
  return PATRON_PUERTO.test(puerto) && Number(puerto) <= 65_535;
}

function esUrlSinComponentesExtra(candidato: string, exigirCorchetes: boolean): boolean {
  try {
    const parsed = new URL(`http://${candidato}`);
    if (exigirCorchetes && (!parsed.hostname.startsWith("[") || !parsed.hostname.endsWith("]"))) {
      return false;
    }
    return (
      parsed.pathname === "/" &&
      parsed.search === "" &&
      parsed.hash === "" &&
      parsed.username === "" &&
      parsed.password === ""
    );
  } catch {
    return false;
  }
}

function esHostValido(candidato: string): boolean {
  if (!candidato || !CARACTERES_HOST.test(candidato)) {
    return false;
  }

  if (candidato.startsWith("[")) {
    const coincidencia = PATRON_IPV6.exec(candidato);
    if (!coincidencia) {
      return false;
    }
    const puerto = coincidencia[2];
    if (puerto !== undefined && !esPuertoValido(puerto)) {
      return false;
    }
    return esUrlSinComponentesExtra(candidato, true);
  }

  if (candidato.includes("[") || candidato.includes("]")) {
    return false;
  }

  const [nombre, puerto, ...resto] = candidato.split(":");
  if (resto.length > 0) {
    return false;
  }
  if (puerto !== undefined && !esPuertoValido(puerto)) {
    return false;
  }

  if (
    !nombre ||
    nombre.length > 253 ||
    nombre.startsWith(".") ||
    nombre.endsWith(".") ||
    nombre.includes("..")
  ) {
    return false;
  }

  const etiquetas = nombre.split(".");
  if (!etiquetas.every((etiqueta) => PATRON_ETIQUETA.test(etiqueta))) {
    return false;
  }

  if (etiquetas.every((etiqueta) => PATRON_SOLO_DIGITOS.test(etiqueta))) {
    if (
      etiquetas.length !== 4 ||
      !etiquetas.every((octeto) => PATRON_OCTETO_IPV4.test(octeto) && Number(octeto) <= 255)
    ) {
      return false;
    }
  } else {
    const ultimaEtiqueta = etiquetas[etiquetas.length - 1];
    if (ultimaEtiqueta === undefined || PATRON_SOLO_DIGITOS.test(ultimaEtiqueta)) {
      return false;
    }
  }

  return esUrlSinComponentesExtra(candidato, false);
}

function resolverProtocolo(request: PeticionConOrigen, urlBase: URL): "http:" | "https:" {
  const protoRaw = request.headers.get("x-forwarded-proto");
  const primerProto = protoRaw?.split(",")[0]?.trim().toLowerCase();
  if (primerProto === "http" || primerProto === "https") {
    return `${primerProto}:`;
  }
  return urlBase.protocol === "https:" ? "https:" : "http:";
}

function resolverOrigen(request: PeticionConOrigen, urlBase: URL): string {
  const xForwardedHost = request.headers.get("x-forwarded-host")?.trim() ?? "";
  let hostValido: string | null = null;

  if (xForwardedHost !== "") {
    const primero = xForwardedHost.split(",")[0]?.trim() ?? "";
    if (!esHostValido(primero)) {
      return urlBase.origin;
    }
    hostValido = primero;
  } else {
    const host = request.headers.get("host")?.trim() ?? "";
    if (host !== "") {
      if (!esHostValido(host)) {
        return urlBase.origin;
      }
      hostValido = host;
    }
  }

  if (hostValido === null) {
    return urlBase.origin;
  }

  const protocolo = resolverProtocolo(request, urlBase);
  try {
    return new URL(`${protocolo}//${hostValido}`).origin;
  } catch {
    return urlBase.origin;
  }
}

/**
 * Construye una URL de redireccion absoluta usando el origen publico de la peticion
 * (`x-forwarded-host` + `x-forwarded-proto`, o `host` si falta) con fallback a `request.url`.
 * La ruta debe ser relativa al origen para evitar redirecciones abiertas.
 */
export function urlDeRedireccion(request: PeticionConOrigen, ruta: string): URL {
  if (!ruta.startsWith("/") || ruta.startsWith("//") || ruta.startsWith("/\\")) {
    throw new Error("La ruta de redireccion debe ser relativa al origen");
  }

  const urlBase = new URL(request.url);
  const origen = resolverOrigen(request, urlBase);
  const destino = new URL(ruta, origen);

  if (destino.origin !== origen) {
    throw new Error("La ruta de redireccion no puede cambiar el origen");
  }

  return destino;
}
