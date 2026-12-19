import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { contarPuntuacionesDesde, guardarPuntuacion } from "../src/queries/puntuaciones";
import { estadosOferta, puntuaciones, type DesglosePuntuacion } from "../src/schema";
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

describe.skipIf(!process.env.TEST_DATABASE_URL)("guardarPuntuacion", () => {
  let base: TestDb;
  let db: Db;
  let ofertaId: number;
  let otraOfertaId: number;

  beforeAll(async () => {
    base = await openTestDb();
    db = base.db;
  }, 60_000);

  beforeEach(async () => {
    await truncateTables(db);
    const empresaId = await insertarEmpresa(db, {
      nombre: "Acme",
      estado: "aprobada",
      ats: "greenhouse",
      atsSlug: "acme",
    });
    ofertaId = await insertarOferta(db, {
      empresaId,
      idExterno: "1",
      url: "https://example.com/ofertas/1",
    });
    otraOfertaId = await insertarOferta(db, {
      empresaId,
      idExterno: "2",
      url: "https://example.com/ofertas/2",
    });
  });

  afterAll(async () => {
    await base.close();
  });

  async function filasDe(id: number) {
    return db.select().from(puntuaciones).where(eq(puntuaciones.ofertaId, id));
  }

  it("inserta la puntuacion y devuelve creada=true con los campos guardados", async () => {
    const resultado = await guardarPuntuacion(db, {
      ofertaId,
      puntuacion: 72,
      motivo: "Encaja con backend",
      modelo: "sonnet",
    });

    expect(resultado).toEqual({ creada: true });
    const filas = await filasDe(ofertaId);
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({
      ofertaId,
      puntuacion: 72,
      motivo: "Encaja con backend",
      modelo: "sonnet",
    });
  });

  it("guarda modelo null cuando no se conoce el modelo", async () => {
    await guardarPuntuacion(db, {
      ofertaId,
      puntuacion: 40,
      motivo: "Sin modelo",
      modelo: null,
    });

    const filas = await filasDe(ofertaId);
    expect(filas[0]?.modelo).toBeNull();
  });

  it("guarda el desglose como JSON en la columna desglose", async () => {
    const desglose: DesglosePuntuacion = {
      version: 1,
      prioridad: "estabilidad",
      variables: [
        { variable: "contrato", peso: 15, factor: 0.5, puntos: 7.5, detalle: "temporal" },
      ],
      penalizaciones: [{ variable: "idioma_no_compatible", puntos: 30, detalle: "no_compatible" }],
      total: 0,
    };

    const resultado = await guardarPuntuacion(db, {
      ofertaId,
      puntuacion: 0,
      motivo: "Con desglose",
      modelo: "sonnet",
      desglose,
    });

    expect(resultado).toEqual({ creada: true });
    const filas = await filasDe(ofertaId);
    expect(filas[0]?.desglose).toEqual(desglose);
  });

  it("guarda el resumen y lo devuelve al leer la fila", async () => {
    const resumen = "Ingeniero backend en Madrid para una fintech. Stack Node.js y PostgreSQL.";

    await guardarPuntuacion(db, {
      ofertaId,
      puntuacion: 72,
      motivo: "Con resumen",
      modelo: "sonnet",
      resumen,
    });

    const filas = await filasDe(ofertaId);
    expect(filas[0]?.resumen).toBe(resumen);
  });

  it("sin resumen guarda la columna resumen a null", async () => {
    await guardarPuntuacion(db, {
      ofertaId,
      puntuacion: 40,
      motivo: "Sin resumen",
      modelo: "sonnet",
    });

    const filas = await filasDe(ofertaId);
    expect(filas[0]?.resumen).toBeNull();
  });

  it("con resumen null guarda la columna resumen a null", async () => {
    await guardarPuntuacion(db, {
      ofertaId,
      puntuacion: 40,
      motivo: "Resumen nulo",
      modelo: "sonnet",
      resumen: null,
    });

    const filas = await filasDe(ofertaId);
    expect(filas[0]?.resumen).toBeNull();
  });

  it("sin desglose guarda la columna desglose a null", async () => {
    await guardarPuntuacion(db, {
      ofertaId,
      puntuacion: 40,
      motivo: "Sin desglose",
      modelo: "sonnet",
    });

    const filas = await filasDe(ofertaId);
    expect(filas[0]).toMatchObject({ puntuacion: 40, motivo: "Sin desglose" });
    expect(filas[0]?.desglose).toBeNull();
  });

  it("segunda llamada para la misma oferta devuelve creada=false, no inserta y conserva la primera", async () => {
    await guardarPuntuacion(db, {
      ofertaId,
      puntuacion: 72,
      motivo: "Primera",
      modelo: "sonnet",
    });

    const segunda = await guardarPuntuacion(db, {
      ofertaId,
      puntuacion: 10,
      motivo: "Segunda",
      modelo: "sonnet",
    });

    expect(segunda).toEqual({ creada: false });
    const filas = await filasDe(ofertaId);
    expect(filas).toHaveLength(1);
    expect(filas[0]).toMatchObject({ puntuacion: 72, motivo: "Primera" });
  });

  it("ofertas distintas tienen cada una su fila", async () => {
    const primera = await guardarPuntuacion(db, {
      ofertaId,
      puntuacion: 60,
      motivo: "Oferta uno",
      modelo: "sonnet",
    });
    const segunda = await guardarPuntuacion(db, {
      ofertaId: otraOfertaId,
      puntuacion: 65,
      motivo: "Oferta dos",
      modelo: "sonnet",
    });

    expect(primera).toEqual({ creada: true });
    expect(segunda).toEqual({ creada: true });
    await expect(filasDe(ofertaId)).resolves.toHaveLength(1);
    await expect(filasDe(otraOfertaId)).resolves.toHaveLength(1);
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("guardarPuntuacion con rechazada", () => {
  let base: TestDb;
  let db: Db;
  let ofertaId: number;

  beforeAll(async () => {
    base = await openTestDb();
    db = base.db;
  }, 60_000);

  beforeEach(async () => {
    await truncateTables(db);
    const empresaId = await insertarEmpresa(db, {
      nombre: "Acme",
      estado: "aprobada",
      ats: "greenhouse",
      atsSlug: "acme",
    });
    ofertaId = await insertarOferta(db, { empresaId });
  });

  afterAll(async () => {
    await base.close();
  });

  // Estados de la oferta en estados_oferta (vacio si no tiene fila).
  async function estadosDe(id: number): Promise<string[]> {
    const filas = await db.select().from(estadosOferta).where(eq(estadosOferta.ofertaId, id));
    return filas.map((fila) => fila.estado);
  }

  it("con rechazada true y sin fila de estado inserta la puntuacion y crea la fila rechazada_por_agente", async () => {
    const resultado = await guardarPuntuacion(db, {
      ofertaId,
      puntuacion: 30,
      motivo: "Rechazada por el agente: Exige ingles nativo; encaje bajo",
      modelo: "sonnet",
      rechazada: true,
    });

    expect(resultado).toEqual({ creada: true });
    expect(await estadosDe(ofertaId)).toEqual(["rechazada_por_agente"]);
  });

  it("con rechazada true cambia un estado 'nueva' a rechazada_por_agente sin duplicar la fila", async () => {
    await db.insert(estadosOferta).values({ ofertaId, estado: "nueva" });

    await guardarPuntuacion(db, {
      ofertaId,
      puntuacion: 30,
      motivo: "Rechazada por el agente: sin motivo indicado",
      modelo: "sonnet",
      rechazada: true,
    });

    expect(await estadosDe(ofertaId)).toEqual(["rechazada_por_agente"]);
  });

  it.each(["interesa", "aplicada", "entrevista", "descartada"] as const)(
    "con rechazada true no cambia un estado '%s' que ya asigno el usuario",
    async (estado) => {
      await db.insert(estadosOferta).values({ ofertaId, estado });

      const resultado = await guardarPuntuacion(db, {
        ofertaId,
        puntuacion: 30,
        motivo: "Rechazada por el agente: Exige ingles nativo",
        modelo: "sonnet",
        rechazada: true,
      });

      expect(resultado).toEqual({ creada: true });
      expect(await estadosDe(ofertaId)).toEqual([estado]);
    },
  );

  it("si la puntuacion ya existia (creada false) no toca un estado 'nueva'", async () => {
    await db.insert(estadosOferta).values({ ofertaId, estado: "nueva" });
    await guardarPuntuacion(db, { ofertaId, puntuacion: 70, motivo: "Primera", modelo: "sonnet" });

    const segunda = await guardarPuntuacion(db, {
      ofertaId,
      puntuacion: 20,
      motivo: "Rechazada por el agente: Exige ingles nativo",
      modelo: "sonnet",
      rechazada: true,
    });

    expect(segunda).toEqual({ creada: false });
    expect(await estadosDe(ofertaId)).toEqual(["nueva"]);
  });

  it("si la puntuacion ya existia (creada false) y no hay fila de estado, no crea ninguna", async () => {
    await guardarPuntuacion(db, { ofertaId, puntuacion: 70, motivo: "Primera", modelo: "sonnet" });

    const segunda = await guardarPuntuacion(db, {
      ofertaId,
      puntuacion: 20,
      motivo: "Rechazada por el agente: sin motivo indicado",
      modelo: "sonnet",
      rechazada: true,
    });

    expect(segunda).toEqual({ creada: false });
    expect(await estadosDe(ofertaId)).toEqual([]);
  });

  it("sin el campo rechazada no crea fila de estado", async () => {
    const resultado = await guardarPuntuacion(db, {
      ofertaId,
      puntuacion: 70,
      motivo: "Encaje correcto",
      modelo: "sonnet",
    });

    expect(resultado).toEqual({ creada: true });
    expect(await estadosDe(ofertaId)).toEqual([]);
  });

  it("con rechazada false no crea fila de estado", async () => {
    await guardarPuntuacion(db, {
      ofertaId,
      puntuacion: 70,
      motivo: "Encaje correcto",
      modelo: "sonnet",
      rechazada: false,
    });

    expect(await estadosDe(ofertaId)).toEqual([]);
  });
});
