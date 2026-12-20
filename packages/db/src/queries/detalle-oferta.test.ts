import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  insertarEmpresa,
  insertarOferta,
  insertarPuntuacion,
  openTestDb,
  truncateTables,
  type Db,
  type TestDb,
} from "../../tests/helpers";
import {
  estadosOferta,
  ofertas,
  type DesglosePuntuacion,
  type EstadoOferta,
} from "../schema";
import { guardarEstadoYNotas, obtenerDetalleOferta } from "./detalle-oferta";
import { guardarPuntuacion } from "./puntuaciones";
import type { EstadoListaOferta } from "./lista-ofertas";

type Estado = EstadoOferta["estado"];

// Id que no corresponde a ninguna oferta. Tras truncar con RESTART IDENTITY no
// hay filas con este id.
const OFERTA_INEXISTENTE = 987654;

const ESTADOS: EstadoListaOferta[] = ["nueva", "interesa", "aplicada", "entrevista", "descartada"];

const DESGLOSE_PRUEBA: DesglosePuntuacion = {
  version: 1,
  prioridad: "sueldo",
  variables: [
    { variable: "puesto", peso: 25, factor: 0.53, puntos: 13.25, detalle: "aceptable" },
    { variable: "ubicacion", peso: 20, factor: 1, puntos: 20, detalle: "granada" },
  ],
  penalizaciones: [{ variable: "huso_no_compatible", puntos: 20, detalle: "no_compatible" }],
  total: 13,
};

describe.skipIf(!process.env.TEST_DATABASE_URL)("obtenerDetalleOferta", () => {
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

  async function fijarEstado(ofertaId: number, estado: Estado, notas: string | null = null) {
    await db.insert(estadosOferta).values({ ofertaId, estado, notas });
  }

  it("devuelve los datos de la oferta con empresa, puntuacion, estado y notas", async () => {
    const id = await insertarOferta(db, {
      empresaId,
      titulo: "Backend Node",
      ubicacion: "Madrid",
      sueldo: "45.000 EUR",
      url: "https://example.com/ofertas/1",
      texto: "Buscamos backend",
    });
    await insertarPuntuacion(db, {
      ofertaId: id,
      puntuacion: 72,
      motivo: "Encaja con el perfil",
      modelo: "modelo-de-prueba",
    });
    await fijarEstado(id, "interesa", "Revisar mañana");

    const detalle = await obtenerDetalleOferta(db, id);

    expect(detalle).toMatchObject({
      id,
      titulo: "Backend Node",
      empresa: "Acme",
      ubicacion: "Madrid",
      sueldo: "45.000 EUR",
      url: "https://example.com/ofertas/1",
      texto: "Buscamos backend",
      desaparecida: false,
      estado: "interesa",
      notas: "Revisar mañana",
      puntuacion: 72,
      motivo: "Encaja con el perfil",
      modelo: "modelo-de-prueba",
      modalidad: "desconocida",
    });
    expect(detalle?.primeraVez).toBeInstanceOf(Date);
    expect(detalle?.ultimaVez).toBeInstanceOf(Date);
  });

  it("usa la puntuacion mas reciente por creada_en y, en empate, por id descendente", async () => {
    const id = await insertarOferta(db, { empresaId });
    await insertarPuntuacion(db, {
      ofertaId: id,
      puntuacion: 30,
      motivo: "Antigua",
      creadaEn: new Date("2026-01-10T09:00:00Z"),
    });
    await insertarPuntuacion(db, {
      ofertaId: id,
      puntuacion: 80,
      motivo: "Reciente",
      modelo: "modelo-nuevo",
      creadaEn: new Date("2026-02-10T09:00:00Z"),
    });
    await insertarPuntuacion(db, {
      ofertaId: id,
      puntuacion: 65,
      motivo: "Misma fecha, id mayor",
      creadaEn: new Date("2026-02-10T09:00:00Z"),
    });

    const detalle = await obtenerDetalleOferta(db, id);

    expect(detalle).toMatchObject({ puntuacion: 65, motivo: "Misma fecha, id mayor" });
    expect(detalle?.modelo).toBeNull();
  });

  it("sin fila en estados_oferta devuelve estado 'nueva' y notas nulas", async () => {
    const id = await insertarOferta(db, { empresaId });

    const detalle = await obtenerDetalleOferta(db, id);

    expect(detalle).toMatchObject({ estado: "nueva", notas: null });
  });

  it("sin puntuacion devuelve puntuacion, motivo y modelo nulos", async () => {
    const id = await insertarOferta(db, { empresaId });

    const detalle = await obtenerDetalleOferta(db, id);

    expect(detalle).toMatchObject({ puntuacion: null, motivo: null, modelo: null });
  });

  it("devuelve ubicacion y sueldo nulos cuando la oferta no los tiene", async () => {
    const id = await insertarOferta(db, { empresaId });

    const detalle = await obtenerDetalleOferta(db, id);

    expect(detalle).toMatchObject({ ubicacion: null, sueldo: null });
  });

  it("devuelve las ofertas desaparecidas marcadas como tal", async () => {
    const id = await insertarOferta(db, { empresaId, desaparecida: true });

    const detalle = await obtenerDetalleOferta(db, id);

    expect(detalle).toMatchObject({ id, desaparecida: true });
  });

  it("devuelve el desglose guardado igual que se escribio", async () => {
    const id = await insertarOferta(db, { empresaId });
    await guardarPuntuacion(db, {
      ofertaId: id,
      puntuacion: 13,
      motivo: "Con desglose",
      modelo: "sonnet",
      desglose: DESGLOSE_PRUEBA,
    });

    const detalle = await obtenerDetalleOferta(db, id);

    expect(detalle).toMatchObject({ puntuacion: 13, motivo: "Con desglose" });
    expect(detalle?.desglose).toEqual(DESGLOSE_PRUEBA);
  });

  it("fila antigua sin desglose: desglose null y puntuacion y motivo normales", async () => {
    const id = await insertarOferta(db, { empresaId });
    await guardarPuntuacion(db, {
      ofertaId: id,
      puntuacion: 58,
      motivo: "Fila antigua",
      modelo: "sonnet",
    });

    const detalle = await obtenerDetalleOferta(db, id);

    expect(detalle).toMatchObject({
      puntuacion: 58,
      motivo: "Fila antigua",
      modelo: "sonnet",
      desglose: null,
    });
  });

  it("el desglose sale de la puntuacion mas reciente, aunque una anterior tenga desglose", async () => {
    const id = await insertarOferta(db, { empresaId });
    await insertarPuntuacion(db, {
      ofertaId: id,
      puntuacion: 40,
      motivo: "Antigua con desglose",
      desglose: DESGLOSE_PRUEBA,
      creadaEn: new Date("2026-01-10T09:00:00Z"),
    });
    await insertarPuntuacion(db, {
      ofertaId: id,
      puntuacion: 60,
      motivo: "Reciente sin desglose",
      creadaEn: new Date("2026-02-10T09:00:00Z"),
    });

    const detalle = await obtenerDetalleOferta(db, id);

    expect(detalle).toMatchObject({ puntuacion: 60, desglose: null });
  });

  it("devuelve el resumen de la puntuacion mas reciente", async () => {
    const id = await insertarOferta(db, { empresaId });
    await insertarPuntuacion(db, {
      ofertaId: id,
      puntuacion: 40,
      motivo: "Antigua",
      resumen: "Resumen antiguo.",
      creadaEn: new Date("2026-01-10T09:00:00Z"),
    });
    await insertarPuntuacion(db, {
      ofertaId: id,
      puntuacion: 60,
      motivo: "Reciente",
      resumen: "Resumen reciente.",
      creadaEn: new Date("2026-02-10T09:00:00Z"),
    });

    const detalle = await obtenerDetalleOferta(db, id);

    expect(detalle).toMatchObject({ puntuacion: 60, resumen: "Resumen reciente." });
  });

  it("sin puntuacion devuelve resumen null", async () => {
    const id = await insertarOferta(db, { empresaId });

    const detalle = await obtenerDetalleOferta(db, id);

    expect(detalle).toMatchObject({ resumen: null });
  });

  it("puntuacion sin resumen devuelve resumen null y la puntuacion normal", async () => {
    const id = await insertarOferta(db, { empresaId });
    await guardarPuntuacion(db, {
      ofertaId: id,
      puntuacion: 58,
      motivo: "Sin resumen",
      modelo: "sonnet",
    });

    const detalle = await obtenerDetalleOferta(db, id);

    expect(detalle).toMatchObject({ puntuacion: 58, resumen: null });
  });

  it("devuelve null si la oferta no existe", async () => {
    expect(await obtenerDetalleOferta(db, OFERTA_INEXISTENTE)).toBeNull();
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("guardarEstadoYNotas", () => {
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

  async function filasDeEstado(ofertaId: number) {
    return db.select().from(estadosOferta).where(eq(estadosOferta.ofertaId, ofertaId));
  }

  it("crea la fila de estado si la oferta no tenia ninguna", async () => {
    const id = await insertarOferta(db, { empresaId });

    const guardada = await guardarEstadoYNotas(db, id, {
      estado: "interesa",
      notas: "Nota inicial",
    });

    expect(guardada).toBe(true);
    const filas = await filasDeEstado(id);
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({ ofertaId: id, estado: "interesa", notas: "Nota inicial" });
  });

  it.each(ESTADOS)("actualiza la fila existente al estado '%s'", async (estado) => {
    const id = await insertarOferta(db, { empresaId });
    await db.insert(estadosOferta).values({
      ofertaId: id,
      estado: "nueva",
      notas: "Vieja",
      actualizadoEn: new Date("2020-01-01T00:00:00Z"),
    });

    const guardada = await guardarEstadoYNotas(db, id, { estado, notas: "Nueva" });

    expect(guardada).toBe(true);
    const filas = await filasDeEstado(id);
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({ estado, notas: "Nueva" });
    expect(filas[0]?.actualizadoEn.getTime()).toBeGreaterThan(
      new Date("2020-01-01T00:00:00Z").getTime(),
    );
  });

  it("con notas null limpia las notas existentes", async () => {
    const id = await insertarOferta(db, { empresaId });
    await db.insert(estadosOferta).values({ ofertaId: id, estado: "aplicada", notas: "Vieja" });

    await guardarEstadoYNotas(db, id, { estado: "aplicada", notas: null });

    const filas = await filasDeEstado(id);
    expect(filas).toHaveLength(1);
    expect(filas[0]?.notas).toBeNull();
  });

  it("devuelve false sin insertar fila si la oferta no existe", async () => {
    const guardada = await guardarEstadoYNotas(db, OFERTA_INEXISTENTE, {
      estado: "descartada",
      notas: null,
    });

    expect(guardada).toBe(false);
    expect(await db.select().from(estadosOferta)).toEqual([]);
    expect(await db.select().from(ofertas)).toEqual([]);
  });
});
