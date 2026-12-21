import {
  contarLlamadasAsistenteDesde,
  contarLlamadasExtraccionDesde,
  contarRecalculosDesde,
  resumirConsumoDesde,
  type Db,
} from "@job-radar/db";
import { TopeDiario } from "./claude.js";

// Tope diario de llamadas a claude -p, persistido en base de datos.
//
// Cuentan las ofertas extraidas hoy (dia UTC) mas las puntuaciones legacy sin
// extraccion. LIMITACION (decision del propietario, issue 49): tras un reinicio,
// una llamada fallida no cuenta como llamada (no deja fila de extraccion ni de
// asistente), aunque sus tokens reales si cuentan desde consumo_claude. La
// estimacion sin usage no se persiste. Por eso un crash-loop con fallos puede
// superar el tope diario de llamadas.
//
// El asistente (ADR-0006, punto 7) comparte este tope: se suman las llamadas del
// asistente del dia UTC (filas `asistente_mensajes` de rol `asistente`, de
// cualquier resultado, porque su fila se registra antes de lanzar el CLI). Los
// recalculos de puntuacion desde el asistente (issue 146) suman las acciones
// `recalcular_puntuacion` ejecutadas hoy: cada una ya consumio una llamada en
// memoria, y tras un reinicio se recuentan desde la tabla de acciones.

// Devuelve las 00:00:00.000 UTC del dia UTC de `ahora`. No modifica la fecha recibida.
export function inicioDiaUtc(ahora: Date): Date {
  return new Date(
    Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth(), ahora.getUTCDate(), 0, 0, 0, 0),
  );
}

export interface OpcionesTopeDiario {
  db: Db;
  maximo: number;
  // Tope diario de tokens (CLAUDE_MAX_TOKENS_DIA). Ausente: no limita por tokens.
  maximoTokens?: number;
  ahora?: () => Date;
}

// Crea un TopeDiario que parte de las llamadas de extraccion y del asistente ya
// persistidas hoy (dia UTC) y de los tokens del dia en la tabla de consumo. Una
// reextraccion de una oferta sobrescribe `extraida_en`, por lo que cuenta una
// sola vez tras un reinicio (limitacion conocida junto a la de la issue 49).
export async function crearTopeDiario({
  db,
  maximo,
  maximoTokens,
  ahora = () => new Date(),
}: OpcionesTopeDiario): Promise<TopeDiario> {
  const inicio = inicioDiaUtc(ahora());
  const [extracciones, asistente, recalculos, consumo] = await Promise.all([
    contarLlamadasExtraccionDesde(db, inicio),
    contarLlamadasAsistenteDesde(db, inicio),
    contarRecalculosDesde(db, inicio),
    resumirConsumoDesde(db, inicio),
  ]);
  return new TopeDiario(maximo, ahora, extracciones + asistente + recalculos, {
    maximo: maximoTokens,
    usadosHoy: consumo.tokensTotales,
  });
}
