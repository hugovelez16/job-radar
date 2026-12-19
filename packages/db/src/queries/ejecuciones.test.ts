import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  insertarEmpresa,
  insertarOferta,
  openTestDb,
  truncateTables,
  type Db,
  type TestDb,
} from "../../tests/helpers";
import { ejecuciones } from "../schema";
import {
  clasificarErrorEjecucion,
  contarEjecuciones,
  LIMITE_EJECUCIONES_POR_DEFECTO,
  listarEjecuciones,
} from "./ejecuciones";

describe("clasificarErrorEjecucion", () => {
  it("clasifica los errores conocidos en codigos cerrados sin conservar el mensaje crudo", () => {
    expect(
      clasificarErrorEjecucion({
        empresaId: 3,
        mensaje: 'Sin conector para ats "workable"',
      }),
    ).toEqual({ codigo: "sin_conector", esAviso: false });

    expect(
      clasificarErrorEjecucion({
        empresaId: 3,
        mensaje: "[WARNING] Sin ofertas desde hace 5 dias",
      }),
    ).toEqual({ codigo: "sin_ofertas", esAviso: true });

    expect(
      clasificarErrorEjecucion({
        empresaId: 0,
        mensaje: "[WARNING] Tope diario de claude -p alcanzado: 4 ofertas sin puntuar",
      }),
    ).toEqual({ codigo: "tope_diario", esAviso: true });

    expect(
      clasificarErrorEjecucion({
        empresaId: 3,
        mensaje: "Oferta 12 sin puntuar: stderr con ruta /app/secretos",
      }),
    ).toEqual({ codigo: "error_puntuacion", esAviso: true });

    expect(
      clasificarErrorEjecucion({
        empresaId: 3,
        mensaje: "Error HTTP 500 en https://interno.local/token=secreto",
      }),
    ).toEqual({ codigo: "error_conector", esAviso: false });

    expect(
      clasificarErrorEjecucion({
        empresaId: 0,
        mensaje: "ECONNREFUSED 127.0.0.1:5432 password=oculto",
      }),
    ).toEqual({ codigo: "error_general", esAviso: false });
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("consultas de ejecuciones", () => {
  let base: TestDb;
  let db: Db;

  beforeAll(async () => {
    base = await openTestDb();
    db = base.db;
  }, 60_000);

  beforeEach(async () => {
    await truncateTables(db);
  });

  afterAll(async () => {
    await base.close();
  });

  it("devuelve una lista vacia y total 0 si no hay ejecuciones", async () => {
    expect(await listarEjecuciones(db)).toEqual([]);
    expect(await contarEjecuciones(db)).toBe(0);
  });

  it("lista las pasadas mas recientes primero con duracion, resultado, ofertas nuevas y errores saneados por empresa", async () => {
    const empresaA = await insertarEmpresa(db, {
      nombre: "NubeSur",
      estado: "aprobada",
      ats: "greenhouse",
      atsSlug: "nubesur",
    });
    const empresaB = await insertarEmpresa(db, {
      nombre: "VegaTech",
      estado: "aprobada",
      ats: "workable",
      atsSlug: "vegatech",
    });

    const inicio1 = new Date("2026-12-10T08:00:00Z");
    const fin1 = new Date("2026-12-10T08:01:30Z");
    const inicio2 = new Date("2026-12-10T20:00:00Z");
    const fin2 = new Date("2026-12-10T20:00:45Z");

    const [ej1] = await db
      .insert(ejecuciones)
      .values({
        inicio: inicio1,
        fin: fin1,
        resultado: "ok",
        errores: [],
      })
      .returning({ id: ejecuciones.id });

    const [ej2] = await db
      .insert(ejecuciones)
      .values({
        inicio: inicio2,
        fin: fin2,
        resultado: "parcial",
        errores: [
          { empresaId: empresaB, mensaje: 'Sin conector para ats "workable"' },
          { empresaId: empresaA, mensaje: "Oferta 1 sin puntuar: stack interno /srv/app.ts:42" },
          { empresaId: empresaA, mensaje: "Oferta 2 sin puntuar: timeout interno" },
          { empresaId: 0, mensaje: "PostgreSQL error en 10.0.0.1:5432" },
        ],
      })
      .returning({ id: ejecuciones.id });

    // Ofertas creadas en pasada 1 y pasada 2 (mas una anterior fuera de ambas).
    await insertarOferta(db, {
      empresaId: empresaA,
      idExterno: "old",
      primeraVez: new Date("2026-12-09T08:00:00Z"),
    });
    await insertarOferta(db, {
      empresaId: empresaA,
      idExterno: "p1-a",
      primeraVez: inicio1,
    });
    await insertarOferta(db, {
      empresaId: empresaA,
      idExterno: "p1-b",
      primeraVez: new Date("2026-12-10T08:00:45Z"),
    });
    await insertarOferta(db, {
      empresaId: empresaA,
      idExterno: "p2-a",
      primeraVez: inicio2,
    });

    const filas = await listarEjecuciones(db);

    expect(filas).toHaveLength(2);
    expect(filas[0]).toEqual({
      id: ej2?.id,
      inicio: inicio2,
      fin: fin2,
      duracionMs: 45_000,
      resultado: "parcial",
      ofertasNuevas: 1,
      errores: [
        {
          empresaId: empresaB,
          empresaNombre: "VegaTech",
          codigo: "sin_conector",
          esAviso: false,
          ocurrencias: 1,
        },
        {
          empresaId: empresaA,
          empresaNombre: "NubeSur",
          codigo: "error_puntuacion",
          esAviso: true,
          ocurrencias: 2,
        },
        {
          empresaId: 0,
          empresaNombre: null,
          codigo: "error_general",
          esAviso: false,
          ocurrencias: 1,
        },
      ],
    });

    // Ningun detalle interno aparece serializado en la respuesta.
    const serializado = JSON.stringify(filas);
    expect(serializado).not.toContain("/srv/app.ts");
    expect(serializado).not.toContain("10.0.0.1");

    expect(filas[1]).toEqual({
      id: ej1?.id,
      inicio: inicio1,
      fin: fin1,
      duracionMs: 90_000,
      resultado: "ok",
      ofertasNuevas: 2,
      errores: [],
    });
  });

  it("maneja ejecuciones en curso (fin y resultado nulos) y paginacion", async () => {
    expect(LIMITE_EJECUCIONES_POR_DEFECTO).toBe(50);

    const inicioEnCurso = new Date("2026-12-12T08:00:00Z");
    const empresaId = await insertarEmpresa(db, { nombre: "Acme", estado: "aprobada" });
    await insertarOferta(db, { empresaId, idExterno: "en-curso", primeraVez: inicioEnCurso });

    await db.insert(ejecuciones).values([
      {
        inicio: new Date("2026-12-11T08:00:00Z"),
        fin: new Date("2026-12-11T08:01:00Z"),
        resultado: "ok",
        errores: [],
      },
      {
        inicio: new Date("2026-12-11T20:00:00Z"),
        fin: new Date("2026-12-11T20:01:00Z"),
        resultado: "error",
        errores: [{ empresaId: 999, mensaje: "HTTP 502" }],
      },
      {
        inicio: inicioEnCurso,
        fin: null,
        resultado: null,
        errores: [],
      },
    ]);

    expect(await contarEjecuciones(db)).toBe(3);

    const pagina1 = await listarEjecuciones(db, { limite: 2, desplazamiento: 0 });
    expect(pagina1).toHaveLength(2);
    expect(pagina1[0]).toMatchObject({
      inicio: inicioEnCurso,
      fin: null,
      duracionMs: null,
      resultado: null,
      ofertasNuevas: 1,
    });
    expect(pagina1[1]?.errores).toEqual([
      {
        empresaId: 999,
        empresaNombre: null,
        codigo: "error_conector",
        esAviso: false,
        ocurrencias: 1,
      },
    ]);

    const pagina2 = await listarEjecuciones(db, { limite: 2, desplazamiento: 2 });
    expect(pagina2).toHaveLength(1);
    expect(pagina2[0]?.resultado).toBe("ok");
  });
});
