import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import * as paquete from "../src/index.js";
import {
  actualizarEstadoOferta,
  cambiarEstadoDesdeAsistente,
  ESTADOS_ASISTENTE,
  type EstadoAsistente,
  type EstadoAccion,
} from "../src/queries/estados.js";
import { estadosOferta } from "../src/schema.js";
import {
  insertarEmpresa,
  insertarOferta,
  openTestDb,
  truncateTables,
  type TestDb,
} from "./helpers";

// Id que no corresponde a ninguna oferta. Tras truncar con RESTART IDENTITY no
// hay filas con este id.
const OFERTA_INEXISTENTE = 987654;

async function estadosDeOferta(base: TestDb, ofertaId: number) {
  return base.db.select().from(estadosOferta).where(eq(estadosOferta.ofertaId, ofertaId));
}

describe.skipIf(!process.env.TEST_DATABASE_URL)("actualizarEstadoOferta", () => {
  let base: TestDb;

  beforeAll(async () => {
    base = await openTestDb();
  }, 60_000);

  beforeEach(async () => {
    await truncateTables(base.db);
  });

  afterAll(async () => {
    await base.close();
  });

  it("se exporta desde el indice del paquete", () => {
    expect(typeof paquete.actualizarEstadoOferta).toBe("function");
  });

  it.each<EstadoAccion>(["interesa", "aplicada", "descartada"])(
    "crea el estado %s cuando la oferta aun no tiene estado y devuelve true",
    async (estado) => {
      const empresaId = await insertarEmpresa(base.db, { nombre: "Acme" });
      const ofertaId = await insertarOferta(base.db, { empresaId, idExterno: "nueva" });

      await expect(actualizarEstadoOferta(base.db, ofertaId, estado)).resolves.toBe(true);

      const filas = await estadosDeOferta(base, ofertaId);
      expect(filas).toHaveLength(1);
      expect(filas[0].estado).toBe(estado);
    },
  );

  it("actualiza el estado existente sin crear una segunda fila por oferta", async () => {
    const empresaId = await insertarEmpresa(base.db, { nombre: "Acme" });
    const ofertaId = await insertarOferta(base.db, { empresaId, idExterno: "repetida" });

    await actualizarEstadoOferta(base.db, ofertaId, "interesa");
    await expect(actualizarEstadoOferta(base.db, ofertaId, "aplicada")).resolves.toBe(true);

    const filas = await estadosDeOferta(base, ofertaId);
    expect(filas).toHaveLength(1);
    expect(filas[0].estado).toBe("aplicada");
  });

  it("refresca actualizadoEn al cambiar el estado existente", async () => {
    const empresaId = await insertarEmpresa(base.db, { nombre: "Acme" });
    const ofertaId = await insertarOferta(base.db, { empresaId, idExterno: "antigua" });
    const antes = new Date("2020-01-01T00:00:00Z");
    await base.db.insert(estadosOferta).values({
      ofertaId,
      estado: "nueva",
      actualizadoEn: antes,
    });

    await actualizarEstadoOferta(base.db, ofertaId, "descartada");

    const [fila] = await estadosDeOferta(base, ofertaId);
    expect(fila.estado).toBe("descartada");
    expect(fila.actualizadoEn.getTime()).toBeGreaterThan(antes.getTime());
  });

  it("devuelve false y no escribe nada cuando la oferta no existe", async () => {
    await expect(
      actualizarEstadoOferta(base.db, OFERTA_INEXISTENTE, "interesa"),
    ).resolves.toBe(false);

    const todas = await base.db.select().from(estadosOferta);
    expect(todas).toEqual([]);
  });

  it("no modifica el estado de otras ofertas", async () => {
    const empresaId = await insertarEmpresa(base.db, { nombre: "Acme" });
    const ofertaA = await insertarOferta(base.db, { empresaId, idExterno: "a" });
    const ofertaB = await insertarOferta(base.db, { empresaId, idExterno: "b" });

    await actualizarEstadoOferta(base.db, ofertaA, "descartada");

    expect(await estadosDeOferta(base, ofertaB)).toEqual([]);
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("cambiarEstadoDesdeAsistente", () => {
  let base: TestDb;

  beforeAll(async () => {
    base = await openTestDb();
  }, 60_000);

  beforeEach(async () => {
    await truncateTables(base.db);
  });

  afterAll(async () => {
    await base.close();
  });

  it("se exporta desde el indice y la lista permitida es nueva, interesa y descartada", () => {
    expect(typeof paquete.cambiarEstadoDesdeAsistente).toBe("function");
    expect([...ESTADOS_ASISTENTE]).toEqual(["nueva", "interesa", "descartada"]);
  });

  it.each<EstadoAsistente>(["nueva", "interesa", "descartada"])(
    "crea la fila con el estado %s cuando la oferta no tenia estado y devuelve true",
    async (estado) => {
      const empresaId = await insertarEmpresa(base.db, { nombre: "Acme" });
      const ofertaId = await insertarOferta(base.db, { empresaId, idExterno: "sin-fila" });

      await expect(cambiarEstadoDesdeAsistente(base.db, ofertaId, estado)).resolves.toBe(true);

      const filas = await estadosDeOferta(base, ofertaId);
      expect(filas).toHaveLength(1);
      expect(filas[0].estado).toBe(estado);
    },
  );

  it.each<EstadoAsistente>(["nueva", "interesa", "descartada"])(
    "cambia a %s una oferta con otro estado sin duplicar la fila",
    async (estado) => {
      const empresaId = await insertarEmpresa(base.db, { nombre: "Acme" });
      const ofertaId = await insertarOferta(base.db, { empresaId, idExterno: "con-fila" });
      await base.db.insert(estadosOferta).values({ ofertaId, estado: "entrevista" });

      await expect(cambiarEstadoDesdeAsistente(base.db, ofertaId, estado)).resolves.toBe(true);

      const filas = await estadosDeOferta(base, ofertaId);
      expect(filas).toHaveLength(1);
      expect(filas[0].estado).toBe(estado);
    },
  );

  it("conserva las notas existentes y refresca actualizadoEn", async () => {
    const empresaId = await insertarEmpresa(base.db, { nombre: "Acme" });
    const ofertaId = await insertarOferta(base.db, { empresaId, idExterno: "con-notas" });
    const antes = new Date("2020-01-01T00:00:00Z");
    await base.db.insert(estadosOferta).values({
      ofertaId,
      estado: "nueva",
      notas: "Nota del propietario",
      actualizadoEn: antes,
    });

    await cambiarEstadoDesdeAsistente(base.db, ofertaId, "descartada");

    const [fila] = await estadosDeOferta(base, ofertaId);
    expect(fila.estado).toBe("descartada");
    expect(fila.notas).toBe("Nota del propietario");
    expect(fila.actualizadoEn.getTime()).toBeGreaterThan(antes.getTime());
  });

  it("devuelve false y no escribe nada cuando la oferta no existe", async () => {
    await expect(
      cambiarEstadoDesdeAsistente(base.db, OFERTA_INEXISTENTE, "interesa"),
    ).resolves.toBe(false);

    expect(await base.db.select().from(estadosOferta)).toEqual([]);
  });

  it.each(["aplicada", "entrevista"])(
    "lanza con %s y no escribe nada",
    async (estado) => {
      const empresaId = await insertarEmpresa(base.db, { nombre: "Acme" });
      const ofertaId = await insertarOferta(base.db, { empresaId, idExterno: "prohibido" });

      await expect(
        cambiarEstadoDesdeAsistente(base.db, ofertaId, estado as never),
      ).rejects.toThrow("[ERROR] Estado no permitido para el asistente");

      expect(await estadosDeOferta(base, ofertaId)).toEqual([]);
    },
  );

  it("no cambia el estado existente cuando el estado no esta permitido", async () => {
    const empresaId = await insertarEmpresa(base.db, { nombre: "Acme" });
    const ofertaId = await insertarOferta(base.db, { empresaId, idExterno: "intacto" });
    await base.db.insert(estadosOferta).values({ ofertaId, estado: "interesa" });

    await expect(
      cambiarEstadoDesdeAsistente(base.db, ofertaId, "aplicada" as never),
    ).rejects.toThrow();

    const [fila] = await estadosDeOferta(base, ofertaId);
    expect(fila.estado).toBe("interesa");
  });
});
