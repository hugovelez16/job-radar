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
import { ejecuciones, empresas, estadosOferta } from "../schema";
import {
  actualizarEstadoEmpresa,
  contarEmpresas,
  extraerErroresPasadasEmpresa,
  LIMITE_EMPRESAS_POR_DEFECTO,
  listarEmpresas,
  obtenerDetalleEmpresa,
} from "./empresas";

describe("extraerErroresPasadasEmpresa", () => {
  it("filtra por empresaId, clasifica con codigos cerrados, agrupa duplicados por pasada y sanea mensajes crudos", () => {
    const fecha2 = new Date("2026-12-11T08:00:00Z");
    const fecha1 = new Date("2026-12-10T20:00:00Z");

    const errores = extraerErroresPasadasEmpresa(7, [
      {
        id: 12,
        inicio: fecha2,
        resultado: "parcial",
        errores: [
          { empresaId: 7, mensaje: "Error HTTP 502 en https://interno.local/token=secreto" },
          { empresaId: 7, mensaje: "Timeout en /srv/app/conector.ts password=oculto" },
          { empresaId: 7, mensaje: "[WARNING] Sin ofertas desde hace 4 dias" },
          { empresaId: 9, mensaje: 'Sin conector para ats "workable"' },
          { empresaId: 0, mensaje: "ECONNREFUSED 10.0.0.1:5432" },
        ],
      },
      {
        id: 11,
        inicio: fecha1,
        resultado: "error",
        errores: [
          {
            empresaId: 7,
            mensaje: "Oferta 44 sin puntuar: <script>alert(1)</script> /var/log/secret",
          },
          { empresaId: 7, mensaje: 12345 },
        ],
      },
      {
        id: 10,
        inicio: new Date("2026-12-10T08:00:00Z"),
        resultado: "ok",
        errores: null,
      },
    ]);

    expect(errores).toEqual([
      {
        ejecucionId: 12,
        fecha: fecha2,
        resultadoEjecucion: "parcial",
        codigo: "error_conector",
        esAviso: false,
        ocurrencias: 2,
      },
      {
        ejecucionId: 12,
        fecha: fecha2,
        resultadoEjecucion: "parcial",
        codigo: "sin_ofertas",
        esAviso: true,
        ocurrencias: 1,
      },
      {
        ejecucionId: 11,
        fecha: fecha1,
        resultadoEjecucion: "error",
        codigo: "error_puntuacion",
        esAviso: true,
        ocurrencias: 1,
      },
      {
        ejecucionId: 11,
        fecha: fecha1,
        resultadoEjecucion: "error",
        codigo: "error_conector",
        esAviso: false,
        ocurrencias: 1,
      },
    ]);

    const serializado = JSON.stringify(errores);
    expect(serializado).not.toContain("secreto");
    expect(serializado).not.toContain("password=oculto");
    expect(serializado).not.toContain("/srv/app");
    expect(serializado).not.toContain("<script>");
    expect(serializado).not.toContain("10.0.0.1");
  });
});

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

  it("obtenerDetalleEmpresa devuelve null si la empresa no existe", async () => {
    expect(await obtenerDetalleEmpresa(db, 999_999)).toBeNull();
  });

  it("obtenerDetalleEmpresa devuelve campos, ofertas ordenadas y errores saneados de la empresa", async () => {
    const creadaEn = new Date("2026-12-01T10:00:00Z");
    const empresaId = await insertarEmpresa(db, {
      nombre: "NubeSur Sistemas",
      estado: "aprobada",
      ats: "greenhouse",
      atsSlug: "nubesur",
      urlEmpleo: "https://boards.greenhouse.io/nubesur",
      creadaEn,
    });
    const otraEmpresaId = await insertarEmpresa(db, {
      nombre: "Otra SA",
      estado: "aprobada",
      ats: "lever",
      atsSlug: "otra",
    });

    const ofertaActivaAlta = await insertarOferta(db, {
      empresaId,
      idExterno: "a1",
      titulo: "Platform Engineer",
      ubicacion: "Granada",
      sueldo: "55.000 EUR",
      desaparecida: false,
    });
    await insertarPuntuacion(db, {
      ofertaId: ofertaActivaAlta,
      puntuacion: 90,
      motivo: "Encaje alto",
    });
    await db.insert(estadosOferta).values({ ofertaId: ofertaActivaAlta, estado: "interesa" });

    const ofertaActivaSinPuntuar = await insertarOferta(db, {
      empresaId,
      idExterno: "a2",
      titulo: "Backend Go",
      ubicacion: null,
      sueldo: null,
      desaparecida: false,
    });

    const ofertaDesaparecida = await insertarOferta(db, {
      empresaId,
      idExterno: "d1",
      titulo: "SRE Antigua",
      desaparecida: true,
    });
    await insertarPuntuacion(db, {
      ofertaId: ofertaDesaparecida,
      puntuacion: 95,
      motivo: "Muy buena",
    });

    // Oferta de otra empresa: no debe aparecer.
    await insertarOferta(db, {
      empresaId: otraEmpresaId,
      ats: "lever",
      atsSlug: "otra",
      idExterno: "o1",
      titulo: "Ajena",
    });

    const inicio1 = new Date("2026-12-10T08:00:00Z");
    const inicio2 = new Date("2026-12-10T20:00:00Z");
    const [ej1] = await db
      .insert(ejecuciones)
      .values({
        inicio: inicio1,
        fin: new Date("2026-12-10T08:01:00Z"),
        resultado: "ok",
        errores: [{ empresaId: otraEmpresaId, mensaje: "Error ajeno" }],
      })
      .returning({ id: ejecuciones.id });
    const [ej2] = await db
      .insert(ejecuciones)
      .values({
        inicio: inicio2,
        fin: new Date("2026-12-10T20:01:00Z"),
        resultado: "parcial",
        errores: [
          { empresaId, mensaje: "Error HTTP 500 en /srv/secretos/token=abc" },
          { empresaId: otraEmpresaId, mensaje: "Error otra empresa" },
        ],
      })
      .returning({ id: ejecuciones.id });

    const detalle = await obtenerDetalleEmpresa(db, empresaId);
    expect(detalle).not.toBeNull();
    expect(detalle).toMatchObject({
      id: empresaId,
      nombre: "NubeSur Sistemas",
      estado: "aprobada",
      ats: "greenhouse",
      atsSlug: "nubesur",
      urlEmpleo: "https://boards.greenhouse.io/nubesur",
      creadaEn,
      ofertasActivas: 2,
    });

    expect(detalle?.ofertas.map((o) => o.id)).toEqual([
      ofertaActivaAlta,
      ofertaActivaSinPuntuar,
      ofertaDesaparecida,
    ]);
    expect(detalle?.ofertas[0]).toMatchObject({
      id: ofertaActivaAlta,
      titulo: "Platform Engineer",
      puntuacion: 90,
      estado: "interesa",
      desaparecida: false,
    });
    expect(detalle?.ofertas[1]).toMatchObject({
      id: ofertaActivaSinPuntuar,
      puntuacion: null,
      estado: "nueva",
      desaparecida: false,
    });
    expect(detalle?.ofertas[2]?.desaparecida).toBe(true);

    expect(ej1?.id).toBeDefined();
    expect(detalle?.erroresRecientes).toEqual([
      {
        ejecucionId: ej2?.id,
        fecha: inicio2,
        resultadoEjecucion: "parcial",
        codigo: "error_conector",
        esAviso: false,
        ocurrencias: 1,
      },
    ]);
    expect(JSON.stringify(detalle)).not.toContain("/srv/secretos");
    expect(JSON.stringify(detalle)).not.toContain("token=abc");
  });
});
