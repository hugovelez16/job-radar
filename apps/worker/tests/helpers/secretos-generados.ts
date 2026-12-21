import { randomBytes, randomInt } from "node:crypto";

// Valor aleatorio generado al ejecutar el test (regla 8: nunca literales).
export function secretoGenerado(bytes = 24): string {
  return randomBytes(bytes).toString("base64url");
}

// Entorno de prueba con un valor generado por cada variable sensible.
// Ninguno es un literal: cambia en cada ejecucion.
export function entornoConSecretos(): Record<string, string> {
  const contrasena = secretoGenerado();
  return {
    TELEGRAM_BOT_TOKEN: `${randomInt(100_000_000, 999_999_999)}:${secretoGenerado(27).slice(0, 35)}`,
    CLAUDE_CODE_OAUTH_TOKEN: `sk-ant-oat01-${secretoGenerado(40)}`,
    DATABASE_URL: `postgres://job_radar:${contrasena}@db.invalid:5432/job_radar_prueba`,
    TOTP_SECRET: secretoGenerado(),
    COOKIE_SECRET: secretoGenerado(),
    ASISTENTE_SECRETO_INTERNO: secretoGenerado(),
    INCIDENCIAS_API_TOKEN: secretoGenerado(),
    JOB_RADAR_CORREO_CONTRASENA: secretoGenerado(),
  };
}
