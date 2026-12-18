import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  insertarEmpresa,
  insertarOferta,
  openTestDb,
  truncateTables,
  type Db,
  type TestDb,
} from "../../tests/helpers";
import { estadosOferta, puntuaciones, type EstadoOferta } from "../schema";
import { listarOfertas } from "./lista-ofertas";

type Estado = EstadoOferta["estado"];

describe.skipIf(!process.env.TEST_DATABASE_URL)("listarOfertas", () => {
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

  async function puntuar(
    ofertaId: number,
    valor: number,
    creadaEn = new Date("2026-01-10T09:00:00Z"),
  ): Promise<void> {
    await db
      .insert(puntuaciones)
      .values({ ofertaId, puntuacion: valor, motivo: "Motivo de prueba", creadaEn });
  }

  async function fijarEstado(ofertaId: number, estado: Estado): Promise<void> {
    await db.insert(estadosOferta).values({ ofertaId, estado });
  }

  it("devuelve titulo, empresa, ubicacion y sueldo de cada oferta", async () => {
    const id = await insertarOferta(db, {
      empresaId,
      titulo: "Backend Node",
      ubicacion: "Madrid",
      sueldo: "45.000 EUR",
    });

    expect(await listarOfertas(db)).toEqual([
      {
        id,
        titulo: "Backend Node",
        empresa: "Acme",
        ubicacion: "Madrid",
        sueldo: "45.000 EUR",
        puntuacion: null,
        estado: "nueva",
      },
    ]);
  });

  it("devuelve ubicacion y sueldo nulos cuando la oferta no los tiene", async () => {
    await insertarOferta(db, { empresaId });

    const [fila] = await listarOfertas(db);

    expect(fila).toMatchObject({ ubicacion: null, sueldo: null });
  });

  it("devuelve una lista vacia si no hay ofertas", async () => {
    expect(await listarOfertas(db)).toEqual([]);
  });

  it("usa la puntuacion mas reciente de la oferta", async () => {
    const id = await insertarOferta(db, { empresaId });
    await puntuar(id, 30, new Date("2026-01-10T09:00:00Z"));
    await puntuar(id, 80, new Date("2026-02-10T09:00:00Z"));

    const [fila] = await listarOfertas(db);

    expect(fila?.puntuacion).toBe(80);
  });

  it("ordena por puntuacion descendente, con las nulas al final y luego por id descendente", async () => {
    const a = await insertarOferta(db, { empresaId, idExterno: "a" });
    const b = await insertarOferta(db, { empresaId, idExterno: "b" });
    const c = await insertarOferta(db, { empresaId, idExterno: "c" });
    const d = await insertarOferta(db, { empresaId, idExterno: "d" });
    await puntuar(a, 50);
    await puntuar(c, 90);
    await puntuar(d, 50);

    const ids = (await listarOfertas(db)).map((fila) => fila.id);

    // c (90), luego d y a (50, desempate por id descendente), y b sin puntuacion.
    expect(ids).toEqual([c, d, a, b]);
  });

  it("excluye las ofertas desaparecidas", async () => {
    const visible = await insertarOferta(db, { empresaId, idExterno: "visible" });
    await insertarOferta(db, { empresaId, idExterno: "oculta", desaparecida: true });

    const ids = (await listarOfertas(db)).map((fila) => fila.id);

    expect(ids).toEqual([visible]);
  });

  it("sin filtro devuelve las ofertas de todos los estados con su estado", async () => {
    const a = await insertarOferta(db, { empresaId, idExterno: "a" });
    const b = await insertarOferta(db, { empresaId, idExterno: "b" });
    await fijarEstado(b, "descartada");

    const filas = await listarOfertas(db);

    expect(filas.map((fila) => [fila.id, fila.estado])).toEqual(
      expect.arrayContaining([
        [a, "nueva"],
        [b, "descartada"],
      ]),
    );
    expect(filas).toHaveLength(2);
  });

  it("filtra por estado", async () => {
    await insertarOferta(db, { empresaId, idExterno: "a" });
    const b = await insertarOferta(db, { empresaId, idExterno: "b" });
    const c = await insertarOferta(db, { empresaId, idExterno: "c" });
    await fijarEstado(b, "interesa");
    await fijarEstado(c, "descartada");

    const filas = await listarOfertas(db, { estado: "interesa" });

    expect(filas.map((fila) => [fila.id, fila.estado])).toEqual([[b, "interesa"]]);
  });

  it("el filtro 'nueva' incluye las ofertas sin fila en estados_oferta", async () => {
    const sinFila = await insertarOferta(db, { empresaId, idExterno: "a" });
    const interesa = await insertarOferta(db, { empresaId, idExterno: "b" });
    await fijarEstado(interesa, "interesa");

    const ids = (await listarOfertas(db, { estado: "nueva" })).map((fila) => fila.id);

    expect(ids).toEqual([sinFila]);
  });

  it("el filtro de estado tambien excluye las ofertas desaparecidas", async () => {
    const oculta = await insertarOferta(db, {
      empresaId,
      idExterno: "oculta",
      desaparecida: true,
    });
    await fijarEstado(oculta, "interesa");

    expect(await listarOfertas(db, { estado: "interesa" })).toEqual([]);
  });
});
