import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  insertarEmpresa,
  insertarOferta,
  openTestDb,
  truncateTables,
  type Db,
  type TestDb,
} from "../../tests/helpers";
import {
  estadosOferta,
  puntuaciones,
  type DesglosePuntuacion,
  type EstadoOferta,
} from "../schema";
import { listarOfertasCalibracion } from "./calibracion";

type Estado = EstadoOferta["estado"];

function desglosePrueba(total: number): DesglosePuntuacion {
  return {
    version: 1,
    prioridad: "alta",
    variables: [{ variable: "tecnologia", peso: 40, factor: 0.9, puntos: 36, detalle: "Node y Postgres" }],
    penalizaciones: [{ variable: "viaje", puntos: -5, detalle: "Viajes frecuentes" }],
    total,
  };
}

describe.skipIf(!process.env.TEST_DATABASE_URL)("listarOfertasCalibracion", () => {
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
    desglose: DesglosePuntuacion | null = null,
  ): Promise<number> {
    const [fila] = await db
      .insert(puntuaciones)
      .values({
        ofertaId,
        puntuacion: valor,
        motivo: "Motivo de prueba",
        creadaEn,
        desglose,
        resumen: "Resumen que no debe salir",
      })
      .returning({ id: puntuaciones.id });
    if (!fila) {
      throw new Error("[ERROR] puntuar no devolvio ninguna fila");
    }
    return fila.id;
  }

  async function fijarEstado(
    ofertaId: number,
    estado: Estado,
    actualizadoEn = new Date("2026-01-20T10:00:00Z"),
  ): Promise<void> {
    await db.insert(estadosOferta).values({ ofertaId, estado, actualizadoEn });
  }

  it("devuelve vacio si no hay ofertas calibrables", async () => {
    expect(await listarOfertasCalibracion(db)).toEqual([]);
  });

  it("devuelve id, titulo, empresa, puntuacion, desglose, estado y fecha del estado", async () => {
    const id = await insertarOferta(db, { empresaId, titulo: "Backend Node" });
    await puntuar(id, 82, new Date("2026-01-10T09:00:00Z"), desglosePrueba(82));
    await fijarEstado(id, "entrevista", new Date("2026-02-03T12:30:00Z"));

    expect(await listarOfertasCalibracion(db)).toEqual([
      {
        id,
        titulo: "Backend Node",
        empresa: "Acme",
        puntuacion: 82,
        desglose: desglosePrueba(82),
        estado: "entrevista",
        estadoActualizadoEn: new Date("2026-02-03T12:30:00Z"),
      },
    ]);
  });

  it("incluye los estados interesa, aplicada, entrevista y descartada", async () => {
    const estados: Estado[] = ["interesa", "aplicada", "entrevista", "descartada"];
    const ids: number[] = [];
    for (const [indice, estado] of estados.entries()) {
      const id = await insertarOferta(db, { empresaId, idExterno: `e${indice}` });
      await puntuar(id, 50 + indice);
      await fijarEstado(id, estado);
      ids.push(id);
    }

    const filas = await listarOfertasCalibracion(db);

    expect(filas.map((fila) => fila.id).sort()).toEqual([...ids].sort());
    expect(filas.map((fila) => fila.estado).sort()).toEqual([...estados].sort());
  });

  it("usa la puntuacion mas reciente y, con la misma fecha, la de id mayor", async () => {
    const id = await insertarOferta(db, { empresaId });
    await puntuar(id, 30, new Date("2026-01-10T09:00:00Z"), desglosePrueba(30));
    await puntuar(id, 80, new Date("2026-02-10T09:00:00Z"), desglosePrueba(80));
    await puntuar(id, 55, new Date("2026-02-10T09:00:00Z"), desglosePrueba(55));
    await fijarEstado(id, "interesa");

    const [fila] = await listarOfertasCalibracion(db);

    expect(fila?.puntuacion).toBe(55);
    expect(fila?.desglose).toEqual(desglosePrueba(55));
  });

  it("devuelve desglose null cuando la ultima puntuacion no tiene desglose", async () => {
    const id = await insertarOferta(db, { empresaId });
    await puntuar(id, 60, new Date("2026-01-10T09:00:00Z"), desglosePrueba(60));
    await puntuar(id, 70, new Date("2026-02-10T09:00:00Z"), null);
    await fijarEstado(id, "aplicada");

    const [fila] = await listarOfertasCalibracion(db);

    expect(fila?.puntuacion).toBe(70);
    expect(fila?.desglose).toBeNull();
  });

  it("excluye ofertas en estado nueva, sin fila de estado y rechazada_por_agente", async () => {
    const nueva = await insertarOferta(db, { empresaId, idExterno: "nueva" });
    const sinEstado = await insertarOferta(db, { empresaId, idExterno: "sin-estado" });
    const rechazada = await insertarOferta(db, { empresaId, idExterno: "rechazada" });
    const valida = await insertarOferta(db, { empresaId, idExterno: "valida" });
    for (const id of [nueva, sinEstado, rechazada, valida]) {
      await puntuar(id, 65);
    }
    await fijarEstado(nueva, "nueva");
    await fijarEstado(rechazada, "rechazada_por_agente");
    await fijarEstado(valida, "interesa");

    expect((await listarOfertasCalibracion(db)).map((fila) => fila.id)).toEqual([valida]);
  });

  it("excluye ofertas sin ninguna puntuacion aunque tengan estado calibrable", async () => {
    const sinPuntuar = await insertarOferta(db, { empresaId, idExterno: "sin-puntuar" });
    await fijarEstado(sinPuntuar, "interesa");

    expect(await listarOfertasCalibracion(db)).toEqual([]);
  });

  it("excluye ofertas descartadas por reglas (motivoDescarte no nulo)", async () => {
    const porReglas = await insertarOferta(db, {
      empresaId,
      idExterno: "por-reglas",
      motivoDescarte: "Sueldo por debajo del minimo",
    });
    const valida = await insertarOferta(db, { empresaId, idExterno: "valida" });
    await puntuar(porReglas, 10);
    await puntuar(valida, 10);
    await fijarEstado(porReglas, "descartada");
    await fijarEstado(valida, "descartada");

    expect((await listarOfertasCalibracion(db)).map((fila) => fila.id)).toEqual([valida]);
  });

  it("no devuelve texto de la oferta ni el resumen de la puntuacion", async () => {
    const id = await insertarOferta(db, { empresaId, texto: "Texto completo de la oferta" });
    await puntuar(id, 75, new Date("2026-01-10T09:00:00Z"), desglosePrueba(75));
    await fijarEstado(id, "interesa");

    const [fila] = await listarOfertasCalibracion(db);

    expect(Object.keys(fila ?? {}).sort()).toEqual(
      ["desglose", "empresa", "estado", "estadoActualizadoEn", "id", "puntuacion", "titulo"].sort(),
    );
    expect(JSON.stringify(fila)).not.toContain("Texto completo de la oferta");
    expect(JSON.stringify(fila)).not.toContain("Resumen que no debe salir");
  });
});
