import { readFileSync } from "node:fs";
import { describe, it, expect, vi } from "vitest";
import { fetchFactorialConOmitidas, fetchFactorial } from "../src/connectors/factorial.js";
import { BoardNoEncontradoError, RespuestaInvalidaError } from "../src/connectors/greenhouse.js";
import { HttpError, RedError } from "../src/http.js";

const SLUG = "acme";
const BASE = "https://acme.factorial.es";
const RUTA_A = "/job_posting/tecnico-a-de-sistemas-y-soporte-it-100001";
const RUTA_B = "/job_posting/tecnico-a-de-automatizacion-de-procesos-e-ia-100002";
const RUTA_C = "/job_posting/mozo-a-almacen-100003";

type Resultado = { status: number; cuerpo: string } | Error;
type Mapa = Record<string, Resultado>;

function fixture(nombre: string): string {
  return readFileSync(new URL(`./fixtures/factorial/${nombre}`, import.meta.url), "utf8");
}

function ok(cuerpo: string): Resultado {
  return { status: 200, cuerpo };
}

function mapaBase(extra: Mapa = {}): Mapa {
  return {
    "/": ok(fixture("listado.html")),
    [RUTA_A]: ok(fixture("detalle.html")),
    [RUTA_B]: ok(fixture("detalle-minimo.html")),
    [RUTA_C]: ok(fixture("detalle-minimo.html")),
    ...extra,
  };
}

/** Fetch falso por ruta; robots.txt 404 salvo que se indique; rutas no previstas devuelven 418 (sin reintento). */
function fetchConRutas(mapa: Mapa) {
  return vi.fn<typeof fetch>(async (url) => {
    const ruta = new URL(String(url)).pathname;
    const resultado = mapa[ruta] ?? (ruta === "/robots.txt" ? { status: 404, cuerpo: "no" } : { status: 418, cuerpo: "" });
    if (resultado instanceof Error) {
      throw resultado;
    }
    return new Response(resultado.cuerpo, {
      status: resultado.status,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  });
}

function ejecutar(mapa: Mapa = mapaBase(), opciones: Parameters<typeof fetchFactorialConOmitidas>[1] = {}) {
  const fetchImpl = fetchConRutas(mapa);
  const sleep = vi.fn<(ms: number) => Promise<void>>(async () => {});
  const promesa = fetchFactorialConOmitidas(SLUG, { fetchImpl, sleep, maxReintentos: 0, ...opciones });
  return { fetchImpl, sleep, promesa };
}

async function capturarError(promesa: Promise<unknown>): Promise<unknown> {
  return promesa.then(
    () => undefined,
    (error: unknown) => error,
  );
}

function rutasPedidas(fetchImpl: ReturnType<typeof fetchConRutas>): string[] {
  return fetchImpl.mock.calls.map(([url]) => new URL(String(url)).pathname);
}

describe("fetchFactorialConOmitidas", () => {
  it("devuelve las ofertas del listado con los datos del detalle", async () => {
    const { promesa, fetchImpl } = ejecutar();
    const { ofertas, omitidas } = await promesa;
    expect(omitidas).toBe(0);
    expect(ofertas.map((o) => o.idExterno)).toEqual(["100001", "100002", "100003"]);
    expect(rutasPedidas(fetchImpl)).toEqual(["/robots.txt", "/", RUTA_A, RUTA_B, RUTA_C]);

    const [a] = ofertas;
    expect(a).toMatchObject({
      ats: "factorial",
      slug: SLUG,
      idExterno: "100001",
      titulo: "Técnico/a de sistemas y soporte IT",
      url: `${BASE}${RUTA_A}`,
      sueldo: "30.000 € - 35.000 € Anual",
    });
    expect(a?.ubicacion).toBe("Motril, Granada, España (hibrido)");
    expect(a?.texto).toContain("Equipo: ARE-Operaciones");
    expect(a?.texto).toContain("Contrato: Indefinido");
    expect(a?.texto).toContain("Jornada completa");
    expect(a?.texto).toContain("Buscamos un perfil generalista para gestionar sistemas Linux & Windows");
    expect(a?.texto).toContain("Automatización con Python");
    expect(a?.texto).not.toContain("<");
  });

  it("tolera campos ausentes en el detalle", async () => {
    const { ofertas } = await ejecutar().promesa;
    const minima = ofertas.find((o) => o.idExterno === "100003");
    expect(minima?.titulo).toBe("Mozo/a de almacén");
    expect(minima?.ubicacion).toBe("");
    expect(minima?.sueldo).toBeUndefined();
    // Sin ficha, el contrato sale del atributo del listado.
    expect(minima?.texto).toBe("Contrato: Temporal. Carga y descarga.");
  });

  it("usa data-is-remote del listado cuando el detalle no trae modalidad", async () => {
    const { ofertas } = await ejecutar().promesa;
    expect(ofertas.find((o) => o.idExterno === "100002")?.ubicacion).toBe("Remoto");
  });

  it("descarta URL de otro host y repetidas", async () => {
    const { fetchImpl } = await (async () => {
      const r = ejecutar();
      await r.promesa;
      return r;
    })();
    expect(rutasPedidas(fetchImpl)).not.toContain("/job_posting/oferta-ajena-100004");
    expect(rutasPedidas(fetchImpl).filter((r) => r === RUTA_A)).toHaveLength(1);
  });

  it("un listado sin ofertas pero con la plantilla devuelve lista vacia", async () => {
    const { ofertas } = await ejecutar(mapaBase({ "/": ok(fixture("listado-vacio.html")) })).promesa;
    expect(ofertas).toEqual([]);
  });

  it("una plantilla que cambia es fallo de la empresa y no 0 ofertas", async () => {
    const error = await capturarError(ejecutar(mapaBase({ "/": ok(fixture("listado-plantilla-nueva.html")) })).promesa);
    expect(error).toBeInstanceOf(RespuestaInvalidaError);
  });

  it("una portada 404 es BoardNoEncontradoError", async () => {
    const error = await capturarError(ejecutar(mapaBase({ "/": { status: 404, cuerpo: "" } })).promesa);
    expect(error).toBeInstanceOf(BoardNoEncontradoError);
  });

  it("un detalle 404 se salta sin contarse", async () => {
    const { ofertas, omitidas } = await ejecutar(mapaBase({ [RUTA_B]: { status: 404, cuerpo: "" } })).promesa;
    expect(ofertas.map((o) => o.idExterno)).toEqual(["100001", "100003"]);
    expect(omitidas).toBe(0);
  });

  it("un detalle con fallo HTTP o de red se omite y se cuenta", async () => {
    const { ofertas, omitidas } = await ejecutar(
      mapaBase({ [RUTA_B]: { status: 500, cuerpo: "" }, [RUTA_C]: new TypeError("fetch failed") }),
    ).promesa;
    expect(ofertas.map((o) => o.idExterno)).toEqual(["100001"]);
    expect(omitidas).toBe(2);
  });

  it("un detalle sin titulo se omite y se cuenta", async () => {
    const { ofertas, omitidas } = await ejecutar(
      mapaBase({ [RUTA_B]: ok(fixture("detalle-sin-titulo.html")) }),
    ).promesa;
    expect(ofertas.map((o) => o.idExterno)).toEqual(["100001", "100003"]);
    expect(omitidas).toBe(1);
  });

  it("relanza el error si los omitidos superan el tope", async () => {
    const filas = Array.from({ length: 8 }, (_, i) => {
      const id = 200000 + i;
      return `<li class='job-offer-item' data-job-postings-url='${BASE}/job_posting/oferta-${id}'></li>`;
    }).join("\n");
    const error = await capturarError(ejecutar(mapaBase({ "/": ok(`<ul>${filas}</ul>`) })).promesa);
    expect(error).toBeInstanceOf(HttpError);
  });

  it("respeta robots.txt: portada vetada es fallo y una oferta vetada no se pide", async () => {
    const vetaPortada = await capturarError(
      ejecutar(mapaBase({ "/robots.txt": ok("User-agent: *\nDisallow: /\n") })).promesa,
    );
    expect(vetaPortada).toBeInstanceOf(RespuestaInvalidaError);

    const r = ejecutar(mapaBase({ "/robots.txt": ok("User-agent: *\nDisallow: /job_posting/mozo\n") }));
    const { ofertas } = await r.promesa;
    expect(ofertas.map((o) => o.idExterno)).toEqual(["100001", "100002"]);
    expect(rutasPedidas(r.fetchImpl)).not.toContain(RUTA_C);
  });

  it("relanza un error de robots.txt distinto de 404 o 410", async () => {
    const error = await capturarError(ejecutar(mapaBase({ "/robots.txt": { status: 403, cuerpo: "" } })).promesa);
    expect(error).toBeInstanceOf(HttpError);
    expect((error as HttpError).status).toBe(403);
  });

  it("expone el HttpError de origen cuando se agotan los reintentos", async () => {
    const error = await capturarError(
      ejecutar(mapaBase({ "/": { status: 503, cuerpo: "" } }), { maxReintentos: 1 }).promesa,
    );
    expect(error).not.toBeInstanceOf(RedError);
    expect((error as HttpError).status).toBe(503);
  });

  it("espera pausaMs entre peticiones y respeta maxOfertas", async () => {
    const r = ejecutar(mapaBase(), { pausaMs: 250, maxOfertas: 1 });
    const { ofertas } = await r.promesa;
    expect(ofertas).toHaveLength(1);
    // robots, portada y un detalle: dos esperas.
    expect(r.sleep.mock.calls.filter(([ms]) => ms === 250)).toHaveLength(2);
  });

  it("rechaza un slug que no es una etiqueta DNS", async () => {
    for (const slug of ["acme.example.com", "acme/x", "ACME", "-acme", "", "a".repeat(64)]) {
      const fetchImpl = fetchConRutas(mapaBase());
      const error = await capturarError(fetchFactorialConOmitidas(slug, { fetchImpl }));
      expect(error).toBeInstanceOf(RespuestaInvalidaError);
      expect(fetchImpl).not.toHaveBeenCalled();
    }
  });

  it("procesa en tiempo lineal un detalle hostil con miles de '<' sin cierre", async () => {
    const hostil = `<h1>Titulo</h1><div class='styledText'>${"<".repeat(500_000)}</div>`;
    const inicio = Date.now();
    const { ofertas } = await ejecutar(mapaBase({ [RUTA_A]: ok(hostil) })).promesa;
    expect(Date.now() - inicio).toBeLessThan(2000);
    expect(ofertas.find((o) => o.idExterno === "100001")?.titulo).toBe("Titulo");
  });

  it("no convierte entidades en etiquetas y descarta el resto tras un '<' sin '>'", async () => {
    const html = "<h1>T</h1><div class='styledText'><p>a &lt;b&gt; c</p> <x y";
    const { ofertas } = await ejecutar(mapaBase({ [RUTA_A]: ok(html) })).promesa;
    expect(ofertas.find((o) => o.idExterno === "100001")?.texto).toBe("Contrato: Indefinido. a <b> c");
  });

  it("descarta URL de oferta con ruta demasiado larga o con caracteres raros", async () => {
    const larga = `${BASE}/job_posting/${"a".repeat(300)}-300001`;
    const rara = `${BASE}/job_posting/a%20b<script>-300002`;
    const listado = [larga, rara, `${BASE}${RUTA_A}`]
      .map((u) => `<li class='job-offer-item' data-job-postings-url='${u}'></li>`)
      .join("");
    const r = ejecutar(mapaBase({ "/": ok(`<ul>${listado}</ul>`) }));
    const { ofertas } = await r.promesa;
    expect(ofertas.map((o) => o.idExterno)).toEqual(["100001"]);
  });

  it("fetchFactorial devuelve solo las ofertas", async () => {
    const fetchImpl = fetchConRutas(mapaBase());
    const ofertas = await fetchFactorial(SLUG, { fetchImpl, sleep: async () => {}, maxReintentos: 0 });
    expect(ofertas).toHaveLength(3);
  });
});
