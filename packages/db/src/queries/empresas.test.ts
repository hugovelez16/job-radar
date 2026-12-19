import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  insertarEmpresa,
  insertarOferta,
  openTestDb,
  truncateTables,
  type Db,
  type TestDb,
} from "../../tests/helpers";
import { ejecuciones, empresas } from "../schema";
import {
  actualizarEstadoEmpresa,
  contarEmpresas,
  LIMITE_EMPRESAS_POR_DEFECTO,
  listarEmpresas,
} from "./empresas";

describe.skipIf(!process.env.TEST_DATABASE_URL)("consultas de empresas", () => {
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

  it("devuelve una lista vacia y total 0 si no hay empresas", async () => {
    expect(await listarEmpresas(db)).toEqual([]);
    expect(await contarEmpresas(db)).toBe(0);
  });

  it("cuenta solo las ofertas activas (desaparecida = false) de cada empresa", async () => {
    const empresaId = await insertarEmpresa(db, {
      nombre: "NubeSur",
      estado: "aprobada",
      ats: "greenhouse",
      atsSlug: "nubesur",
    });
    const otraEmpresaId = await insertarEmpresa(db, {
      nombre: "SierraTech",
      estado: "aprobada",
      ats: "ashby",
      atsSlug: "sierratech",
    });
    await insertarOferta(db, { empresaId, idExterno: "1", desaparecida: false });
    await insertarOferta(db, { empresaId, idExterno: "2", desaparecida: false });
    await insertarOferta(db, { empresaId, idExterno: "3", desaparecida: true });
    await insertarOferta(db, {
      empresaId: otraEmpresaId,
      ats: "ashby",
      atsSlug: "sierratech",
      idExterno: "4",
      desaparecida: false,
    });
    await insertarOferta(db, {
      empresaId: otraEmpresaId,
      ats: "ashby",
      atsSlug: "sierratech",
      idExterno: "5",
      desaparecida: false,
    });

    const filas = await listarEmpresas(db);

    expect(filas).toEqual([
      {
        id: empresaId,
        nombre: "NubeSur",
        ats: "greenhouse",
        atsSlug: "nubesur",
        estado: "aprobada",
        ofertasActivas: 2,
        ultimaPasadaFecha: null,
        ultimaPasadaResultado: null,
      },
      {
        id: otraEmpresaId,
        nombre: "SierraTech",
        ats: "ashby",
        atsSlug: "sierratech",
        estado: "aprobada",
        ofertasActivas: 2,
        ultimaPasadaFecha: null,
        ultimaPasadaResultado: null,
      },
    ]);
  });

  it("ordena candidatas primero, luego aprobadas, luego descartadas y alfabeticamente por nombre", async () => {
    const descId = await insertarEmpresa(db, { nombre: "Alpha Desc", estado: "descartada" });
    const aprobZId = await insertarEmpresa(db, { nombre: "Zeta Aprob", estado: "aprobada" });
    const aprobAId = await insertarEmpresa(db, { nombre: "Beta Aprob", estado: "aprobada" });
    const candBId = await insertarEmpresa(db, { nombre: "Delta Cand", estado: "candidata" });
    const candAId = await insertarEmpresa(db, { nombre: "Alba Cand", estado: "candidata" });

    const ids = (await listarEmpresas(db)).map((fila) => fila.id);

    expect(ids).toEqual([candAId, candBId, aprobAId, aprobZId, descId]);
  });

  it("filtra por estado y cuenta el total filtrado", async () => {
    const cand = await insertarEmpresa(db, { nombre: "Cand 1", estado: "candidata" });
    const aprob = await insertarEmpresa(db, { nombre: "Aprob 1", estado: "aprobada" });
    const desc = await insertarEmpresa(db, { nombre: "Desc 1", estado: "descartada" });

    expect((await listarEmpresas(db, { estado: "candidata" })).map((f) => f.id)).toEqual([cand]);
    expect(await contarEmpresas(db, { estado: "candidata" })).toBe(1);

    expect((await listarEmpresas(db, { estado: "aprobada" })).map((f) => f.id)).toEqual([aprob]);
    expect(await contarEmpresas(db, { estado: "aprobada" })).toBe(1);

    expect((await listarEmpresas(db, { estado: "descartada" })).map((f) => f.id)).toEqual([desc]);
    expect(await contarEmpresas(db, { estado: "descartada" })).toBe(1);
    expect(await contarEmpresas(db)).toBe(3);
  });

  it("aplica limite 50 por defecto y permite paginar con limite y desplazamiento", async () => {
    expect(LIMITE_EMPRESAS_POR_DEFECTO).toBe(50);

    for (let i = 1; i <= 55; i += 1) {
      await insertarEmpresa(db, {
        nombre: `Empresa ${String(i).padStart(2, "0")}`,
        estado: "aprobada",
      });
    }

    const pagina1 = await listarEmpresas(db);
    const pagina2 = await listarEmpresas(db, { desplazamiento: 50 });

    expect(pagina1).toHaveLength(50);
    expect(pagina2).toHaveLength(5);
    expect(await contarEmpresas(db)).toBe(55);

    const personalizada = await listarEmpresas(db, { limite: 2, desplazamiento: 2 });
    expect(personalizada.map((f) => f.nombre)).toEqual(["Empresa 03", "Empresa 04"]);
  });

  it("asocia la fecha y el resultado de la ultima pasada finalizada a cada empresa aprobada", async () => {
    const antes = new Date("2026-12-10T07:00:00Z");
    const inicioPasada1 = new Date("2026-12-10T08:00:00Z");
    const finPasada1 = new Date("2026-12-10T08:02:00Z");
    const inicioPasada2 = new Date("2026-12-10T20:00:00Z");
    const finPasada2 = new Date("2026-12-10T20:03:00Z");
    const despues = new Date("2026-12-11T09:00:00Z");

    const okId = await insertarEmpresa(db, {
      nombre: "Aprobada Ok",
      estado: "aprobada",
      ats: "greenhouse",
      atsSlug: "ok",
      creadaEn: antes,
    });
    const falloId = await insertarEmpresa(db, {
      nombre: "Aprobada Fallo",
      estado: "aprobada",
      ats: "workable",
      atsSlug: "fallo",
      creadaEn: antes,
    });
    const nuevaAprobId = await insertarEmpresa(db, {
      nombre: "Aprobada Nueva",
      estado: "aprobada",
      ats: "lever",
      atsSlug: "nueva",
      creadaEn: despues,
    });
    const candId = await insertarEmpresa(db, {
      nombre: "Candidata",
      estado: "candidata",
      creadaEn: antes,
    });

    await db.insert(ejecuciones).values([
      {
        inicio: inicioPasada1,
        fin: finPasada1,
        resultado: "ok",
        errores: [],
      },
      {
        inicio: inicioPasada2,
        fin: finPasada2,
        resultado: "parcial",
        errores: [
          { empresaId: falloId, mensaje: 'Sin conector para ats "workable"' },
          { empresaId: okId, mensaje: "[WARNING] Sin ofertas desde hace 4 dias" },
        ],
      },
      // Ejecucion en curso sin finalizar: no pisa el resultado de la ultima finalizada.
      {
        inicio: new Date("2026-12-11T08:00:00Z"),
        fin: null,
        resultado: null,
        errores: [],
      },
    ]);

    const filas = await listarEmpresas(db);
    const porId = new Map(filas.map((f) => [f.id, f]));

    expect(porId.get(okId)?.ultimaPasadaFecha).toEqual(inicioPasada2);
    expect(porId.get(okId)?.ultimaPasadaResultado).toBe("ok");

    expect(porId.get(falloId)?.ultimaPasadaFecha).toEqual(inicioPasada2);
    expect(porId.get(falloId)?.ultimaPasadaResultado).toBe("error");

    expect(porId.get(nuevaAprobId)?.ultimaPasadaFecha).toBeNull();
    expect(porId.get(nuevaAprobId)?.ultimaPasadaResultado).toBeNull();

    expect(porId.get(candId)?.ultimaPasadaFecha).toBeNull();
    expect(porId.get(candId)?.ultimaPasadaResultado).toBeNull();
  });

  it("marca error en todas las aprobadas si la ultima pasada fallo globalmente", async () => {
    const empresaId = await insertarEmpresa(db, {
      nombre: "Aprobada",
      estado: "aprobada",
      creadaEn: new Date("2026-12-10T07:00:00Z"),
    });
    const inicio = new Date("2026-12-10T08:00:00Z");

    await db.insert(ejecuciones).values({
      inicio,
      fin: new Date("2026-12-10T08:00:10Z"),
      resultado: "error",
      errores: [{ empresaId: 0, mensaje: "Error de conexion" }],
    });

    const [fila] = await listarEmpresas(db);
    expect(fila?.id).toBe(empresaId);
    expect(fila?.ultimaPasadaFecha).toEqual(inicio);
    expect(fila?.ultimaPasadaResultado).toBe("error");
  });

  it("actualizarEstadoEmpresa solo permite transiciones desde candidata a aprobada o descartada", async () => {
    const cand1 = await insertarEmpresa(db, { nombre: "C1", estado: "candidata" });
    const cand2 = await insertarEmpresa(db, { nombre: "C2", estado: "candidata" });

    expect(await actualizarEstadoEmpresa(db, cand1, "aprobada")).toBe(true);
    expect(await actualizarEstadoEmpresa(db, cand1, "descartada")).toBe(false);

    expect(await actualizarEstadoEmpresa(db, cand2, "descartada")).toBe(true);
    expect(await actualizarEstadoEmpresa(db, cand2, "aprobada")).toBe(false);

    expect(await actualizarEstadoEmpresa(db, 999_999, "aprobada")).toBe(false);

    const todas = await db.select({ id: empresas.id, estado: empresas.estado }).from(empresas);
    expect(new Map(todas.map((f) => [f.id, f.estado]))).toEqual(
      new Map([
        [cand1, "aprobada"],
        [cand2, "descartada"],
      ]),
    );
  });
});
