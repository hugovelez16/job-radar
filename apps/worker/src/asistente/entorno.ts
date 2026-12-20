// Entornos de los procesos del asistente (ADR-0006, punto 3). Lista blanca: nada del entorno del
// worker pasa si no esta aqui (sin TELEGRAM_*, DATABASE_URL, POSTGRES_*, JOB_RADAR_* ni el secreto
// interno).

export const VARIABLES_PERMITIDAS_CLI: readonly string[] = [
  "PATH",
  "LANG",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "DISABLE_AUTOUPDATER",
  "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC",
  "HOME",
];

export const VARIABLES_PERMITIDAS_SERVIDOR: readonly string[] = [
  "ASISTENTE_SOCKET",
  "ASISTENTE_TOKEN_TURNO",
];

const HEREDADAS = ["PATH", "LANG", "CLAUDE_CODE_OAUTH_TOKEN"] as const;

// HOME apunta a un directorio temporal vacio, no al del worker.
export function entornoCli(env: NodeJS.ProcessEnv, homeTemporal: string): NodeJS.ProcessEnv {
  const resultado: NodeJS.ProcessEnv = {};
  for (const variable of HEREDADAS) {
    const valor = env[variable];
    if (valor !== undefined) {
      resultado[variable] = valor;
    }
  }
  resultado.DISABLE_AUTOUPDATER = "1";
  resultado.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = "1";
  resultado.HOME = homeTemporal;
  return resultado;
}

export function entornoServidorHerramientas(opciones: {
  socket: string;
  token: string;
}): NodeJS.ProcessEnv {
  return {
    ASISTENTE_SOCKET: opciones.socket,
    ASISTENTE_TOKEN_TURNO: opciones.token,
  };
}

// Claves del entorno que no estan en la lista. Vacio si el entorno cumple.
export function variablesNoPermitidas(
  entorno: NodeJS.ProcessEnv,
  permitidas: readonly string[],
): string[] {
  return Object.keys(entorno).filter((clave) => !permitidas.includes(clave));
}
