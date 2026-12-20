import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  asistenteMensajes,
  createDb,
  empresas,
  ofertas,
  puntuaciones,
  type Db,
} from "@job-radar/db";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { crearTopeDiario, inicioDiaUtc } from "../src/scoring/tope";

// Mismo bloqueo consultivo que packages/db/tests/helpers.ts: los ficheros que
// reinician el esquema de la base de prueba no deben pisarse entre paquetes.
const LOCK_KEY = 42_423_001;
const MIGRATIONS_FOLDER = fileURLToPath(new URL("../../../packages/db/drizzle", import.meta.url));

const AHORA = new Date("2026-03-15T10:00:00Z");

describe("inicioDiaUtc", () => {
  it("devuelve las 00:00:00.000 UTC del dia de la fecha indicada", () => {
    const inicio = inicioDiaUtc(new Date("2026-03-15T10:30:00Z"));

    expect(inicio.toISOString()).toBe("2026-03-15T00:00:00.000Z");
  });

  it("incluye en el mismo dia el ultimo instante de la jornada", () => {
    const inicio = inicioDiaUtc(new Date("2026-03-15T23:59:59.999Z"));

    expect(inicio.toISOString()).toBe("2026-03-15T00:00:00.000Z");
  });

  it("devuelve exactamente medianoche si la fecha ya es el inicio del dia", () => {
    const inicio = inicioDiaUtc(new Date("2026-03-15T00:00:00.000Z"));

    expect(inicio.toISOString()).toBe("2026-03-15T00:00:00.000Z");
  });

  it("no modifica la fecha recibida", () => {
    const ahora = new Date("2026-03-15T10:30:00Z");

    inicioDiaUtc(ahora);

    expect(ahora.toISOString()).toBe("2026-03-15T10:30:00.000Z");
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("crearTopeDiario", () => {
  let pool: pg.Pool;
  let lockClient: pg.Client;
  let db: Db;
  let empresaId: number;
  let contadorOfertas: number;

  beforeAll(async () => {
    const url = process.env.TEST_DATABASE_URL as string;
    lockClient = new pg.Client({ connectionString: url });
    await lockClient.connect();
    await lockClient.query("SELECT pg_advisory_lock($1)", [LOCK_KEY]);

    const creado = createDb(url);
    pool = creado.pool;
    db = creado.db;
    try {
      await db.execute(sql`DROP SCHEMA IF EXISTS drizzle CASCADE`);
      await db.execute(sql`DROP SCHEMA IF EXISTS public CASCADE`);
      await db.execute(sql`CREATE SCHEMA public`);
      await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
    } catch (error) {
      await pool.end();
      await lockClient.end();
      throw error;
    }
  }, 60_000);

  beforeEach(async () => {
    await db.execute(
      sql`TRUNCATE TABLE empresas, ofertas, puntuaciones, estados_oferta, ejecuciones, asistente_mensajes RESTART IDENTITY CASCADE`,
    );
    const [empresa] = await db
      .insert(empresas)
      .values({ nombre: "Acme", estado: "aprobada", ats: "greenhouse", atsSlug: "acme" })
      .returning({ id: empresas.id });
    if (!empresa) {
      throw new Error("[ERROR] no se pudo insertar la empresa de prueba");
    }
    empresaId = empresa.id;
    contadorOfertas = 0;
  });

  afterAll(async () => {
    await pool.end();
    // Cerrar la sesion libera el bloqueo consultivo de sesion.
    await lockClient.end();
  });

  // Inserta una oferta nueva con una puntuacion en la fecha indicada.
  async function puntuar(creadaEn: Date): Promise<void> {
    contadorOfertas += 1;
    const [oferta] = await db
      .insert(ofertas)
      .values({
        empresaId,
        ats: "greenhouse",
        atsSlug: "acme",
        idExterno: String(contadorOfertas),
        titulo: "Ingeniero backend",
        texto: "Descripcion de prueba",
        url: `https://example.com/ofertas/${contadorOfertas}`,
      })
      .returning({ id: ofertas.id });
    if (!oferta) {
      throw new Error("[ERROR] no se pudo insertar la oferta de prueba");
    }
    await db.insert(puntuaciones).values({
      ofertaId: oferta.id,
      puntuacion: 50,
      motivo: "Motivo de prueba",
      creadaEn,
    });
  }

  it("sin puntuaciones devuelve el maximo completo", async () => {
    const tope = await crearTopeDiario({ db, maximo: 3, ahora: () => AHORA });

    expect(tope.restantes()).toBe(3);
  });

  it("tras un reinicio cuenta las puntuaciones de hoy y no supera el tope", async () => {
    const ahora = () => AHORA;
    await puntuar(new Date("2026-03-15T08:00:00Z"));
    await puntuar(new Date("2026-03-15T09:00:00Z"));

    // Primer proceso: quedan 3 - 2 = 1 llamada y se consume la ultima.
    const antes = await crearTopeDiario({ db, maximo: 3, ahora });
    expect(antes.restantes()).toBe(1);
    expect(antes.consumir()).toBe(true);
    expect(antes.consumir()).toBe(false);

    // La llamada consumida produce una puntuacion persistida. Simula el reinicio:
    // el tope nuevo debe partir de esa fila y no permitir mas llamadas.
    await puntuar(new Date("2026-03-15T10:00:00Z"));
    const despues = await crearTopeDiario({ db, maximo: 3, ahora });
    expect(despues.restantes()).toBe(0);
    expect(despues.consumir()).toBe(false);
  });

  it("no cuenta las puntuaciones de ayer UTC", async () => {
    await puntuar(new Date("2026-03-14T23:59:59.999Z"));
    await puntuar(new Date("2026-03-14T12:00:00Z"));

    const tope = await crearTopeDiario({ db, maximo: 3, ahora: () => AHORA });

    expect(tope.restantes()).toBe(3);
    expect(tope.consumir()).toBe(true);
  });

  it("si hay mas puntuaciones de hoy que el maximo, restantes es 0", async () => {
    await puntuar(new Date("2026-03-15T01:00:00Z"));
    await puntuar(new Date("2026-03-15T02:00:00Z"));
    await puntuar(new Date("2026-03-15T03:00:00Z"));
    await puntuar(new Date("2026-03-15T04:00:00Z"));

    const tope = await crearTopeDiario({ db, maximo: 2, ahora: () => AHORA });

    expect(tope.restantes()).toBe(0);
    expect(tope.consumir()).toBe(false);
  });

  it("suma las llamadas del asistente del dia (cualquier resultado) y no las de otro dia", async () => {
    const sesionId = randomUUID();
    const mensaje = (
      rol: "usuario" | "asistente",
      resultado: "en_curso" | "ok" | "error" | "timeout",
      creadoEn: Date,
    ) => ({ sesionId, rol, texto: "", resultado, creadoEn });
    await puntuar(new Date("2026-03-15T08:00:00Z"));
    await db
      .insert(asistenteMensajes)
      .values([
        mensaje("asistente", "ok", new Date("2026-03-15T09:00:00Z")),
        mensaje("asistente", "error", new Date("2026-03-15T09:30:00Z")),
        mensaje("asistente", "en_curso", new Date("2026-03-15T09:45:00Z")),
        // El mensaje del usuario no es una llamada al CLI.
        mensaje("usuario", "ok", new Date("2026-03-15T09:00:00Z")),
        // Ayer UTC: no cuenta.
        mensaje("asistente", "ok", new Date("2026-03-14T23:59:59.999Z")),
      ]);

    const tope = await crearTopeDiario({ db, maximo: 10, ahora: () => AHORA });

    // 1 puntuacion + 3 llamadas del asistente de hoy.
    expect(tope.restantes()).toBe(6);
  });

  // Oferta extraida (extraida_en fijado) y, opcionalmente, su puntuacion en la fecha indicada.
  async function extraer(extraidaEn: Date, puntuadaEn?: Date): Promise<void> {
    contadorOfertas += 1;
    const [oferta] = await db
      .insert(ofertas)
      .values({
        empresaId,
        ats: "greenhouse",
        atsSlug: "acme",
        idExterno: String(contadorOfertas),
        titulo: "Ingeniero backend",
        texto: "Descripcion de prueba",
        url: `https://example.com/ofertas/${contadorOfertas}`,
        extraidaEn,
      })
      .returning({ id: ofertas.id });
    if (!oferta) {
      throw new Error("[ERROR] no se pudo insertar la oferta de prueba");
    }
    if (puntuadaEn !== undefined) {
      await db.insert(puntuaciones).values({
        ofertaId: oferta.id,
        puntuacion: 50,
        motivo: "Motivo de prueba",
        creadaEn: puntuadaEn,
      });
    }
  }

  it("una oferta extraida hoy cuenta 1 aunque aun no tenga puntuacion", async () => {
    await extraer(new Date("2026-03-15T08:00:00Z"));

    const tope = await crearTopeDiario({ db, maximo: 3, ahora: () => AHORA });

    expect(tope.restantes()).toBe(2);
  });

  it("una oferta extraida hoy con su puntuacion de hoy cuenta 1 y no 2", async () => {
    await extraer(new Date("2026-03-15T08:00:00Z"), new Date("2026-03-15T08:05:00Z"));

    const tope = await crearTopeDiario({ db, maximo: 3, ahora: () => AHORA });

    expect(tope.restantes()).toBe(2);
  });

  it("una puntuacion de hoy de oferta con extraida_en NULL cuenta 1", async () => {
    await puntuar(new Date("2026-03-15T08:00:00Z"));

    const tope = await crearTopeDiario({ db, maximo: 3, ahora: () => AHORA });

    expect(tope.restantes()).toBe(2);
  });

  it("una oferta extraida ayer y puntuada ayer no cuenta hoy", async () => {
    await extraer(new Date("2026-03-14T20:00:00Z"), new Date("2026-03-14T20:05:00Z"));

    const tope = await crearTopeDiario({ db, maximo: 3, ahora: () => AHORA });

    expect(tope.restantes()).toBe(3);
  });

  it("con maximo 0 no permite consumir", async () => {
    const tope = await crearTopeDiario({ db, maximo: 0, ahora: () => AHORA });

    expect(tope.restantes()).toBe(0);
    expect(tope.consumir()).toBe(false);
  });
});
