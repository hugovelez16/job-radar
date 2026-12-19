import type { NivelUbicacion, Perfil } from "./perfil.js";
import { contienePalabra, normalizarTexto } from "./texto.js";

export type Modalidad = "presencial" | "hibrido" | "remoto";

export interface ClasificacionUbicacion {
  nivel: NivelUbicacion;
  modalidad: Modalidad | null;
  parte: string;
}

type ZonaGeografica = "granada" | "andalucia" | "espana" | "europa" | "fuera_de_europa";

// Orden de precedencia entre zonas de Europa o Espana: gana la mas concreta.
const ZONAS_EN_ORDEN: readonly Exclude<ZonaGeografica, "fuera_de_europa">[] = [
  "granada",
  "andalucia",
  "espana",
  "europa",
];

const PALABRAS_REMOTO = [
  "remoto",
  "remote",
  "teletrabajo",
  "anywhere",
  "worldwide",
  "work from home",
  "wfh",
  "distributed",
];
const PALABRAS_HIBRIDO = ["hibrido", "hybrid"];

const CLASIFICACION_VACIA: ClasificacionUbicacion = {
  nivel: "desconocida",
  modalidad: null,
  parte: "",
};

function modalidadDe(parteNormalizada: string): Modalidad {
  if (PALABRAS_REMOTO.some((palabra) => contienePalabra(parteNormalizada, palabra))) {
    return "remoto";
  }
  if (PALABRAS_HIBRIDO.some((palabra) => contienePalabra(parteNormalizada, palabra))) {
    return "hibrido";
  }
  return "presencial";
}

function contieneAlguna(parteNormalizada: string, palabras: readonly string[]): boolean {
  return palabras.some((palabra) => contienePalabra(parteNormalizada, normalizarTexto(palabra)));
}

// Ultimo tramo tras la ultima coma. Si la parte no tiene comas, es la parte entera.
function ultimoTramo(parteNormalizada: string): string {
  const tramos = parteNormalizada.split(",");
  return (tramos[tramos.length - 1] ?? "").trim();
}

function esFueraDeEuropa(parteNormalizada: string, perfil: Perfil): boolean {
  if (contieneAlguna(parteNormalizada, perfil.ubicacion.zonas.fuera_de_europa)) {
    return true;
  }
  const sufijos = perfil.ubicacion.sufijos_estado_fuera_de_europa.map((sufijo) =>
    normalizarTexto(sufijo).trim(),
  );
  return sufijos.includes(ultimoTramo(parteNormalizada));
}

// Una parte que nombra fuera_de_europa y tambien un termino explicito de Europa
// ("Remote - US or Europe") no se considera fuera de Europa.
function zonaDe(parteNormalizada: string, perfil: Perfil): ZonaGeografica | null {
  const fuera = esFueraDeEuropa(parteNormalizada, perfil);
  const explicita = contieneAlguna(parteNormalizada, perfil.ubicacion.europa_explicita);
  if (fuera && !explicita) {
    return "fuera_de_europa";
  }
  for (const zona of ZONAS_EN_ORDEN) {
    if (contieneAlguna(parteNormalizada, perfil.ubicacion.zonas[zona])) {
      return zona;
    }
  }
  return fuera ? "fuera_de_europa" : null;
}

function nivelDe(modalidad: Modalidad, zona: ZonaGeografica | null): NivelUbicacion {
  if (modalidad === "remoto") {
    switch (zona) {
      case "granada":
      case "andalucia":
      case "espana":
        return "remoto_espana";
      case "europa":
        return "remoto_europa";
      case "fuera_de_europa":
        return "remoto_fuera_de_europa";
      case null:
        return "remoto_global";
    }
  }
  return zona ?? "desconocida";
}

function clasificarParte(parte: string, perfil: Perfil): ClasificacionUbicacion {
  const parteNormalizada = normalizarTexto(parte);
  const modalidad = modalidadDe(parteNormalizada);
  const zona = zonaDe(parteNormalizada, perfil);
  return { nivel: nivelDe(modalidad, zona), modalidad, parte };
}

// Peso de una parte para elegir la mejor cuando la oferta lista varias. Fuera de
// Europa va por debajo de todo; una parte no reconocida, por debajo de cualquier
// nivel reconocido pero por encima de fuera de Europa.
function prioridadDe(nivel: NivelUbicacion, perfil: Perfil): number {
  if (nivel === "fuera_de_europa" || nivel === "remoto_fuera_de_europa") {
    return -1;
  }
  if (nivel === "desconocida") {
    return -0.5;
  }
  return perfil.baremo.factores.ubicacion[nivel];
}

export function clasificarUbicacion(
  ubicacion: string | null | undefined,
  perfil: Perfil,
): ClasificacionUbicacion {
  if (ubicacion === null || ubicacion === undefined) {
    return CLASIFICACION_VACIA;
  }

  const partes = ubicacion
    .split(/[;|\r\n]/)
    .map((parte) => parte.trim())
    .filter((parte) => parte.length > 0);

  let elegida: ClasificacionUbicacion | undefined;
  for (const parte of partes) {
    const clasificada = clasificarParte(parte, perfil);
    if (elegida === undefined || prioridadDe(clasificada.nivel, perfil) > prioridadDe(elegida.nivel, perfil)) {
      elegida = clasificada;
    }
  }
  return elegida ?? CLASIFICACION_VACIA;
}
