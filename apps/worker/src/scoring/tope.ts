import { contarPuntuacionesDesde, type Db } from "@job-radar/db";
import { TopeDiario } from "./claude.js";

// Tope diario de llamadas a claude -p, persistido en base de datos.
//
// LIMITACION (decision del propietario, issue 49): el tope cuenta solo las
// llamadas que han producido puntuacion, es decir, las filas de `puntuaciones`
// del dia UTC en curso. Las llamadas fallidas (resultado sin_puntuar) no dejan
// fila y, tras un reinicio, no cuentan. Por eso un crash-loop con fallos puede
// superar el tope diario.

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

// Crea un TopeDiario que parte de las puntuaciones ya persistidas hoy (dia UTC).
export async function crearTopeDiario({
  db,
  maximo,
  ahora = () => new Date(),
}: OpcionesTopeDiario): Promise<TopeDiario> {
  const usadas = await contarPuntuacionesDesde(db, inicioDiaUtc(ahora()));
  return new TopeDiario(maximo, ahora, usadas);
}
