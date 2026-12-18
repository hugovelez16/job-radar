import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { contarPuntuacionesDesde } from "../src/queries/puntuaciones";
import {
  insertarEmpresa,
  insertarOferta,
  insertarPuntuacion,
  openTestDb,
  truncateTables,
  type Db,
  type TestDb,
} from "./helpers";

describe.skipIf(!process.env.TEST_DATABASE_URL)("contarPuntuacionesDesde", () => {
  let base: TestDb;
  let db: Db;
  let empresaId: number;
  let contadorOfertas: number;

  beforeAll(async () => {
    base = await openTestDb();
    db = base.db;
  }, 60_000);

  beforeEach(async () => {
    await truncateTables(db);
    empresaId = await insertarEmpresa(db, {
      nombre: "Acme",
      estado: "aprobada",
      ats: "greenhouse",
      atsSlug: "acme",
    });
    contadorOfertas = 0;
  });

  afterAll(async () => {
    await base.close();
  });

  // Crea una oferta nueva y una puntuacion con la fecha indicada.
  async function puntuar(creadaEn: Date): Promise<void> {
    contadorOfertas += 1;
    const ofertaId = await insertarOferta(db, {
      empresaId,
      idExterno: String(contadorOfertas),
      url: `https://example.com/ofertas/${contadorOfertas}`,
    });
    await insertarPuntuacion(db, { ofertaId, creadaEn });
  }

  it("devuelve 0 cuando no hay puntuaciones", async () => {
    const total = await contarPuntuacionesDesde(db, new Date("2026-03-15T00:00:00.000Z"));

    expect(total).toBe(0);
  });

  it("cuenta solo las puntuaciones con creada_en >= desde", async () => {
    const desde = new Date("2026-03-15T00:00:00.000Z");
    await puntuar(new Date("2026-03-14T23:59:59.999Z"));
    await puntuar(new Date("2026-03-15T00:00:00.000Z"));

    const total = await contarPuntuacionesDesde(db, desde);

    expect(total).toBe(1);
  });

  it("cuenta las puntuaciones de varias ofertas dentro del rango", async () => {
    const desde = new Date("2026-03-15T00:00:00.000Z");
    await puntuar(new Date("2026-03-15T01:00:00.000Z"));
    await puntuar(new Date("2026-03-15T09:30:00.000Z"));
    await puntuar(new Date("2026-03-15T23:59:59.999Z"));
    await puntuar(new Date("2026-03-14T20:00:00.000Z"));

    const total = await contarPuntuacionesDesde(db, desde);

    expect(total).toBe(3);
  });
});
