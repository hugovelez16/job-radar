import { contarLlamadasAsistenteDesde, contarPuntuacionesDesde, type Db } from "@job-radar/db";
import { TopeDiario } from "./claude.js";

// Tope diario de llamadas a claude -p, persistido en base de datos.
//
// LIMITACION (decision del propietario, issue 49): de la puntuacion solo cuentan
// las llamadas que han producido puntuacion, es decir, las filas de `puntuaciones`
// del dia UTC en curso. Las llamadas fallidas (resultado sin_puntuar) no dejan
// fila y, tras un reinicio, no cuentan. Por eso un crash-loop con fallos puede
// superar el tope diario.
//
// El asistente (ADR-0006, punto 7) comparte este tope: se suman las llamadas del
// asistente del dia UTC (filas `asistente_mensajes` de rol `asistente`, de
// cualquier resultado, porque su fila se registra antes de lanzar el CLI). Los
// recalculos de puntuacion se anadiran en la issue 146.

// Devuelve las 00:00:00.000 UTC del dia UTC de `ahora`. No modifica la fecha recibida.
export function inicioDiaUtc(ahora: Date): Date {
  return new Date(
    Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth(), ahora.getUTCDate(), 0, 0, 0, 0),
  );
}

export interface OpcionesTopeDiario {
  db: Db;
  maximo: number;
  ahora?: () => Date;
}

// Crea un TopeDiario que parte de las puntuaciones y las llamadas del asistente ya
// persistidas hoy (dia UTC).
export async function crearTopeDiario({
  db,
  maximo,
  ahora = () => new Date(),
}: OpcionesTopeDiario): Promise<TopeDiario> {
  const inicio = inicioDiaUtc(ahora());
  const [puntuaciones, asistente] = await Promise.all([
    contarPuntuacionesDesde(db, inicio),
    contarLlamadasAsistenteDesde(db, inicio),
  ]);
  return new TopeDiario(maximo, ahora, puntuaciones + asistente);
}
