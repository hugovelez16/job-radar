import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  contarRecalculosDesde,
  crearPropuesta,
  devolverAPropuesta,
  obtenerAccion,
  resolverAccion,
  transicionarPropuesta,
  type TipoAccionAsistente,
} from "../src/queries/asistente";
import { insertarEmpresa, insertarOferta, openTestDb, truncateTables, type Db, type TestDb } from "./helpers";

const AHORA = new Date("2026-12-20T12:00:00.000Z");
const DESDE = new Date("2026-12-20T00:00:00.000Z");

describe.skipIf(!process.env.TEST_DATABASE_URL)("contarRecalculosDesde", () => {
  let base: TestDb;
  let db: Db;
  let ofertaId: number;
  const sesionId = randomUUID();

  beforeAll(async () => {
    base = await openTestDb();
    db = base.db;
  }, 60_000);

  beforeEach(async () => {
    await truncateTables(db);
    const empresaId = await insertarEmpresa(db, { nombre: "Acme", estado: "aprobada", ats: "greenhouse", atsSlug: "acme" });
    ofertaId = await insertarOferta(db, { empresaId });
  });

  afterAll(async () => {
    await base.close();
  });

  // Crea una accion en el estado indicado. `ejecutada` se resuelve en `resueltaEn`.
  async function accion(
    tipo: TipoAccionAsistente,
    estado: "propuesta" | "confirmada" | "ejecutada",
    resueltaEn: Date = AHORA,
  ): Promise<number> {
    const propuesta = await crearPropuesta(db, {
      sesionId,
      tipo,
      ofertaId,
      ofertaTitulo: "Ingeniero backend",
      parametros: tipo === "recalcular_puntuacion" ? {} : { estado: "interesa" },
      motivoModelo: "Motivo",
      ahora: AHORA,
    });
    if (estado === "propuesta") {
      return propuesta.id;
    }
    await transicionarPropuesta(db, { id: propuesta.id, sesionId, a: "confirmada", ahora: AHORA });
    if (estado === "ejecutada") {
      await resolverAccion(db, { id: propuesta.id, a: "ejecutada", resultado: "ok", ahora: resueltaEn });
    }
    return propuesta.id;
  }

  it("devuelve 0 cuando no hay recalculos ejecutados", async () => {
    expect(await contarRecalculosDesde(db, DESDE)).toBe(0);
  });

  it("suma uno por cada recalculo ejecutado desde el inicio indicado", async () => {
    await accion("recalcular_puntuacion", "ejecutada");
    await accion("recalcular_puntuacion", "ejecutada", new Date("2026-12-20T00:00:00.000Z"));

    expect(await contarRecalculosDesde(db, DESDE)).toBe(2);
  });

  it("no cuenta recalculos resueltos antes del inicio", async () => {
    await accion("recalcular_puntuacion", "ejecutada", new Date("2026-12-19T23:59:59.999Z"));
    await accion("recalcular_puntuacion", "ejecutada", AHORA);

    expect(await contarRecalculosDesde(db, DESDE)).toBe(1);
  });

  it("no cuenta propuestas, confirmadas ni cambios de estado", async () => {
    await accion("recalcular_puntuacion", "propuesta");
    await accion("recalcular_puntuacion", "confirmada");
    await accion("cambiar_estado", "ejecutada");

    expect(await contarRecalculosDesde(db, DESDE)).toBe(0);
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("devolverAPropuesta", () => {
  let base: TestDb;
  let db: Db;
  let ofertaId: number;
  const sesionId = randomUUID();

  beforeAll(async () => {
    base = await openTestDb();
    db = base.db;
  }, 60_000);

  beforeEach(async () => {
    await truncateTables(db);
    const empresaId = await insertarEmpresa(db, { nombre: "Acme", estado: "aprobada", ats: "greenhouse", atsSlug: "acme" });
    ofertaId = await insertarOferta(db, { empresaId });
  });

  afterAll(async () => {
    await base.close();
  });

  async function crearConfirmada(): Promise<number> {
    const propuesta = await crearPropuesta(db, {
      sesionId,
      tipo: "recalcular_puntuacion",
      ofertaId,
      ofertaTitulo: "Ingeniero backend",
      parametros: {},
      motivoModelo: "Motivo",
      ahora: AHORA,
    });
    await transicionarPropuesta(db, { id: propuesta.id, sesionId, a: "confirmada", ahora: AHORA });
    return propuesta.id;
  }

  it("devuelve a propuesta una accion confirmada y limpia resuelta_en", async () => {
    const id = await crearConfirmada();

    const fila = await devolverAPropuesta(db, id);

    expect(fila).toMatchObject({ id, estado: "propuesta", resueltaEn: null });
    expect((await obtenerAccion(db, id))?.estado).toBe("propuesta");
  });

  it("una accion devuelta puede volver a confirmarse", async () => {
    const id = await crearConfirmada();
    await devolverAPropuesta(db, id);

    const confirmada = await transicionarPropuesta(db, { id, sesionId, a: "confirmada", ahora: AHORA });

    expect(confirmada?.estado).toBe("confirmada");
  });

  it("devuelve null si la accion no esta confirmada y no la cambia", async () => {
    const propuesta = await crearPropuesta(db, {
      sesionId,
      tipo: "recalcular_puntuacion",
      ofertaId,
      ofertaTitulo: "Ingeniero backend",
      parametros: {},
      motivoModelo: "Motivo",
      ahora: AHORA,
    });

    expect(await devolverAPropuesta(db, propuesta.id)).toBeNull();
    expect((await obtenerAccion(db, propuesta.id))?.estado).toBe("propuesta");
  });

  it("devuelve null para una accion inexistente", async () => {
    expect(await devolverAPropuesta(db, 999_999)).toBeNull();
  });

  it("no reabre una accion ya ejecutada", async () => {
    const id = await crearConfirmada();
    await resolverAccion(db, { id, a: "ejecutada", resultado: "ok", ahora: AHORA });

    expect(await devolverAPropuesta(db, id)).toBeNull();
    expect((await obtenerAccion(db, id))?.estado).toBe("ejecutada");
  });
});
