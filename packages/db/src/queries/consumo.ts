import { gte, sql } from "drizzle-orm";
import type { Db } from "../client.js";
import { consumoClaude, finalidadConsumoEnum } from "../schema.js";

export type FinalidadConsumo = (typeof finalidadConsumoEnum.enumValues)[number];

/** Finalidades de consumo de `claude -p`, en el orden fijado para los resumenes. */
export const FINALIDADES_CONSUMO: readonly FinalidadConsumo[] = [
  "extraccion",
  "cribado",
  "asistente",
  "limpieza",
  "redaccion",
];

export interface TotalesConsumo {
  llamadas: number;
  tokensEntrada: number;
  tokensSalida: number;
}

export interface ResumenConsumo extends TotalesConsumo {
  tokensTotales: number;
  porFinalidad: Record<FinalidadConsumo, TotalesConsumo>;
}

export interface NuevoRegistroConsumo {
  finalidad: FinalidadConsumo;
  tokensEntrada: number;
  tokensSalida: number;
  /** Coste en dolares como texto decimal (numeric), o null si no se conoce. */
  costeUsd: string | null;
  /** Momento de la llamada. Si no se indica, lo fija la base de datos (now()). */
  creadoEn?: Date;
}

/** Registra una llamada a `claude -p` con sus tokens y su coste. No guarda texto. */
export async function registrarConsumo(db: Db, datos: NuevoRegistroConsumo): Promise<void> {
  await db.insert(consumoClaude).values({
    finalidad: datos.finalidad,
    tokensEntrada: datos.tokensEntrada,
    tokensSalida: datos.tokensSalida,
    costeUsd: datos.costeUsd,
    creadoEn: datos.creadoEn,
  });
}

function totalesVacios(): Record<FinalidadConsumo, TotalesConsumo> {
  return {
    extraccion: { llamadas: 0, tokensEntrada: 0, tokensSalida: 0 },
    cribado: { llamadas: 0, tokensEntrada: 0, tokensSalida: 0 },
    asistente: { llamadas: 0, tokensEntrada: 0, tokensSalida: 0 },
    limpieza: { llamadas: 0, tokensEntrada: 0, tokensSalida: 0 },
    redaccion: { llamadas: 0, tokensEntrada: 0, tokensSalida: 0 },
  };
}

/**
 * Suma las llamadas y los tokens creados desde `desde` (incluido), por finalidad y en total.
 * Todas las finalidades siempre aparecen, aunque no tengan filas.
 */
export async function resumirConsumoDesde(db: Db, desde: Date): Promise<ResumenConsumo> {
  const filas = await db
    .select({
      finalidad: consumoClaude.finalidad,
      llamadas: sql<number>`count(*)::int`,
      tokensEntrada: sql<number>`coalesce(sum(${consumoClaude.tokensEntrada}), 0)::float8`,
      tokensSalida: sql<number>`coalesce(sum(${consumoClaude.tokensSalida}), 0)::float8`,
    })
    .from(consumoClaude)
    .where(gte(consumoClaude.creadoEn, desde))
    .groupBy(consumoClaude.finalidad);

  const porFinalidad = totalesVacios();
  for (const fila of filas) {
    porFinalidad[fila.finalidad] = {
      llamadas: Number(fila.llamadas),
      tokensEntrada: Number(fila.tokensEntrada),
      tokensSalida: Number(fila.tokensSalida),
    };
  }

  const totales = FINALIDADES_CONSUMO.map((f) => porFinalidad[f]).reduce<TotalesConsumo>(
    (acc, t) => ({
      llamadas: acc.llamadas + t.llamadas,
      tokensEntrada: acc.tokensEntrada + t.tokensEntrada,
      tokensSalida: acc.tokensSalida + t.tokensSalida,
    }),
    { llamadas: 0, tokensEntrada: 0, tokensSalida: 0 },
  );

  return {
    ...totales,
    tokensTotales: totales.tokensEntrada + totales.tokensSalida,
    porFinalidad,
  };
}
