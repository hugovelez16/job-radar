import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { crearPropuesta, obtenerAccion, transicionarPropuesta } from "../src/queries/asistente";
import { obtenerOfertaParaRecalculo, reemplazarPuntuacion } from "../src/queries/puntuaciones";
import {
  asistenteAcciones,
  estadosOferta,
  ofertas,
  puntuaciones,
  type DesglosePuntuacion,
} from "../src/schema";
import {
  insertarEmpresa,
  insertarOferta,
  insertarPuntuacion,
  openTestDb,
  truncateTables,
  type Db,
  type TestDb,
} from "./helpers";

const AHORA = new Date("2026-12-20T12:00:00.000Z");
const CREADA_EN = new Date("2026-01-10T08:00:00.000Z");

const DESGLOSE_ANTERIOR: DesglosePuntuacion = {
  version: 1,
  prioridad: "estabilidad",
  variables: [{ variable: "contrato", peso: 15, factor: 0.5, puntos: 7.5, detalle: "temporal" }],
  penalizaciones: [],
  total: 7.5,
};

const DESGLOSE_NUEVO: DesglosePuntuacion = {
  version: 1,
  prioridad: "estabilidad",
  variables: [{ variable: "contrato", peso: 15, factor: 1, puntos: 15, detalle: "indefinido" }],
  penalizaciones: [],
  total: 15,
};

describe.skipIf(!process.env.TEST_DATABASE_URL)("reemplazarPuntuacion", () => {
  let base: TestDb;
  let db: Db;
  let empresaId: number;
  let ofertaId: number;
  let puntuacionId: number;
  const sesionId = randomUUID();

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
    ofertaId = await insertarOferta(db, { empresaId });
    puntuacionId = await insertarPuntuacion(db, {
      ofertaId,
      puntuacion: 40,
      motivo: "Motivo anterior",
      modelo: "sonnet",
      desglose: DESGLOSE_ANTERIOR,
      resumen: "Resumen anterior",
      creadaEn: CREADA_EN,
    });
  });

  afterAll(async () => {
    await base.close();
  });

  // Accion de recalculo confirmada, lista para ejecutarse.
  async function accionConfirmada(): Promise<number> {
    const propuesta = await crearPropuesta(db, {
      sesionId,
      tipo: "recalcular_puntuacion",
      ofertaId,
      ofertaTitulo: "Ingeniero backend",
      parametros: {},
      estadoActual: { puntuacion: 40, empresa: "Acme" },
      motivoModelo: "Motivo del modelo",
      ahora: AHORA,
    });
    await transicionarPropuesta(db, { id: propuesta.id, sesionId, a: "confirmada", ahora: AHORA });
    return propuesta.id;
  }

  it("sustituye puntuacion, motivo, modelo y desglose, conserva id y creada_en", async () => {
    const accionId = await accionConfirmada();

    await reemplazarPuntuacion(db, {
      ofertaId,
      accionId,
      nueva: {
        puntuacion: 72,
        motivo: "Motivo nuevo",
        modelo: "opus",
        desglose: DESGLOSE_NUEVO,
        resumen: "Resumen nuevo",
      },
      resultado: (anterior) => `puntuacion de ${anterior.puntuacion} a 72`,
      ahora: AHORA,
    });

    const [fila] = await db.select().from(puntuaciones).where(eq(puntuaciones.ofertaId, ofertaId));
    expect(fila).toMatchObject({
      id: puntuacionId,
      puntuacion: 72,
      motivo: "Motivo nuevo",
      modelo: "opus",
      desglose: DESGLOSE_NUEVO,
      resumen: "Resumen nuevo",
    });
    expect(fila?.creadaEn).toEqual(CREADA_EN);
    expect(await db.select().from(puntuaciones)).toHaveLength(1);
  });

  it("guarda los valores anteriores en la accion, la deja ejecutada y devuelve el anterior", async () => {
    const accionId = await accionConfirmada();

    const resultado = await reemplazarPuntuacion(db, {
      ofertaId,
      accionId,
      nueva: {
        puntuacion: 72,
        motivo: "Motivo nuevo",
        modelo: "opus",
        desglose: DESGLOSE_NUEVO,
        resumen: "Resumen nuevo",
      },
      resultado: (anterior) => `puntuacion de ${anterior.puntuacion} a 72`,
      ahora: AHORA,
    });

    const valoresAnteriores = {
      puntuacion: 40,
      motivo: "Motivo anterior",
      modelo: "sonnet",
      desglose: DESGLOSE_ANTERIOR,
      resumen: "Resumen anterior",
    };
    expect(resultado).toEqual({
      anterior: valoresAnteriores,
      resultado: "puntuacion de 40 a 72",
    });
    const accion = await obtenerAccion(db, accionId);
    expect(accion).toMatchObject({
      estado: "ejecutada",
      resultado: "puntuacion de 40 a 72",
      valoresAnteriores,
    });
    expect(accion?.resueltaEn).toEqual(AHORA);
  });

  it("con resumen null conserva el resumen anterior", async () => {
    const accionId = await accionConfirmada();

    await reemplazarPuntuacion(db, {
      ofertaId,
      accionId,
      nueva: { puntuacion: 55, motivo: "Sin resumen nuevo", modelo: null, desglose: null, resumen: null },
      resultado: () => "puntuacion de 40 a 55",
      ahora: AHORA,
    });

    const [fila] = await db.select().from(puntuaciones).where(eq(puntuaciones.id, puntuacionId));
    expect(fila).toMatchObject({ puntuacion: 55, resumen: "Resumen anterior", desglose: null });
  });

  it("sin fila de puntuacion devuelve null, no cambia la accion y no crea fila", async () => {
    const otraOferta = await insertarOferta(db, { empresaId, idExterno: "2", url: "https://example.com/2" });
    const propuesta = await crearPropuesta(db, {
      sesionId,
      tipo: "recalcular_puntuacion",
      ofertaId: otraOferta,
      ofertaTitulo: "Otra",
      parametros: {},
      motivoModelo: "Motivo",
      ahora: AHORA,
    });
    await transicionarPropuesta(db, { id: propuesta.id, sesionId, a: "confirmada", ahora: AHORA });

    const resultado = await reemplazarPuntuacion(db, {
      ofertaId: otraOferta,
      accionId: propuesta.id,
      nueva: { puntuacion: 60, motivo: "Nuevo", modelo: null, desglose: null, resumen: null },
      resultado: () => "no debe usarse",
      ahora: AHORA,
    });

    expect(resultado).toBeNull();
    expect((await obtenerAccion(db, propuesta.id))?.estado).toBe("confirmada");
    expect(await db.select().from(puntuaciones).where(eq(puntuaciones.ofertaId, otraOferta))).toHaveLength(0);
  });

  it("si la accion no esta confirmada devuelve null y no toca la puntuacion", async () => {
    const propuesta = await crearPropuesta(db, {
      sesionId,
      tipo: "recalcular_puntuacion",
      ofertaId,
      ofertaTitulo: "Ingeniero backend",
      parametros: {},
      motivoModelo: "Motivo",
      ahora: AHORA,
    });

    const resultado = await reemplazarPuntuacion(db, {
      ofertaId,
      accionId: propuesta.id,
      nueva: { puntuacion: 90, motivo: "Nuevo", modelo: "opus", desglose: DESGLOSE_NUEVO, resumen: "R" },
      resultado: () => "no debe usarse",
      ahora: AHORA,
    });

    expect(resultado).toBeNull();
    const [fila] = await db.select().from(puntuaciones).where(eq(puntuaciones.id, puntuacionId));
    expect(fila).toMatchObject({ puntuacion: 40, motivo: "Motivo anterior" });
    expect((await obtenerAccion(db, propuesta.id))?.estado).toBe("propuesta");
  });

  it("no toca estados_oferta ni la fila de la oferta", async () => {
    await db.insert(estadosOferta).values({ ofertaId, estado: "nueva" });
    const [antes] = await db.select().from(ofertas).where(eq(ofertas.id, ofertaId));
    const accionId = await accionConfirmada();

    await reemplazarPuntuacion(db, {
      ofertaId,
      accionId,
      nueva: { puntuacion: 10, motivo: "Bajo", modelo: null, desglose: null, resumen: null },
      resultado: () => "puntuacion de 40 a 10",
      ahora: AHORA,
    });

    const [estado] = await db.select().from(estadosOferta).where(eq(estadosOferta.ofertaId, ofertaId));
    const [despues] = await db.select().from(ofertas).where(eq(ofertas.id, ofertaId));
    expect(estado?.estado).toBe("nueva");
    expect(despues).toEqual(antes);
  });

  it("la accion no puede ejecutarse dos veces", async () => {
    const accionId = await accionConfirmada();
    const datos = {
      ofertaId,
      accionId,
      nueva: { puntuacion: 72, motivo: "Nuevo", modelo: null, desglose: null, resumen: null },
      resultado: () => "puntuacion de 40 a 72",
      ahora: AHORA,
    };
    await reemplazarPuntuacion(db, datos);

    const segunda = await reemplazarPuntuacion(db, { ...datos, nueva: { ...datos.nueva, puntuacion: 5 } });

    expect(segunda).toBeNull();
    const [fila] = await db.select().from(puntuaciones).where(eq(puntuaciones.id, puntuacionId));
    expect(fila?.puntuacion).toBe(72);
    expect((await db.select().from(asistenteAcciones).where(eq(asistenteAcciones.id, accionId)))[0]?.estado).toBe(
      "ejecutada",
    );
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("obtenerOfertaParaRecalculo", () => {
  let base: TestDb;
  let db: Db;
  let empresaId: number;

  beforeAll(async () => {
    base = await openTestDb();
    db = base.db;
  }, 60_000);

  beforeEach(async () => {
    await truncateTables(db);
    empresaId = await insertarEmpresa(db, { nombre: "Acme", estado: "aprobada", ats: "greenhouse", atsSlug: "acme" });
  });

  afterAll(async () => {
    await base.close();
  });

  it("devuelve null si la oferta no existe", async () => {
    expect(await obtenerOfertaParaRecalculo(db, 999)).toBeNull();
  });

  it("devuelve los datos de la oferta con puntuacion null si no tiene puntuacion", async () => {
    const ofertaId = await insertarOferta(db, {
      empresaId,
      ats: "lever",
      atsSlug: "acme-lever",
      idExterno: "abc",
      titulo: "Backend",
      texto: "Texto de la oferta",
      ubicacion: null,
      sueldo: null,
      url: "https://example.com/ofertas/abc",
    });

    const oferta = await obtenerOfertaParaRecalculo(db, ofertaId);

    expect(oferta).toEqual({
      id: ofertaId,
      ats: "lever",
      atsSlug: "acme-lever",
      idExterno: "abc",
      titulo: "Backend",
      texto: "Texto de la oferta",
      ubicacion: null,
      sueldo: null,
      url: "https://example.com/ofertas/abc",
      empresa: "Acme",
      puntuacion: null,
    });
  });

  it("devuelve la puntuacion mas reciente de la oferta", async () => {
    const ofertaId = await insertarOferta(db, { empresaId });
    await insertarPuntuacion(db, { ofertaId, puntuacion: 30, creadaEn: new Date("2026-01-01T00:00:00Z") });
    await insertarPuntuacion(db, { ofertaId, puntuacion: 80, creadaEn: new Date("2026-02-01T00:00:00Z") });

    const oferta = await obtenerOfertaParaRecalculo(db, ofertaId);

    expect(oferta?.puntuacion).toBe(80);
  });
});
