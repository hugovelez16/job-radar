import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as paquete from "../src/index.js";
import { listarOfertasNuevasDesde } from "../src/queries/resumen.js";
import { estadosOferta } from "../src/schema.js";
import {
  insertarEmpresa,
  insertarOferta,
  insertarPuntuacion,
  openTestDb,
  truncateTables,
  type TestDb,
} from "./helpers";

const DESDE = new Date("2026-06-01T00:00:00Z");

describe.skipIf(!process.env.TEST_DATABASE_URL)("listarOfertasNuevasDesde", () => {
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

  it("excluye las ofertas rechazadas por el agente y conserva las nuevas, las que no tienen estado y las de otros estados", async () => {
    const empresaId = await insertarEmpresa(base.db, { nombre: "Acme" });
    const primeraVez = new Date("2026-06-02T10:00:00Z");
    const sinFila = await insertarOferta(base.db, {
      empresaId,
      idExterno: "sin-fila",
      titulo: "Sin fila",
      primeraVez,
    });
    const nueva = await insertarOferta(base.db, {
      empresaId,
      idExterno: "nueva",
      titulo: "Nueva",
      primeraVez,
    });
    const interesa = await insertarOferta(base.db, {
      empresaId,
      idExterno: "interesa",
      titulo: "Interesa",
      primeraVez,
    });
    const rechazada = await insertarOferta(base.db, {
      empresaId,
      idExterno: "rechazada",
      titulo: "Rechazada por el agente",
      primeraVez,
    });
    await base.db.insert(estadosOferta).values([
      { ofertaId: nueva, estado: "nueva" },
      { ofertaId: interesa, estado: "interesa" },
      { ofertaId: rechazada, estado: "rechazada_por_agente" },
    ]);

    const ids = (await listarOfertasNuevasDesde(base.db, DESDE)).map((oferta) => oferta.id);

    expect(ids.sort((a, b) => a - b)).toEqual([sinFila, nueva, interesa].sort((a, b) => a - b));
    expect(ids).not.toContain(rechazada);
  });

  it("se exporta desde el indice del paquete", () => {
    expect(typeof paquete.listarOfertasNuevasDesde).toBe("function");
  });

  it("devuelve solo las ofertas con primeraVez >= desde que no estan desaparecidas", async () => {
    const empresaId = await insertarEmpresa(base.db, { nombre: "Acme" });
    await insertarOferta(base.db, {
      empresaId,
      idExterno: "anterior",
      titulo: "Anterior",
      primeraVez: new Date("2026-05-31T23:59:59Z"),
    });
    const idPosterior = await insertarOferta(base.db, {
      empresaId,
      idExterno: "posterior",
      titulo: "Posterior vigente",
      ubicacion: "Madrid",
      sueldo: "40.000 EUR",
      primeraVez: new Date("2026-06-02T10:00:00Z"),
    });
    await insertarOferta(base.db, {
      empresaId,
      idExterno: "desaparecida",
      titulo: "Posterior desaparecida",
      primeraVez: new Date("2026-06-03T10:00:00Z"),
      desaparecida: true,
    });

    const ofertas = await listarOfertasNuevasDesde(base.db, DESDE);

    expect(ofertas).toEqual([
      {
        id: idPosterior,
        titulo: "Posterior vigente",
        empresa: "Acme",
        ubicacion: "Madrid",
        sueldo: "40.000 EUR",
        puntuacion: null,
      },
    ]);
  });

  it("incluye la oferta cuya primeraVez coincide exactamente con desde", async () => {
    const empresaId = await insertarEmpresa(base.db, { nombre: "Acme" });
    const idExacta = await insertarOferta(base.db, {
      empresaId,
      idExterno: "exacta",
      primeraVez: DESDE,
    });

    const ofertas = await listarOfertasNuevasDesde(base.db, DESDE);

    expect(ofertas.map((o) => o.id)).toEqual([idExacta]);
  });

  it("devuelve un array vacio cuando no hay ofertas nuevas", async () => {
    const empresaId = await insertarEmpresa(base.db, { nombre: "Acme" });
    await insertarOferta(base.db, {
      empresaId,
      idExterno: "antigua",
      primeraVez: new Date("2026-01-01T00:00:00Z"),
    });

    await expect(listarOfertasNuevasDesde(base.db, DESDE)).resolves.toEqual([]);
  });

  it("ordena por nombre de empresa y luego por titulo", async () => {
    const acme = await insertarEmpresa(base.db, { nombre: "Acme", ats: "greenhouse", atsSlug: "acme" });
    const zeta = await insertarEmpresa(base.db, { nombre: "Zeta", ats: "lever", atsSlug: "zeta" });
    const idZetaA = await insertarOferta(base.db, {
      empresaId: zeta,
      idExterno: "z1",
      titulo: "Analista",
      primeraVez: new Date("2026-06-02T10:00:00Z"),
    });
    const idAcmeB = await insertarOferta(base.db, {
      empresaId: acme,
      idExterno: "a1",
      titulo: "Backend",
      primeraVez: new Date("2026-06-02T10:00:00Z"),
    });
    const idAcmeA = await insertarOferta(base.db, {
      empresaId: acme,
      idExterno: "a2",
      titulo: "Arquitecto",
      primeraVez: new Date("2026-06-02T10:00:00Z"),
    });

    const ofertas = await listarOfertasNuevasDesde(base.db, DESDE);

    expect(ofertas.map((o) => o.id)).toEqual([idAcmeA, idAcmeB, idZetaA]);
  });

  describe("puntuacion", () => {
    it("devuelve null cuando la oferta no tiene puntuaciones", async () => {
      const empresaId = await insertarEmpresa(base.db, { nombre: "Acme" });
      const idOferta = await insertarOferta(base.db, {
        empresaId,
        idExterno: "sin-puntuar",
        primeraVez: new Date("2026-06-02T10:00:00Z"),
      });

      const ofertas = await listarOfertasNuevasDesde(base.db, DESDE);

      expect(ofertas.find((o) => o.id === idOferta)?.puntuacion).toBeNull();
    });

    it("devuelve la puntuacion de la ultima creadaEn, no la de menor id", async () => {
      const empresaId = await insertarEmpresa(base.db, { nombre: "Acme" });
      const idOferta = await insertarOferta(base.db, {
        empresaId,
        idExterno: "varias",
        primeraVez: new Date("2026-06-02T10:00:00Z"),
      });
      // Se inserta primero la mas reciente: el resultado debe depender de creadaEn.
      await insertarPuntuacion(base.db, {
        ofertaId: idOferta,
        puntuacion: 85,
        creadaEn: new Date("2026-06-03T10:00:00Z"),
      });
      await insertarPuntuacion(base.db, {
        ofertaId: idOferta,
        puntuacion: 60,
        creadaEn: new Date("2026-06-01T10:00:00Z"),
      });
      await insertarPuntuacion(base.db, {
        ofertaId: idOferta,
        puntuacion: 70,
        creadaEn: new Date("2026-06-02T12:00:00Z"),
      });

      const ofertas = await listarOfertasNuevasDesde(base.db, DESDE);

      expect(ofertas.find((o) => o.id === idOferta)?.puntuacion).toBe(85);
    });

    it("con la misma creadaEn gana la puntuacion de mayor id", async () => {
      const empresaId = await insertarEmpresa(base.db, { nombre: "Acme" });
      const idOferta = await insertarOferta(base.db, {
        empresaId,
        idExterno: "empate",
        primeraVez: new Date("2026-06-02T10:00:00Z"),
      });
      const mismoInstante = new Date("2026-06-02T11:00:00Z");
      await insertarPuntuacion(base.db, {
        ofertaId: idOferta,
        puntuacion: 40,
        creadaEn: mismoInstante,
      });
      await insertarPuntuacion(base.db, {
        ofertaId: idOferta,
        puntuacion: 90,
        creadaEn: mismoInstante,
      });

      const ofertas = await listarOfertasNuevasDesde(base.db, DESDE);

      expect(ofertas.find((o) => o.id === idOferta)?.puntuacion).toBe(90);
    });

    it("no mezcla las puntuaciones de ofertas distintas", async () => {
      const empresaId = await insertarEmpresa(base.db, { nombre: "Acme" });
      const conPuntuacion = await insertarOferta(base.db, {
        empresaId,
        idExterno: "con",
        titulo: "Con puntuacion",
        primeraVez: new Date("2026-06-02T10:00:00Z"),
      });
      const sinPuntuacion = await insertarOferta(base.db, {
        empresaId,
        idExterno: "sin",
        titulo: "Sin puntuacion",
        primeraVez: new Date("2026-06-02T10:00:00Z"),
      });
      await insertarPuntuacion(base.db, {
        ofertaId: conPuntuacion,
        puntuacion: 77,
        creadaEn: new Date("2026-06-02T11:00:00Z"),
      });

      const ofertas = await listarOfertasNuevasDesde(base.db, DESDE);

      expect(ofertas.find((o) => o.id === conPuntuacion)?.puntuacion).toBe(77);
      expect(ofertas.find((o) => o.id === sinPuntuacion)?.puntuacion).toBeNull();
    });
  });
});
