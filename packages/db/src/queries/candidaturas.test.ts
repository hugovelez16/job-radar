import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  insertarEmpresa,
  insertarOferta,
  openTestDb,
  truncateTables,
  type Db,
  type TestDb,
} from "../../tests/helpers";
import { estadosOferta, type EstadoOferta, type NuevoEstadoOferta } from "../schema";
import { listarCandidaturas } from "./candidaturas";

type Estado = EstadoOferta["estado"];

describe.skipIf(!process.env.TEST_DATABASE_URL)("listarCandidaturas", () => {
  let base: TestDb;
  let db: Db;
  let empresaId: number;

  beforeAll(async () => {
    base = await openTestDb();
    db = base.db;
  }, 60_000);

  beforeEach(async () => {
    await truncateTables(db);
    empresaId = await insertarEmpresa(db, { nombre: "Acme" });
  });

  afterAll(async () => {
    await base.close();
  });

  async function fijarEstado(
    ofertaId: number,
    estado: Estado,
    extra: Partial<NuevoEstadoOferta> = {},
  ): Promise<void> {
    await db.insert(estadosOferta).values({ ofertaId, estado, ...extra });
  }

  it("devuelve las ofertas aplicadas y en entrevista con empresa, titulo, url, estado y notas", async () => {
    const aplicada = await insertarOferta(db, {
      empresaId,
      titulo: "Backend Node",
      url: "https://example.com/ofertas/1",
    });
    const entrevista = await insertarOferta(db, {
      empresaId,
      idExterno: "2",
      titulo: "Data engineer",
      url: "https://example.com/ofertas/2",
    });
    await fijarEstado(aplicada, "aplicada", { notas: "CV enviado: 2026-03-05" });
    await fijarEstado(entrevista, "entrevista", { notas: null });

    const candidaturas = await listarCandidaturas(db);

    expect(candidaturas).toHaveLength(2);
    expect(candidaturas).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: aplicada,
          empresa: "Acme",
          titulo: "Backend Node",
          url: "https://example.com/ofertas/1",
          estado: "aplicada",
          notas: "CV enviado: 2026-03-05",
        }),
        expect.objectContaining({
          id: entrevista,
          empresa: "Acme",
          titulo: "Data engineer",
          url: "https://example.com/ofertas/2",
          estado: "entrevista",
          notas: null,
        }),
      ]),
    );
    for (const candidatura of candidaturas) {
      expect(candidatura.actualizadoEn).toBeInstanceOf(Date);
    }
  });

  it.each(["nueva", "interesa", "descartada"] as const)(
    "excluye las ofertas en estado '%s'",
    async (estado) => {
      const id = await insertarOferta(db, { empresaId });
      await fijarEstado(id, estado);

      expect(await listarCandidaturas(db)).toEqual([]);
    },
  );

  it("excluye las ofertas sin fila en estados_oferta", async () => {
    await insertarOferta(db, { empresaId });

    expect(await listarCandidaturas(db)).toEqual([]);
  });

  it("incluye las ofertas desaparecidas", async () => {
    const id = await insertarOferta(db, { empresaId, desaparecida: true });
    await fijarEstado(id, "aplicada");

    const candidaturas = await listarCandidaturas(db);

    expect(candidaturas).toHaveLength(1);
    expect(candidaturas[0]).toMatchObject({ id, estado: "aplicada" });
  });

  it("devuelve lista vacia si no hay ninguna candidatura", async () => {
    expect(await listarCandidaturas(db)).toEqual([]);
  });

  it("ordena por actualizadoEn descendente y filtra antes de ordenar", async () => {
    const antigua = await insertarOferta(db, { empresaId, idExterno: "1" });
    const reciente = await insertarOferta(db, { empresaId, idExterno: "2" });
    const descartada = await insertarOferta(db, { empresaId, idExterno: "3" });
    const intermedia = await insertarOferta(db, { empresaId, idExterno: "4" });
    await fijarEstado(antigua, "aplicada", { actualizadoEn: new Date("2026-01-10T09:00:00Z") });
    await fijarEstado(reciente, "entrevista", { actualizadoEn: new Date("2026-03-10T09:00:00Z") });
    await fijarEstado(descartada, "descartada", { actualizadoEn: new Date("2026-04-10T09:00:00Z") });
    await fijarEstado(intermedia, "aplicada", { actualizadoEn: new Date("2026-02-10T09:00:00Z") });

    const ids = (await listarCandidaturas(db)).map((candidatura) => candidatura.id);

    expect(ids).toEqual([reciente, intermedia, antigua]);
  });

  it("en empate de actualizadoEn ordena por id descendente", async () => {
    const mismaFecha = new Date("2026-02-10T09:00:00Z");
    const primera = await insertarOferta(db, { empresaId, idExterno: "1" });
    const segunda = await insertarOferta(db, { empresaId, idExterno: "2" });
    await fijarEstado(primera, "aplicada", { actualizadoEn: mismaFecha });
    await fijarEstado(segunda, "aplicada", { actualizadoEn: mismaFecha });

    const ids = (await listarCandidaturas(db)).map((candidatura) => candidatura.id);

    expect(ids).toEqual([segunda, primera]);
  });
});
