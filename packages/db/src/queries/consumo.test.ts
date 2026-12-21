import { getTableColumns } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  captureSqlState,
  openTestDb,
  truncateTables,
  type Db,
  type TestDb,
} from "../../tests/helpers";
import { consumoClaude } from "../schema";
import { FINALIDADES_CONSUMO, registrarConsumo, resumirConsumoDesde } from "./consumo";

// SQLSTATE de violacion de CHECK de PostgreSQL.
const CHECK_VIOLATION = "23514";

const CERO_POR_FINALIDAD = {
  extraccion: { llamadas: 0, tokensEntrada: 0, tokensSalida: 0 },
  cribado: { llamadas: 0, tokensEntrada: 0, tokensSalida: 0 },
  asistente: { llamadas: 0, tokensEntrada: 0, tokensSalida: 0 },
  limpieza: { llamadas: 0, tokensEntrada: 0, tokensSalida: 0 },
  redaccion: { llamadas: 0, tokensEntrada: 0, tokensSalida: 0 },
};

describe("FINALIDADES_CONSUMO", () => {
  it("lista las cinco finalidades de consumo en el orden fijado", () => {
    expect([...FINALIDADES_CONSUMO]).toEqual([
      "extraccion",
      "cribado",
      "asistente",
      "limpieza",
      "redaccion",
    ]);
  });
});

describe("consumo_claude (esquema)", () => {
  it("no tiene columnas de texto de ofertas ni de mensajes", () => {
    // getTableColumns devuelve solo las columnas; Object.keys tambien recoge metadatos de la tabla.
    const columnas = Object.keys(getTableColumns(consumoClaude));

    expect(columnas).not.toContain("texto");
    expect(columnas).not.toContain("oferta_id");
    expect(columnas).not.toContain("ofertaId");
    expect(columnas.sort()).toEqual(
      [
        "id",
        "finalidad",
        "tokensEntrada",
        "tokensSalida",
        "costeUsd",
        "creadoEn",
      ].sort(),
    );
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("consultas de consumo de Claude", () => {
  let base: TestDb;
  let db: Db;

  beforeAll(async () => {
    base = await openTestDb();
    db = base.db;
  }, 60_000);

  beforeEach(async () => {
    await truncateTables(db);
  });

  afterAll(async () => {
    await base.close();
  });

  it("devuelve ceros con todas las finalidades presentes si no hay filas", async () => {
    expect(await resumirConsumoDesde(db, new Date("2000-01-01T00:00:00Z"))).toEqual({
      llamadas: 0,
      tokensEntrada: 0,
      tokensSalida: 0,
      tokensTotales: 0,
      porFinalidad: CERO_POR_FINALIDAD,
    });
  });

  it("suma llamadas y tokens por finalidad y en total, con numeros JS", async () => {
    const desde = new Date("2026-12-20T00:00:00Z");
    const dentro = new Date("2026-12-20T10:00:00Z");

    await registrarConsumo(db, {
      finalidad: "extraccion",
      tokensEntrada: 1000,
      tokensSalida: 200,
      costeUsd: "0.012000",
      creadoEn: dentro,
    });
    await registrarConsumo(db, {
      finalidad: "extraccion",
      tokensEntrada: 500,
      tokensSalida: 100,
      costeUsd: "0.006000",
      creadoEn: dentro,
    });
    await registrarConsumo(db, {
      finalidad: "cribado",
      tokensEntrada: 3000,
      tokensSalida: 40,
      costeUsd: "0.030000",
      creadoEn: dentro,
    });
    await registrarConsumo(db, {
      finalidad: "asistente",
      tokensEntrada: 800,
      tokensSalida: 900,
      costeUsd: null,
      creadoEn: dentro,
    });

    const resumen = await resumirConsumoDesde(db, desde);

    expect(resumen).toEqual({
      llamadas: 4,
      tokensEntrada: 5300,
      tokensSalida: 1240,
      tokensTotales: 6540,
      porFinalidad: {
        extraccion: { llamadas: 2, tokensEntrada: 1500, tokensSalida: 300 },
        cribado: { llamadas: 1, tokensEntrada: 3000, tokensSalida: 40 },
        asistente: { llamadas: 1, tokensEntrada: 800, tokensSalida: 900 },
        limpieza: { llamadas: 0, tokensEntrada: 0, tokensSalida: 0 },
        redaccion: { llamadas: 0, tokensEntrada: 0, tokensSalida: 0 },
      },
    });
    expect(typeof resumen.tokensTotales).toBe("number");
    expect(typeof resumen.porFinalidad.cribado.tokensEntrada).toBe("number");
  });

  it("registra la finalidad redaccion y la suma en su fila y en el total", async () => {
    const desde = new Date("2026-12-20T00:00:00Z");
    const dentro = new Date("2026-12-20T11:00:00Z");

    await registrarConsumo(db, {
      finalidad: "redaccion",
      tokensEntrada: 2000,
      tokensSalida: 250,
      costeUsd: "0.012300",
      creadoEn: dentro,
    });
    await registrarConsumo(db, {
      finalidad: "cribado",
      tokensEntrada: 100,
      tokensSalida: 10,
      costeUsd: null,
      creadoEn: dentro,
    });

    const resumen = await resumirConsumoDesde(db, desde);

    expect(resumen.porFinalidad.redaccion).toEqual({
      llamadas: 1,
      tokensEntrada: 2000,
      tokensSalida: 250,
    });
    expect(resumen).toMatchObject({
      llamadas: 2,
      tokensEntrada: 2100,
      tokensSalida: 260,
      tokensTotales: 2360,
    });
  });

  it("registra la fecha actual cuando no se indica creadoEn", async () => {
    await registrarConsumo(db, {
      finalidad: "limpieza",
      tokensEntrada: 10,
      tokensSalida: 5,
      costeUsd: null,
    });

    const resumen = await resumirConsumoDesde(db, new Date(Date.now() - 60_000));

    expect(resumen.llamadas).toBe(1);
    expect(resumen.porFinalidad.limpieza).toEqual({
      llamadas: 1,
      tokensEntrada: 10,
      tokensSalida: 5,
    });
  });

  it("excluye las filas anteriores a desde", async () => {
    const desde = new Date("2026-12-20T00:00:00Z");

    await registrarConsumo(db, {
      finalidad: "cribado",
      tokensEntrada: 7000,
      tokensSalida: 700,
      costeUsd: "0.070000",
      creadoEn: new Date("2026-12-19T23:59:59.999Z"),
    });
    await registrarConsumo(db, {
      finalidad: "cribado",
      tokensEntrada: 11,
      tokensSalida: 2,
      costeUsd: "0.000100",
      creadoEn: new Date("2026-12-20T00:00:01Z"),
    });

    const resumen = await resumirConsumoDesde(db, desde);

    expect(resumen.llamadas).toBe(1);
    expect(resumen.tokensEntrada).toBe(11);
    expect(resumen.tokensSalida).toBe(2);
    expect(resumen.porFinalidad.cribado).toEqual({
      llamadas: 1,
      tokensEntrada: 11,
      tokensSalida: 2,
    });
  });

  it("incluye una fila creada exactamente en desde", async () => {
    const desde = new Date("2026-12-20T12:00:00.000Z");

    await registrarConsumo(db, {
      finalidad: "asistente",
      tokensEntrada: 250,
      tokensSalida: 60,
      costeUsd: "0.002000",
      creadoEn: desde,
    });

    const resumen = await resumirConsumoDesde(db, desde);

    expect(resumen.llamadas).toBe(1);
    expect(resumen.tokensTotales).toBe(310);
    expect(resumen.porFinalidad.asistente.llamadas).toBe(1);
  });

  it("admite coste nulo y lo guarda como NULL", async () => {
    await registrarConsumo(db, {
      finalidad: "extraccion",
      tokensEntrada: 90,
      tokensSalida: 30,
      costeUsd: null,
      creadoEn: new Date("2026-12-20T08:00:00Z"),
    });

    const filas = await db.select().from(consumoClaude);

    expect(filas).toHaveLength(1);
    expect(filas[0]?.costeUsd).toBeNull();
    expect(filas[0]?.tokensEntrada).toBe(90);
    expect(filas[0]?.tokensSalida).toBe(30);

    const resumen = await resumirConsumoDesde(db, new Date("2026-12-20T00:00:00Z"));
    expect(resumen.tokensTotales).toBe(120);
  });

  it("rechaza tokens negativos con una violacion de CHECK", async () => {
    const creadoEn = new Date("2026-12-20T08:00:00Z");

    expect(
      await captureSqlState(
        db.insert(consumoClaude).values({
          finalidad: "cribado",
          tokensEntrada: -1,
          tokensSalida: 0,
          creadoEn,
        }),
      ),
    ).toBe(CHECK_VIOLATION);

    expect(
      await captureSqlState(
        db.insert(consumoClaude).values({
          finalidad: "cribado",
          tokensEntrada: 0,
          tokensSalida: -5,
          creadoEn,
        }),
      ),
    ).toBe(CHECK_VIOLATION);
  });
});
