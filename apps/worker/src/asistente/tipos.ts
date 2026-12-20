// Constantes y tipos compartidos del asistente (ADR-0006). Sin logica.

// Lista cerrada de herramientas de lectura que sirve el worker (issue 143).
export const HERRAMIENTAS_LECTURA = [
  "buscar_ofertas",
  "ver_oferta",
  "ver_puntuacion",
  "contar_ofertas",
  "ver_perfil",
] as const;

// Herramientas de propuesta: solo registran una fila `propuesta`, nunca ejecutan nada (issue 145).
// `proponer_recalculo` llega en la issue 146; hasta entonces no existe.
export const HERRAMIENTAS_PROPUESTA = ["proponer_cambio_estado"] as const;

// Lista total y cerrada que usan `--allowedTools`, el servidor MCP y `ejecutarHerramienta`.
export const HERRAMIENTAS_ASISTENTE = [...HERRAMIENTAS_LECTURA, ...HERRAMIENTAS_PROPUESTA] as const;

export type NombreHerramienta = (typeof HERRAMIENTAS_ASISTENTE)[number];

// Nombre del unico servidor MCP del CLI. El CLI expone cada herramienta como
// `mcp__<servidor>__<herramienta>`.
export const NOMBRE_SERVIDOR_MCP = "asistente";

export function nombreHerramientaMcp(nombre: NombreHerramienta): string {
  return `mcp__${NOMBRE_SERVIDOR_MCP}__${nombre}`;
}

// Herramientas propias del CLI que se vetan de forma explicita (ADR-0006, punto 3).
export const HERRAMIENTAS_VETADAS = [
  "Bash",
  "Read",
  "Write",
  "Edit",
  "Glob",
  "Grep",
  "WebFetch",
  "WebSearch",
  "NotebookEdit",
  "Task",
  "Agent",
] as const;

// Limites comunes (ADR-0006, punto 2).
export const MAX_CARACTERES_RESPUESTA_HERRAMIENTA = 12_000;
export const MAX_CARACTERES_MENSAJE = 2_000;
export const MAX_CARACTERES_RESPUESTA = 4_000;
export const MAX_CARACTERES_DESCRIPCION = 6_000;

// Una sesion sin actividad durante este tiempo no se retoma (duracion de la cookie).
export const INACTIVIDAD_SESION_MS = 12 * 60 * 60 * 1000;

// Version del CLI con la que se probaron las opciones fijas (ver docs/operaciones/asistente-interno.md).
export const VERSION_CLI_PROBADA = "2.1.353";

export interface ConfigAsistente {
  activo: boolean;
  // Secreto compartido con la web (al menos 32 bytes). Nunca se imprime.
  secreto: string;
  puerto: number;
  maxMensajesSesion: number;
  maxMensajesDia: number;
  reservaPuntuacion: number;
  maxTurnos: number;
  timeoutMs: number;
  modelo: string;
  ejecutable: string;
}

export type RazonTope = "tope_sesion" | "tope_dia" | "tope_global" | "ocupado";

export type ResultadoHerramienta = { ok: true; texto: string } | { ok: false; error: string };
