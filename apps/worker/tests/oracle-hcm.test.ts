import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { fetchOracleHcm, fetchOracleHcmConOmitidas } from "../src/connectors/oracle-hcm.js";
import {
  BoardNoEncontradoError,
  RespuestaInvalidaError,
} from "../src/connectors/greenhouse.js";
import { HttpError, RedError } from "../src/http.js";

const HOST = "fa-acme-saasfaprod1.fa.ocs.oraclecloud.com";
const SITIO = "CX_1";
const SLUG = `${HOST}/${SITIO}`;
const BASE = `https://${HOST}`;
const RUTA_LISTADO = "/hcmRestApi/resources/latest/recruitingCEJobRequisitions";
const RUTA_DETALLE = "/hcmRestApi/resources/latest/recruitingCEJobRequisitionDetails";

const ID_101 = "300000100000101";
const ID_102 = "300000100000102";
const ID_103 = "300000100000103";
const URL_OFERTA_101 = `${BASE}/hcmUI/CandidateExperience/en/sites/${SITIO}/job/${ID_101}`;

const DETALLE_FIXTURE: Record<string, string> = {
  [ID_101]: "detalle-101.json",
  [ID_102]: "detalle-102.json",
  [ID_103]: "detalle-103.json",
};

interface Respuesta {
  status: number;
  cuerpo: string;
}

interface Peticion {
  url: string;
  metodo: string;
}

type Manejador = (peticion: Peticion) => Respuesta;

function leerFixture(nombre: string): string {
  return readFileSync(new URL(`./fixtures/oracle-hcm/${nombre}`, import.meta.url), "utf8");
}

function json(cuerpo: string, status = 200): Respuesta {
  return { status, cuerpo };
}

/** Envuelve un manejador en un fetch falso que registra las peticiones. Las rutas no previstas devuelven 418 (no se reintenta). */
function fetchConManejador(manejador: Manejador) {
  return vi.fn<typeof fetch>(async (url, init) => {
    const respuesta = manejador({ url: String(url), metodo: init?.method ?? "GET" });
    return new Response(respuesta.cuerpo, {
      status: respuesta.status,
      headers: { "content-type": "application/json" },
    });
  });
}

function esListado(url: string): boolean {
  return new URL(url).pathname === RUTA_LISTADO;
}

function esDetalle(url: string): boolean {
  return new URL(url).pathname === RUTA_DETALLE;
}

/** Valor del parametro finder ya decodificado (comillas y separadores incluidos). */
function finder(url: string): string {
  return new URL(url).searchParams.get("finder") ?? "";
}

function offsetDelListado(url: string): number {
  return Number(/offset=(\d+)/.exec(finder(url))?.[1]);
}

function idDelDetalle(url: string): string | undefined {
  return /Id="([^"]+)"/.exec(finder(url))?.[1];
}

interface OpcionesManejador {
  listado?: (offset: number) => Respuesta;
  detalles?: Record<string, Respuesta>;
}

/** Manejador con las fixtures de acme; `listado` y `detalles` permiten sobrescribir respuestas. */
function manejadorFixtures(opciones: OpcionesManejador = {}): Manejador {
  return ({ url, metodo }) => {
    if (metodo === "GET" && esListado(url)) {
      const porOffset = opciones.listado ?? (() => json(leerFixture("listado.json")));
      return porOffset(offsetDelListado(url));
    }
    if (metodo === "GET" && esDetalle(url)) {
      const id = idDelDetalle(url) ?? "";
      if (opciones.detalles !== undefined && id in opciones.detalles) {
        return opciones.detalles[id] as Respuesta;
      }
      const fixture = DETALLE_FIXTURE[id];
      if (fixture !== undefined) {
        return json(leerFixture(fixture));
      }
    }
    return json("{}", 418);
  };
}

function requisicionGenerada(n: number) {
  return {
    Id: `ID${n}`,
    Title: `Oferta ${n}`,
    PostedDate: "2026-03-01",
    PrimaryLocation: "Madrid, Espana",
    WorkplaceTypeCode: "ORA_REMOTE",
  };
}

function listadoGenerado(desde: number, hasta: number, total: number): string {
  const requisitionList: ReturnType<typeof requisicionGenerada>[] = [];
  for (let n = desde; n < hasta; n++) {
    requisitionList.push(requisicionGenerada(n));
  }
  return JSON.stringify({ items: [{ TotalJobsCount: total, requisitionList }], hasMore: false });
}

function detalleGenerado(n: number): string {
  return JSON.stringify({
    items: [
      {
        Id: `ID${n}`,
        Title: `Oferta ${n}`,
        ExternalPostedStartDate: "2026-03-01",
        ExternalDescriptionStr: `<p>Descripcion ${n}</p>`,
        PrimaryLocation: "Madrid, Espana",
        WorkplaceTypeCode: "ORA_REMOTE",
      },
    ],
  });
}

/**
 * Manejador generado con `total` ofertas declaradas. `existentes` (por defecto total) es cuantas
 * existen de verdad: si es menor, el listado declara mas de las que devuelve. `pagina` es el
 * tamano de pagina (limit 200 por defecto, como el conector).
 */
function manejadorGenerado(
  opciones: { total: number; existentes?: number; pagina?: number },
): Manejador {
  const { total, existentes = total, pagina = 200 } = opciones;
  return ({ url, metodo }) => {
    if (metodo === "GET" && esListado(url)) {
      const desde = offsetDelListado(url);
      return json(listadoGenerado(desde, Math.min(desde + pagina, existentes), total));
    }
    const n = Number(/^ID(\d+)$/.exec(idDelDetalle(url) ?? "")?.[1]);
    if (metodo === "GET" && esDetalle(url) && Number.isInteger(n) && n < existentes) {
      return json(detalleGenerado(n));
    }
    return json("{}", 418);
  };
}

/** Manejador generado (ofertas ID0..ID{total-1}) en el que los detalles indicados por Id responden con el estado dado. */
function manejadorGeneradoCon(total: number, estados: Record<string, number>): Manejador {
  const base = manejadorGenerado({ total });
  return (peticion) => {
    const id = esDetalle(peticion.url) ? idDelDetalle(peticion.url) : undefined;
    const estado = id !== undefined && peticion.metodo === "GET" ? estados[id] : undefined;
    if (estado !== undefined) {
      return json(estado === 500 || estado === 429 ? "" : "{}", estado);
    }
    return base(peticion);
  };
}

/** Mapa { ID<n>: estado } para las ofertas ID0..ID{hasta-1} con el mismo estado de error. */
function fallosEnRango(hasta: number, estado: number): Record<string, number> {
  const estados: Record<string, number> = {};
  for (let n = 0; n < hasta; n++) {
    estados[`ID${n}`] = estado;
  }
  return estados;
}

const sleepInmediato = async (): Promise<void> => {};

function sleepEspia() {
  return vi.fn<(ms: number) => Promise<void>>(async () => {});
}

function peticionesListado(fetchImpl: ReturnType<typeof fetchConManejador>) {
  return fetchImpl.mock.calls.filter(([url]) => esListado(String(url)));
}

function peticionesDetalle(fetchImpl: ReturnType<typeof fetchConManejador>) {
  return fetchImpl.mock.calls.filter(([url]) => esDetalle(String(url)));
}

function fetchQueNuncaResponde() {
  return vi.fn<typeof fetch>(
    (_url, init) =>
      new Promise<Response>((_resolver, rechazar) => {
        const senal = init?.signal;
        senal?.addEventListener("abort", () => rechazar(senal?.reason));
      }),
  );
}

describe("fetchOracleHcm", () => {
  describe("validacion del slug", () => {
    it.each([
      "",
      "fa-acme-saasfaprod1.fa.ocs.oraclecloud.com",
      "fa-acme.example.com/CX_1",
      "fa-acme.fa.ocs.oraclecloud.com.evil.com/CX_1",
      "fa-acme.fa.ocs.oraclecloud.com/CX 1",
      "fa-acme.fa.ocs.oraclecloud.com/",
      "fa-acme.fa.ocs.oraclecloud.com/CX_1/extra",
    ])(
      "el slug '%s' lanza RespuestaInvalidaError sin hacer peticiones",
      async (slugInvalido) => {
        const fetchImpl = fetchConManejador(manejadorFixtures());

        await expect(
          fetchOracleHcm(slugInvalido, { fetchImpl, sleep: sleepInmediato }),
        ).rejects.toBeInstanceOf(RespuestaInvalidaError);
        expect(fetchImpl).not.toHaveBeenCalled();
      },
    );

    it("el error de slug invalido indica que el ATS es Oracle HCM", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      const error = await fetchOracleHcm("acme", { fetchImpl, sleep: sleepInmediato }).catch(
        (e: unknown) => e,
      );

      expect((error as Error).message).toContain("Oracle HCM");
    });
  });

  describe("caso feliz", () => {
    it("devuelve una oferta normalizada por cada requisition del listado, en su orden", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      const ofertas = await fetchOracleHcm(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas.map((o) => o.idExterno)).toEqual([ID_101, ID_102, ID_103]);
    });

    it("mapea los campos de la oferta completa", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      const [oferta] = await fetchOracleHcm(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(oferta).toMatchObject({
        ats: "oraclehcm",
        slug: SLUG,
        idExterno: ID_101,
        titulo: "Ingeniero/a de backend",
        ubicacion: "Madrid, Espana (remoto)",
        url: URL_OFERTA_101,
      });
    });

    it("antepone las lineas de contrato y jornada al texto, que va en texto plano", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      const [oferta] = await fetchOracleHcm(SLUG, { fetchImpl, sleep: sleepInmediato });
      const texto = oferta?.texto ?? "";

      expect(texto).toContain("Tipo de contrato: Indefinido");
      expect(texto).toContain("Jornada: Jornada completa");
      expect(texto.indexOf("Tipo de contrato")).toBeLessThan(texto.indexOf("Jornada:"));
      expect(texto.indexOf("Jornada:")).toBeLessThan(texto.indexOf("Somos acme"));
      expect(texto).toContain("Somos acme, servicios para pymes.");
      expect(texto).toContain("Stack: Python & SQL.");
      expect(texto).toContain("Desarrollo de APIs REST.");
      expect(texto).toContain("Experiencia en mantenimiento de bases de datos.");
      expect(texto).not.toMatch(/<[a-z/]/i);
    });

    it("concatena descripcion, responsabilidades y cualificaciones en ese orden", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      const [oferta] = await fetchOracleHcm(SLUG, { fetchImpl, sleep: sleepInmediato });
      const texto = oferta?.texto ?? "";

      const posDescripcion = texto.indexOf("Somos acme");
      const posResponsabilidades = texto.indexOf("Desarrollo de APIs REST.");
      const posCualificaciones = texto.indexOf("Experiencia en mantenimiento");
      expect(posDescripcion).toBeGreaterThanOrEqual(0);
      expect(posResponsabilidades).toBeGreaterThan(posDescripcion);
      expect(posCualificaciones).toBeGreaterThan(posResponsabilidades);
    });

    it("usa ExternalPostedStartDate del detalle como fechaPublicacion en lugar de PostedDate del listado", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      const [oferta] = await fetchOracleHcm(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(oferta?.fechaPublicacion).toEqual(new Date("2026-03-02T00:00:00Z"));
    });

    it("deja sueldo indefinido en todas las ofertas porque Oracle HCM no lo publica en el listado", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      const ofertas = await fetchOracleHcm(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas.every((o) => o.sueldo === undefined)).toBe(true);
    });
  });

  describe("campos ausentes", () => {
    it("usa el titulo del listado cuando el detalle no trae Title", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      const ofertas = await fetchOracleHcm(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas[1]?.titulo).toBe("Analista de datos");
    });

    it("usa PostedDate del listado como fechaPublicacion cuando falta ExternalPostedStartDate", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      const ofertas = await fetchOracleHcm(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas[1]?.fechaPublicacion).toEqual(new Date("2026-03-05T00:00:00Z"));
    });

    it("omite la linea de jornada cuando falta JobSchedule y conserva la de contrato", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      const ofertas = await fetchOracleHcm(SLUG, { fetchImpl, sleep: sleepInmediato });
      const texto = ofertas[1]?.texto ?? "";

      expect(texto).toContain("Tipo de contrato: Temporal");
      expect(texto).not.toContain("Jornada:");
    });

    it("convierte listas y enlaces HTML del detalle en texto plano", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      const ofertas = await fetchOracleHcm(SLUG, { fetchImpl, sleep: sleepInmediato });
      const texto = ofertas[1]?.texto ?? "";

      expect(texto).toContain("SQL");
      expect(texto).toContain("Power BI");
      expect(texto).toContain("Analisis de cuadros de mando.");
      expect(texto).not.toMatch(/<[a-z/]/i);
    });

    it("omite la linea de contrato cuando falta ContractType y convierte la fecha con hora", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      const ofertas = await fetchOracleHcm(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas[2]?.texto).not.toContain("Tipo de contrato");
      expect(ofertas[2]?.texto).toContain("Jornada: Jornada parcial");
      expect(ofertas[2]?.fechaPublicacion).toEqual(new Date("2026-03-09T08:30:00Z"));
    });

    it("anade la modalidad hibrida a la ubicacion cuando el ATS la indica", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      const ofertas = await fetchOracleHcm(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas[1]?.ubicacion).toBe("Valencia, Espana (hibrido)");
    });

    it("anade la modalidad presencial a la ubicacion cuando el ATS la indica", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      const ofertas = await fetchOracleHcm(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas[2]?.ubicacion).toBe("Sevilla, Espana (presencial)");
    });

    it("deja ubicacion vacia cuando no hay PrimaryLocation ni modalidad, sin lanzar", async () => {
      const listado = JSON.parse(leerFixture("listado.json")) as {
        items: { requisitionList: Record<string, unknown>[] }[];
      };
      const requisicion = listado.items[0]?.requisitionList[0];
      if (requisicion === undefined) throw new Error("fixture sin requisicion");
      requisicion.PrimaryLocation = null;
      delete requisicion.WorkplaceTypeCode;
      const detalle = JSON.parse(leerFixture("detalle-101.json")) as {
        items: Record<string, unknown>[];
      };
      const info = detalle.items[0];
      if (info === undefined) throw new Error("fixture sin detalle");
      info.PrimaryLocation = null;
      delete info.WorkplaceTypeCode;
      const fetchImpl = fetchConManejador(
        manejadorFixtures({
          listado: () => json(JSON.stringify(listado)),
          detalles: { [ID_101]: json(JSON.stringify(detalle)) },
        }),
      );

      const ofertas = await fetchOracleHcm(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas[0]?.ubicacion).toBe("");
      expect(ofertas).toHaveLength(3);
    });

    it("deja solo la modalidad como ubicacion cuando no hay PrimaryLocation pero si WorkplaceTypeCode", async () => {
      const listado = JSON.parse(leerFixture("listado.json")) as {
        items: { requisitionList: Record<string, unknown>[] }[];
      };
      const requisicion = listado.items[0]?.requisitionList[0];
      if (requisicion === undefined) throw new Error("fixture sin requisicion");
      requisicion.PrimaryLocation = null;
      const detalle = JSON.parse(leerFixture("detalle-101.json")) as {
        items: Record<string, unknown>[];
      };
      const info = detalle.items[0];
      if (info === undefined) throw new Error("fixture sin detalle");
      info.PrimaryLocation = null;
      const fetchImpl = fetchConManejador(
        manejadorFixtures({
          listado: () => json(JSON.stringify(listado)),
          detalles: { [ID_101]: json(JSON.stringify(detalle)) },
        }),
      );

      const ofertas = await fetchOracleHcm(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas[0]?.ubicacion).toBe("Remoto");
    });

    it("usa la ubicacion del listado cuando el detalle no trae PrimaryLocation", async () => {
      const detalle = JSON.parse(leerFixture("detalle-101.json")) as {
        items: Record<string, unknown>[];
      };
      const info = detalle.items[0];
      if (info === undefined) throw new Error("fixture sin detalle");
      delete info.PrimaryLocation;
      const fetchImpl = fetchConManejador(
        manejadorFixtures({ detalles: { [ID_101]: json(JSON.stringify(detalle)) } }),
      );

      const [oferta] = await fetchOracleHcm(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(oferta?.ubicacion).toBe("Madrid, Espana (remoto)");
    });

    it("listado con items vacio en la primera pagina lanza RespuestaInvalidaError y no devuelve 0 ofertas", async () => {
      const fetchImpl = fetchConManejador(
        manejadorFixtures({ listado: () => json(leerFixture("listado-vacio.json")) }),
      );

      await expect(
        fetchOracleHcm(SLUG, { fetchImpl, sleep: sleepInmediato }),
      ).rejects.toBeInstanceOf(RespuestaInvalidaError);
      expect(peticionesDetalle(fetchImpl)).toHaveLength(0);
    });
  });

  describe("duplicados", () => {
    it("no devuelve dos veces la misma oferta cuando el listado repite un Id", async () => {
      const listado = JSON.parse(leerFixture("listado.json")) as {
        items: { requisitionList: unknown[] }[];
      };
      const [pagina] = listado.items;
      if (pagina === undefined) {
        throw new Error("fixture sin pagina de listado");
      }
      const [primera, segunda, tercera] = pagina.requisitionList;
      pagina.requisitionList = [primera, primera, segunda, tercera];
      const fetchImpl = fetchConManejador(
        manejadorFixtures({ listado: () => json(JSON.stringify(listado)) }),
      );

      const ofertas = await fetchOracleHcm(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas.map((o) => o.idExterno)).toEqual([ID_101, ID_102, ID_103]);
      expect(peticionesDetalle(fetchImpl)).toHaveLength(3);
    });
  });

  describe("paginacion", () => {
    it("pide la segunda pagina con offset 2 cuando la primera trae 2 de 3 requisiciones", async () => {
      const fetchImpl = fetchConManejador(
        manejadorFixtures({
          listado: (offset) =>
            json(leerFixture(offset === 0 ? "listado-pagina-1.json" : "listado-pagina-2.json")),
        }),
      );

      const ofertas = await fetchOracleHcm(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas.map((o) => o.idExterno)).toEqual([ID_101, ID_102, ID_103]);
      const offsets = peticionesListado(fetchImpl).map(([url]) => offsetDelListado(String(url)));
      expect(offsets).toEqual([0, 2]);
    });

    it("pide paginas de 200 y la segunda con offset 200 cuando total es 250, y devuelve las 250 ofertas", async () => {
      const fetchImpl = fetchConManejador(manejadorGenerado({ total: 250 }));

      const ofertas = await fetchOracleHcm(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas).toHaveLength(250);
      const finders = peticionesListado(fetchImpl).map(([url]) => finder(String(url)));
      expect(finders).toEqual([
        `findReqs;siteNumber=${SITIO},limit=200,offset=0,sortBy=POSTING_DATES_DESC`,
        `findReqs;siteNumber=${SITIO},limit=200,offset=200,sortBy=POSTING_DATES_DESC`,
      ]);
    });

    it("no pide una pagina extra cuando la primera ya cubre total", async () => {
      const fetchImpl = fetchConManejador(manejadorGenerado({ total: 20 }));

      const ofertas = await fetchOracleHcm(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas).toHaveLength(20);
      expect(peticionesListado(fetchImpl)).toHaveLength(1);
    });

    it("una pagina vacia tras la primera corta el bucle sin lanzar error", async () => {
      // El listado declara 5 pero solo devuelve 2: la pagina siguiente llega vacia.
      const fetchImpl = fetchConManejador(manejadorGenerado({ total: 5, existentes: 2 }));

      const ofertas = await fetchOracleHcm(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas).toHaveLength(2);
      const offsets = peticionesListado(fetchImpl).map(([url]) => offsetDelListado(String(url)));
      expect(offsets).toEqual([0, 2]);
    });

    it("se detiene en maxOfertas aunque total sea mayor", async () => {
      const fetchImpl = fetchConManejador(manejadorGenerado({ total: 25 }));

      const ofertas = await fetchOracleHcm(SLUG, {
        fetchImpl,
        sleep: sleepInmediato,
        maxOfertas: 10,
      });

      expect(ofertas).toHaveLength(10);
      expect(peticionesDetalle(fetchImpl)).toHaveLength(10);
    });
  });

  describe("peticion HTTP", () => {
    it("pide un solo listado con GET y los parametros del finder findReqs", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      await fetchOracleHcm(SLUG, { fetchImpl, sleep: sleepInmediato });

      const listados = peticionesListado(fetchImpl);
      expect(listados).toHaveLength(1);
      const [url, init] = listados[0] ?? [];
      expect(init?.method ?? "GET").toBe("GET");
      const parametros = new URL(String(url)).searchParams;
      expect(parametros.get("onlyData")).toBe("true");
      expect(parametros.get("expand")).toBe("requisitionList.secondaryLocations");
      expect(finder(String(url))).toBe(
        `findReqs;siteNumber=${SITIO},limit=200,offset=0,sortBy=POSTING_DATES_DESC`,
      );
    });

    it("pide un detalle por oferta con GET y el finder ById con el Id entre comillas", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      await fetchOracleHcm(SLUG, { fetchImpl, sleep: sleepInmediato });

      const detalles = peticionesDetalle(fetchImpl);
      expect(detalles).toHaveLength(3);
      const pedidos = detalles.map(([url, init]) => ({
        id: idDelDetalle(String(url)),
        metodo: init?.method ?? "GET",
        finder: finder(String(url)),
        parametros: new URL(String(url)).searchParams,
      }));
      expect(pedidos.map((p) => p.id)).toEqual([ID_101, ID_102, ID_103]);
      for (const pedido of pedidos) {
        expect(pedido.metodo).toBe("GET");
        expect(pedido.finder).toBe(`ById;Id="${pedido.id}",siteNumber=${SITIO}`);
        expect(pedido.parametros.get("expand")).toBe("all");
        expect(pedido.parametros.get("onlyData")).toBe("true");
      }
    });

    it("envia una cabecera User-Agent identificable en listado y detalles", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      await fetchOracleHcm(SLUG, { fetchImpl, sleep: sleepInmediato });

      for (const [, init] of fetchImpl.mock.calls) {
        const userAgent = new Headers(init?.headers).get("User-Agent");
        expect(userAgent).toBeTruthy();
        expect(userAgent).toContain("job-radar");
      }
    });

    it("usa el userAgent indicado en las opciones en listado y detalles", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      await fetchOracleHcm(SLUG, {
        fetchImpl,
        sleep: sleepInmediato,
        userAgent: "agente-de-prueba/1.0",
      });

      for (const [, init] of fetchImpl.mock.calls) {
        expect(new Headers(init?.headers).get("User-Agent")).toBe("agente-de-prueba/1.0");
      }
    });

    it("espera 500 ms por defecto entre peticiones consecutivas (1 listado y 3 detalles, 3 pausas)", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());
      const sleep = sleepEspia();

      await fetchOracleHcm(SLUG, { fetchImpl, sleep });

      const pausas = sleep.mock.calls.filter(([ms]) => ms === 500);
      expect(pausas).toHaveLength(3);
    });

    it("usa pausaMs para el ritmo entre peticiones", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());
      const sleep = sleepEspia();

      await fetchOracleHcm(SLUG, { fetchImpl, sleep, pausaMs: 1500 });

      expect(sleep).toHaveBeenCalledWith(1500);
      expect(sleep.mock.calls.some(([ms]) => ms === 500)).toBe(false);
      expect(sleep.mock.calls.filter(([ms]) => ms === 1500)).toHaveLength(3);
    });

    it("con maxOfertas 2 y 5 ofertas en el listado solo pide 2 detalles", async () => {
      const fetchImpl = fetchConManejador(manejadorGenerado({ total: 5 }));

      const ofertas = await fetchOracleHcm(SLUG, {
        fetchImpl,
        sleep: sleepInmediato,
        maxOfertas: 2,
      });

      expect(ofertas).toHaveLength(2);
      expect(peticionesDetalle(fetchImpl)).toHaveLength(2);
    });

    it("el tiempo de espera agotado en el listado se propaga como RedError", async () => {
      const fetchImpl = fetchQueNuncaResponde();

      await expect(
        fetchOracleHcm(SLUG, { fetchImpl, sleep: sleepInmediato, timeoutMs: 20, maxReintentos: 0 }),
      ).rejects.toBeInstanceOf(RedError);
    });
  });

  describe("errores", () => {
    it("404 del listado se convierte en BoardNoEncontradoError con el slug y ATS Oracle HCM", async () => {
      const fetchImpl = fetchConManejador(
        manejadorFixtures({ listado: () => json(leerFixture("no-encontrado.json"), 404) }),
      );

      const error = await fetchOracleHcm(SLUG, { fetchImpl, sleep: sleepInmediato }).catch(
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(BoardNoEncontradoError);
      expect((error as BoardNoEncontradoError).slug).toBe(SLUG);
      expect((error as Error).message).toContain("Oracle HCM");
    });

    it("el listado sin items lanza RespuestaInvalidaError", async () => {
      const fetchImpl = fetchConManejador(
        manejadorFixtures({ listado: () => json(leerFixture("listado-sin-items.json")) }),
      );

      await expect(
        fetchOracleHcm(SLUG, { fetchImpl, sleep: sleepInmediato }),
      ).rejects.toBeInstanceOf(RespuestaInvalidaError);
    });

    it("el listado con requisitionList que no es array lanza RespuestaInvalidaError", async () => {
      const fetchImpl = fetchConManejador(
        manejadorFixtures({ listado: () => json(leerFixture("listado-sin-array.json")) }),
      );

      await expect(
        fetchOracleHcm(SLUG, { fetchImpl, sleep: sleepInmediato }),
      ).rejects.toBeInstanceOf(RespuestaInvalidaError);
    });

    it("un 500 persistente del listado se propaga como RedError tras los reintentos", async () => {
      const fetchImpl = fetchConManejador(
        manejadorFixtures({ listado: () => json("", 500) }),
      );

      await expect(
        fetchOracleHcm(SLUG, { fetchImpl, sleep: sleepInmediato }),
      ).rejects.toBeInstanceOf(RedError);
      expect(peticionesListado(fetchImpl)).toHaveLength(4);
    });

    it("un 403 del listado se propaga como HttpError sin reintentar y no como BoardNoEncontradoError", async () => {
      const fetchImpl = fetchConManejador(
        manejadorFixtures({ listado: () => json("{}", 403) }),
      );

      const error = await fetchOracleHcm(SLUG, { fetchImpl, sleep: sleepInmediato }).catch(
        (e: unknown) => e,
      );

      expect(error).toBeInstanceOf(HttpError);
      expect(error).not.toBeInstanceOf(BoardNoEncontradoError);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    it("detalle con 404 se omite y no rompe las demas ofertas", async () => {
      const fetchImpl = fetchConManejador(
        manejadorFixtures({ detalles: { [ID_102]: json("{}", 404) } }),
      );

      const ofertas = await fetchOracleHcm(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas.map((o) => o.idExterno)).toEqual([ID_101, ID_103]);
    });

    it("detalle con 500 persistente se omite y no rompe las demas ofertas", async () => {
      const fetchImpl = fetchConManejador(
        manejadorFixtures({ detalles: { [ID_102]: json("", 500) } }),
      );

      const ofertas = await fetchOracleHcm(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas.map((o) => o.idExterno)).toEqual([ID_101, ID_103]);
    });

    it("detalle con 403 se omite y no rompe las demas ofertas", async () => {
      const fetchImpl = fetchConManejador(
        manejadorFixtures({ detalles: { [ID_102]: json("{}", 403) } }),
      );

      const ofertas = await fetchOracleHcm(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas.map((o) => o.idExterno)).toEqual([ID_101, ID_103]);
    });

    it("detalle con items que no es array lanza RespuestaInvalidaError", async () => {
      const fetchImpl = fetchConManejador(
        manejadorFixtures({ detalles: { [ID_101]: json(leerFixture("detalle-invalido.json")) } }),
      );

      await expect(
        fetchOracleHcm(SLUG, { fetchImpl, sleep: sleepInmediato }),
      ).rejects.toBeInstanceOf(RespuestaInvalidaError);
    });

    it("detalle con items vacio (oferta retirada) se omite sin lanzar", async () => {
      const fetchImpl = fetchConManejador(
        manejadorFixtures({ detalles: { [ID_102]: json(leerFixture("detalle-retirada.json")) } }),
      );

      const ofertas = await fetchOracleHcm(SLUG, { fetchImpl, sleep: sleepInmediato });

      expect(ofertas.map((o) => o.idExterno)).toEqual([ID_101, ID_103]);
    });
  });
});

describe("fetchOracleHcmConOmitidas", () => {
  describe("detalles fallidos", () => {
    it("un 500 aislado en un detalle se omite, cuenta 1 y el resto de ofertas llegan", async () => {
      const fetchImpl = fetchConManejador(
        manejadorFixtures({ detalles: { [ID_102]: json("", 500) } }),
      );

      const { ofertas, omitidas } = await fetchOracleHcmConOmitidas(SLUG, {
        fetchImpl,
        sleep: sleepInmediato,
      });

      expect(ofertas.map((o) => o.idExterno)).toEqual([ID_101, ID_103]);
      expect(omitidas).toBe(1);
    });

    it("un 429 aislado en un detalle se omite y cuenta 1", async () => {
      const fetchImpl = fetchConManejador(
        manejadorFixtures({ detalles: { [ID_102]: json("", 429) } }),
      );

      const { ofertas, omitidas } = await fetchOracleHcmConOmitidas(SLUG, {
        fetchImpl,
        sleep: sleepInmediato,
      });

      expect(ofertas.map((o) => o.idExterno)).toEqual([ID_101, ID_103]);
      expect(omitidas).toBe(1);
    });

    it("un 403 en un detalle se omite y cuenta 1", async () => {
      const fetchImpl = fetchConManejador(
        manejadorFixtures({ detalles: { [ID_102]: json("{}", 403) } }),
      );

      const { ofertas, omitidas } = await fetchOracleHcmConOmitidas(SLUG, {
        fetchImpl,
        sleep: sleepInmediato,
      });

      expect(ofertas.map((o) => o.idExterno)).toEqual([ID_101, ID_103]);
      expect(omitidas).toBe(1);
    });

    it("un 418 en un detalle (HttpError sin reintento) se omite y cuenta 1", async () => {
      const fetchImpl = fetchConManejador(
        manejadorFixtures({ detalles: { [ID_102]: json("{}", 418) } }),
      );

      const { ofertas, omitidas } = await fetchOracleHcmConOmitidas(SLUG, {
        fetchImpl,
        sleep: sleepInmediato,
      });

      expect(ofertas.map((o) => o.idExterno)).toEqual([ID_101, ID_103]);
      expect(omitidas).toBe(1);
    });

    it("un 404 en un detalle se omite sin contarse en omitidas", async () => {
      const fetchImpl = fetchConManejador(
        manejadorFixtures({ detalles: { [ID_102]: json("{}", 404) } }),
      );

      const { ofertas, omitidas } = await fetchOracleHcmConOmitidas(SLUG, {
        fetchImpl,
        sleep: sleepInmediato,
      });

      expect(ofertas.map((o) => o.idExterno)).toEqual([ID_101, ID_103]);
      expect(omitidas).toBe(0);
    });

    it("un error de red en un detalle se omite y cuenta 1", async () => {
      const respuestas = fetchConManejador(manejadorFixtures());
      const fetchImpl = vi.fn<typeof fetch>((url, init) => {
        if (esDetalle(String(url)) && idDelDetalle(String(url)) === ID_102) {
          return Promise.reject(new TypeError("fetch failed"));
        }
        return respuestas(url, init);
      });

      const { ofertas, omitidas } = await fetchOracleHcmConOmitidas(SLUG, {
        fetchImpl,
        sleep: sleepInmediato,
        maxReintentos: 0,
      });

      expect(ofertas.map((o) => o.idExterno)).toEqual([ID_101, ID_103]);
      expect(omitidas).toBe(1);
    });

    it("un tiempo de espera agotado en un detalle se omite y cuenta 1", async () => {
      const respuestas = fetchConManejador(manejadorFixtures());
      const fetchImpl = vi.fn<typeof fetch>((url, init) => {
        if (!esDetalle(String(url)) || idDelDetalle(String(url)) !== ID_102) {
          return respuestas(url, init);
        }
        return fetchQueNuncaResponde()(url, init);
      });

      const { ofertas, omitidas } = await fetchOracleHcmConOmitidas(SLUG, {
        fetchImpl,
        sleep: sleepInmediato,
        timeoutMs: 20,
        maxReintentos: 0,
      });

      expect(ofertas.map((o) => o.idExterno)).toEqual([ID_101, ID_103]);
      expect(omitidas).toBe(1);
    });

    it("un detalle con items que no es array sigue lanzando RespuestaInvalidaError y no se omite", async () => {
      const fetchImpl = fetchConManejador(
        manejadorFixtures({ detalles: { [ID_101]: json(leerFixture("detalle-invalido.json")) } }),
      );

      await expect(
        fetchOracleHcmConOmitidas(SLUG, { fetchImpl, sleep: sleepInmediato }),
      ).rejects.toBeInstanceOf(RespuestaInvalidaError);
    });

    it("un detalle retirado (items vacio) no cuenta como omitido", async () => {
      const fetchImpl = fetchConManejador(
        manejadorFixtures({ detalles: { [ID_102]: json(leerFixture("detalle-retirada.json")) } }),
      );

      const { ofertas, omitidas } = await fetchOracleHcmConOmitidas(SLUG, {
        fetchImpl,
        sleep: sleepInmediato,
      });

      expect(ofertas.map((o) => o.idExterno)).toEqual([ID_101, ID_103]);
      expect(omitidas).toBe(0);
    });

    it("sin fallos devuelve todas las ofertas y omitidas 0", async () => {
      const fetchImpl = fetchConManejador(manejadorFixtures());

      const { ofertas, omitidas } = await fetchOracleHcmConOmitidas(SLUG, {
        fetchImpl,
        sleep: sleepInmediato,
      });

      expect(ofertas).toHaveLength(3);
      expect(omitidas).toBe(0);
    });
  });

  describe("listado", () => {
    it("un listado vacio en la primera pagina lanza RespuestaInvalidaError y no devuelve omitidas 0", async () => {
      const fetchImpl = fetchConManejador(
        manejadorFixtures({ listado: () => json(leerFixture("listado-vacio.json")) }),
      );

      await expect(
        fetchOracleHcmConOmitidas(SLUG, { fetchImpl, sleep: sleepInmediato }),
      ).rejects.toBeInstanceOf(RespuestaInvalidaError);
    });

    it("un 500 persistente del listado sigue lanzando RedError", async () => {
      const fetchImpl = fetchConManejador(
        manejadorFixtures({ listado: () => json("", 500) }),
      );

      await expect(
        fetchOracleHcmConOmitidas(SLUG, { fetchImpl, sleep: sleepInmediato }),
      ).rejects.toBeInstanceOf(RedError);
    });

    it("un 404 del listado sigue lanzando BoardNoEncontradoError", async () => {
      const fetchImpl = fetchConManejador(
        manejadorFixtures({ listado: () => json(leerFixture("no-encontrado.json"), 404) }),
      );

      await expect(
        fetchOracleHcmConOmitidas(SLUG, { fetchImpl, sleep: sleepInmediato }),
      ).rejects.toBeInstanceOf(BoardNoEncontradoError);
    });
  });

  describe("tope de omitidas", () => {
    // Con 20 ofertas el tope es max(5, ceil(0.1 * 20)) = 5.
    it("con 20 ofertas 5 fallos no lanzan y devuelven omitidas 5", async () => {
      const fetchImpl = fetchConManejador(manejadorGeneradoCon(20, fallosEnRango(5, 500)));

      const { ofertas, omitidas } = await fetchOracleHcmConOmitidas(SLUG, {
        fetchImpl,
        sleep: sleepInmediato,
      });

      expect(ofertas).toHaveLength(15);
      expect(omitidas).toBe(5);
    });

    it("con 20 ofertas 6 fallos superan el tope y se relanza el error (RedError)", async () => {
      const fetchImpl = fetchConManejador(manejadorGeneradoCon(20, fallosEnRango(6, 500)));

      await expect(
        fetchOracleHcmConOmitidas(SLUG, { fetchImpl, sleep: sleepInmediato }),
      ).rejects.toBeInstanceOf(RedError);
    });

    it("con 20 ofertas 6 fallos 429 superan el tope y se relanza el error (RedError)", async () => {
      const fetchImpl = fetchConManejador(manejadorGeneradoCon(20, fallosEnRango(6, 429)));

      await expect(
        fetchOracleHcmConOmitidas(SLUG, { fetchImpl, sleep: sleepInmediato }),
      ).rejects.toBeInstanceOf(RedError);
    });

    it("los 404 no cuentan para el tope: 10 de 20 detalles con 404 no lanzan y omitidas es 0", async () => {
      const fetchImpl = fetchConManejador(manejadorGeneradoCon(20, fallosEnRango(10, 404)));

      const { ofertas, omitidas } = await fetchOracleHcmConOmitidas(SLUG, {
        fetchImpl,
        sleep: sleepInmediato,
      });

      expect(ofertas).toHaveLength(10);
      expect(omitidas).toBe(0);
    });

    // Con 100 ofertas el tope es max(5, ceil(0.1 * 100)) = 10.
    it("con 100 ofertas 10 fallos no lanzan y devuelven omitidas 10", async () => {
      const fetchImpl = fetchConManejador(manejadorGeneradoCon(100, fallosEnRango(10, 500)));

      const { ofertas, omitidas } = await fetchOracleHcmConOmitidas(SLUG, {
        fetchImpl,
        sleep: sleepInmediato,
      });

      expect(ofertas).toHaveLength(90);
      expect(omitidas).toBe(10);
    });

    it("con 100 ofertas 11 fallos superan el tope y se relanza el error (RedError)", async () => {
      const fetchImpl = fetchConManejador(manejadorGeneradoCon(100, fallosEnRango(11, 500)));

      await expect(
        fetchOracleHcmConOmitidas(SLUG, { fetchImpl, sleep: sleepInmediato }),
      ).rejects.toBeInstanceOf(RedError);
    });
  });
});

describe("fetchOracleHcm (solo ofertas)", () => {
  it("devuelve solo el array de ofertas, sin el contador de omitidas", async () => {
    const fetchImpl = fetchConManejador(manejadorFixtures());

    const ofertas = await fetchOracleHcm(SLUG, { fetchImpl, sleep: sleepInmediato });

    expect(Array.isArray(ofertas)).toBe(true);
    expect(ofertas).toHaveLength(3);
  });
});
