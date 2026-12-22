import type { FilaListaOfertas } from "@job-radar/db";
import { format } from "node:util";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ListaOfertas } from "./lista-ofertas";

interface OpcionRadio {
  valor: string;
  etiqueta: string;
  marcado: boolean;
}

// Opciones del selector con nombre `name` en el markup de servidor (un radio por opcion dentro de su label).
function opcionesRadio(html: string, name: string): OpcionRadio[] {
  return (html.match(/<label\b[^>]*>[\s\S]*?<\/label>/g) ?? []).flatMap((bloque) => {
    const entrada = bloque.match(/<input\b[^>]*>/)?.[0] ?? "";
    if (!/\btype="radio"/.test(entrada) || !new RegExp(`\\bname="${name}"`).test(entrada)) {
      return [];
    }
    return [
      {
        valor: entrada.match(/\bvalue="([^"]*)"/)?.[1] ?? "",
        etiqueta: bloque.replace(/<input\b[^>]*>/, "").replace(/<[^>]+>/g, "").trim(),
        marcado: /\schecked(?:=""|[\s/>])/.test(entrada),
      },
    ];
  });
}

// Texto del summary del selector con el id dado (la etiqueta de la opcion inicial).
function resumenSelector(html: string, id: string): string {
  return html.match(new RegExp(`<summary\\b[^>]*id="${id}"[^>]*>([^<]*)<\\/summary>`))?.[1] ?? "";
}

function filaDePrueba(sobrescribe: Partial<FilaListaOfertas> = {}): FilaListaOfertas {
  return {
    id: 10,
    titulo: "Ingeniero DevOps",
    empresa: "Nube Iberia",
    ubicacion: "Madrid (hibrido)",
    sueldo: "45.000 - 52.000 EUR",
    zonaUbicacion: null,
    sueldoMin: null,
    sueldoMax: null,
    sueldoMoneda: null,
    sueldoPeriodo: null,
    puntuacion: 86,
    estado: "nueva",
    modalidad: "desconocida",
    resumen: null,
    ...sobrescribe,
  };
}

// React avisa una sola vez por modulo y proceso: el espia se instala antes del primer render del fichero
// para capturar el aviso aunque lo dispare un test anterior.
const avisosConsola: string[] = [];
let espiaError: ReturnType<typeof vi.spyOn> | undefined;

beforeAll(() => {
  espiaError = vi.spyOn(console, "error").mockImplementation((...argumentos: unknown[]) => {
    avisosConsola.push(format(...argumentos));
  });
});

afterAll(() => {
  espiaError?.mockRestore();
});

describe("ListaOfertas", () => {
  it("pinta la tabla accesible con th[scope=col], puntuacion destacada, estado y enlace al detalle", () => {
    const filas: FilaListaOfertas[] = [
      filaDePrueba({ id: 1, titulo: "Platform Engineer", puntuacion: 88, estado: "interesa" }),
      filaDePrueba({ id: 2, titulo: "SRE Junior", puntuacion: 62, estado: "aplicada" }),
      filaDePrueba({ id: 3, titulo: "Soporte IT", puntuacion: 30, estado: "descartada" }),
      filaDePrueba({
        id: 4,
        titulo: "Cloud Architect",
        ubicacion: null,
        sueldo: null,
        puntuacion: null,
        estado: "nueva",
      }),
    ];

    const html = renderToStaticMarkup(
      <ListaOfertas
        filas={filas}
        total={4}
        pagina={1}
        porPagina={50}
        q=""
      />,
    );

    const cabeceras = html.match(/<th\b[^>]*>/g) ?? [];
    expect(cabeceras.length).toBeGreaterThanOrEqual(6);
    for (const th of cabeceras) {
      expect(th).toContain('scope="col"');
    }

    expect(html).toContain('href="/ofertas/1"');
    expect(html).toContain("Platform Engineer");
    expect(html).toContain("Nube Iberia");
    expect(html).toContain("88");
    expect(html).toContain("Interesa");
    expect(html).toContain("Sin puntuar");
    expect(html).toContain('data-nivel="alta"');
    expect(html).toContain('data-nivel="media"');
    expect(html).toContain('data-nivel="baja"');
    expect(html).toContain('data-nivel="ninguna"');
    expect(html).toContain('data-estado="interesa"');
    expect(html).toContain('data-estado="aplicada"');
    expect(html).toContain('data-estado="descartada"');
    expect(html).toContain('data-label="Empresa"');
    expect(html).toContain('data-label="Ubicacion"');
  });

  it("ofrece 'Todas excepto descartadas y rechazadas' por defecto, cada estado y 'Todas incluidas descartadas y rechazadas'", () => {
    const html = renderToStaticMarkup(
      <ListaOfertas
        filas={[filaDePrueba()]}
        total={1}
        pagina={1}
        porPagina={50}
        q=""
      />,
    );

    expect(html).not.toMatch(/<select\b/);
    expect(resumenSelector(html, "estado")).toBe("Todas excepto descartadas y rechazadas");
    const estados = opcionesRadio(html, "estado");
    expect(estados).toEqual(
      expect.arrayContaining([
        { valor: "", etiqueta: "Todas excepto descartadas y rechazadas", marcado: true },
        { valor: "nueva", etiqueta: "Nueva", marcado: false },
        { valor: "interesa", etiqueta: "Interesa", marcado: false },
        { valor: "aplicada", etiqueta: "Aplicada", marcado: false },
        { valor: "entrevista", etiqueta: "Entrevista", marcado: false },
        { valor: "descartada", etiqueta: "Descartada", marcado: false },
        { valor: "rechazada_por_agente", etiqueta: "Rechazada por el agente", marcado: false },
        { valor: "todas", etiqueta: "Todas incluidas descartadas y rechazadas", marcado: false },
      ]),
    );
  });

  it("pinta el formulario GET de busqueda (q) y filtro de estado preservando valores", () => {
    const html = renderToStaticMarkup(
      <ListaOfertas
        filas={[filaDePrueba()]}
        total={1}
        pagina={1}
        porPagina={50}
        estado="interesa"
        q="devops"
      />,
    );

    const form = html.match(/<form\b[^>]*>/)?.[0] ?? "";
    expect(form).toContain('method="GET"');
    expect(form).toContain('action="/ofertas"');

    const inputBusqueda = html.match(/<input\b[^>]*name="q"[^>]*>/)?.[0] ?? "";
    expect(inputBusqueda).toContain('value="devops"');

    expect(html).not.toMatch(/<select\b/);
    expect(opcionesRadio(html, "estado").find((o) => o.marcado)).toEqual({
      valor: "interesa",
      etiqueta: "Interesa",
      marcado: true,
    });
    expect(resumenSelector(html, "estado")).toBe("Interesa");
    expect(html).toContain('href="/ofertas"');

    const htmlTodas = renderToStaticMarkup(
      <ListaOfertas
        filas={[filaDePrueba()]}
        total={1}
        pagina={1}
        porPagina={50}
        estado="todas"
        q=""
      />,
    );
    expect(opcionesRadio(htmlTodas, "estado").find((o) => o.marcado)).toEqual({
      valor: "todas",
      etiqueta: "Todas incluidas descartadas y rechazadas",
      marcado: true,
    });
    expect(htmlTodas).toContain("Limpiar");
  });

  it("pinta paginacion con Anterior, Siguiente, total y conserva estado (incluido 'todas') y q", () => {
    const html = renderToStaticMarkup(
      <ListaOfertas
        filas={[filaDePrueba({ id: 51 })]}
        total={125}
        pagina={2}
        porPagina={50}
        estado="interesa"
        q="cloud"
      />,
    );

    expect(html).toContain('aria-label="Paginacion de ofertas"');
    expect(html).toContain("125 ofertas");
    expect(html).toContain("Pagina 2 de 3");
    expect(html).toContain('href="/ofertas?estado=interesa&amp;q=cloud"');
    expect(html).toContain('href="/ofertas?estado=interesa&amp;q=cloud&amp;pagina=3"');
    expect(html).toContain("Anterior");
    expect(html).toContain("Siguiente");

    const htmlTodas = renderToStaticMarkup(
      <ListaOfertas
        filas={[filaDePrueba({ id: 51 })]}
        total={125}
        pagina={2}
        porPagina={50}
        estado="todas"
        q="devops"
      />,
    );
    expect(htmlTodas).toContain('href="/ofertas?estado=todas&amp;q=devops"');
    expect(htmlTodas).toContain('href="/ofertas?estado=todas&amp;q=devops&amp;pagina=3"');
  });

  it("deshabilita Anterior en la primera pagina y Siguiente en la ultima sin ensuciar la URL por defecto", () => {
    const htmlPrimera = renderToStaticMarkup(
      <ListaOfertas filas={[filaDePrueba()]} total={80} pagina={1} porPagina={50} q="" />,
    );
    expect(htmlPrimera).toContain('aria-disabled="true"');
    expect(htmlPrimera).toContain('href="/ofertas?pagina=2"');
    expect(htmlPrimera).not.toContain("?estado=");
    expect(htmlPrimera).not.toContain("&amp;estado=");

    const htmlUltima = renderToStaticMarkup(
      <ListaOfertas filas={[filaDePrueba()]} total={80} pagina={2} porPagina={50} q="" />,
    );
    expect(htmlUltima).toContain('href="/ofertas"');
    expect(htmlUltima).toContain('aria-disabled="true"');
  });

  it("muestra estado vacio inicial explicando que todavia no ha corrido ninguna pasada", () => {
    const html = renderToStaticMarkup(
      <ListaOfertas filas={[]} total={0} pagina={1} porPagina={50} q="" />,
    );

    expect(html).toContain("Todavia no hay ofertas");
    expect(html).toMatch(/ninguna pasada/i);
    expect(html).not.toContain("<table");
  });

  it("distingue el estado vacio cuando solo hay ofertas descartadas o rechazadas y ofrece verlas", () => {
    const htmlPlural = renderToStaticMarkup(
      <ListaOfertas
        filas={[]}
        total={0}
        pagina={1}
        porPagina={50}
        q=""
        ofertasOcultas={3}
      />,
    );

    expect(htmlPlural).toContain("Solo hay ofertas descartadas o rechazadas");
    expect(htmlPlural).toContain("3 ofertas descartadas o rechazadas");
    expect(htmlPlural).toContain('href="/ofertas?estado=todas"');
    expect(htmlPlural).toContain("Ver descartadas y rechazadas");
    expect(htmlPlural).not.toContain("Todavia no hay ofertas");
    expect(htmlPlural).not.toContain("<table");

    const htmlSingular = renderToStaticMarkup(
      <ListaOfertas
        filas={[]}
        total={0}
        pagina={1}
        porPagina={50}
        q=""
        ofertasOcultas={1}
      />,
    );

    expect(htmlSingular).toContain("Solo hay ofertas descartadas o rechazadas");
    expect(htmlSingular).toContain("1 oferta descartada o rechazada");
    expect(htmlSingular).toContain('href="/ofertas?estado=todas"');
  });

  it("avisa y ofrece ver descartadas y rechazadas si la busqueda sin estado solo coincide con ocultas", () => {
    const html = renderToStaticMarkup(
      <ListaOfertas
        filas={[]}
        total={0}
        pagina={1}
        porPagina={50}
        q="devops"
        ofertasOcultas={2}
      />,
    );

    expect(html).toContain("No hay ofertas que coincidan");
    expect(html).toContain("2 ofertas descartadas o rechazadas");
    expect(html).toContain('href="/ofertas?estado=todas&amp;q=devops"');
    expect(html).toContain("Ver descartadas y rechazadas");
    expect(html).toContain('href="/ofertas"');
    expect(html).toContain("Quitar filtros");
  });

  it("al filtrar solo por modalidad sin busqueda no pinta comillas vacias en el estado vacio", () => {
    const html = renderToStaticMarkup(
      <ListaOfertas
        filas={[]}
        total={0}
        pagina={1}
        porPagina={50}
        q=""
        modalidad="remoto"
        ofertasOcultas={2}
      />,
    );

    expect(html).toContain("No hay ofertas que coincidan");
    expect(html).toContain("(modalidad: Remoto)");
    expect(html).not.toContain('con la busqueda ""');
    expect(html).not.toContain("&ldquo;&rdquo;");
    expect(html).toContain('href="/ofertas?estado=todas&amp;modalidad=remoto"');
    expect(html).toContain("Ver descartadas y rechazadas");
  });

  it("escapa la busqueda como texto de React en el estado vacio", () => {
    const html = renderToStaticMarkup(
      <ListaOfertas
        filas={[]}
        total={0}
        pagina={1}
        porPagina={50}
        q="<script>alert(1)</script>"
      />,
    );

    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>");
  });

  it("tiene exactamente un enlace al detalle por fila, con el titulo como nombre accesible y dentro de su tr", () => {
    const filas: FilaListaOfertas[] = [
      filaDePrueba({ id: 11, titulo: "Platform Engineer" }),
      filaDePrueba({ id: 12, titulo: "SRE Junior", ubicacion: null, sueldo: null, puntuacion: null }),
      filaDePrueba({ id: 13, titulo: "Cloud Architect", estado: "descartada" }),
    ];

    const html = renderToStaticMarkup(
      <ListaOfertas filas={filas} total={3} pagina={1} porPagina={50} q="" />,
    );

    const cuerpo = html.match(/<tbody>([\s\S]*?)<\/tbody>/)?.[1] ?? "";
    const filasHtml = cuerpo.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/g) ?? [];
    expect(filasHtml).toHaveLength(filas.length);

    const enlacesTotales = html.match(/href="\/ofertas\/\d+"/g) ?? [];
    expect(enlacesTotales).toHaveLength(filas.length);

    filas.forEach((fila, indice) => {
      const trHtml = filasHtml[indice] ?? "";
      const enlaces = [
        ...trHtml.matchAll(/<a\b[^>]*href="\/ofertas\/(\d+)"[^>]*>([\s\S]*?)<\/a>/g),
      ];
      expect(enlaces).toHaveLength(1);
      expect(enlaces[0]?.[1]).toBe(String(fila.id));
      expect(enlaces[0]?.[2]).toBe(fila.titulo);
    });
  });

  it("muestra la etiqueta de modalidad como texto junto a la ubicacion y nada si es desconocida", () => {
    const filas: FilaListaOfertas[] = [
      filaDePrueba({ id: 1, ubicacion: "Granada", modalidad: "remoto" }),
      filaDePrueba({ id: 2, ubicacion: "Sevilla", modalidad: "hibrido" }),
      filaDePrueba({ id: 3, ubicacion: "Madrid", modalidad: "presencial" }),
      filaDePrueba({ id: 4, ubicacion: "Bilbao", modalidad: "desconocida" }),
    ];
    const html = renderToStaticMarkup(
      <ListaOfertas filas={filas} total={4} pagina={1} porPagina={50} q="" />,
    );
    const cuerpo = html.match(/<tbody>([\s\S]*?)<\/tbody>/)?.[1] ?? "";
    const filasHtml = cuerpo.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/g) ?? [];
    expect(filasHtml[0]).toContain("Remoto");
    expect(filasHtml[1]).toContain("Hibrido");
    expect(filasHtml[2]).toContain("Presencial");
    expect(filasHtml[3]).not.toMatch(/Remoto|Hibrido|Presencial/);
    expect(filasHtml[3]).not.toContain("desconocida");
  });

  it("muestra el resumen acortado bajo el titulo, fuera del enlace", () => {
    const filas: FilaListaOfertas[] = [
      filaDePrueba({
        id: 21,
        titulo: "Ingeniero DevOps",
        resumen: "Puesto DevOps en remoto para una fintech.",
      }),
    ];

    const html = renderToStaticMarkup(
      <ListaOfertas filas={filas} total={1} pagina={1} porPagina={50} q="" />,
    );

    const cuerpo = html.match(/<tbody>([\s\S]*?)<\/tbody>/)?.[1] ?? "";
    const trHtml = cuerpo.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/g)?.[0] ?? "";
    expect(trHtml).toContain("Puesto DevOps en remoto para una fintech.");
    const enlace = trHtml.match(/<a\b[^>]*href="\/ofertas\/21"[^>]*>([\s\S]*?)<\/a>/);
    expect(enlace?.[1]).toBe("Ingeniero DevOps");
  });

  it("acorta un resumen largo con '...' y no pinta el texto completo", () => {
    const resumenLargo = "palabra ".repeat(60).trim();
    const filas: FilaListaOfertas[] = [filaDePrueba({ id: 22, resumen: resumenLargo })];

    const html = renderToStaticMarkup(
      <ListaOfertas filas={filas} total={1} pagina={1} porPagina={50} q="" />,
    );

    expect(html).not.toContain(resumenLargo);
    expect(html).toMatch(/palabra\.\.\./);
  });

  it("sin resumen la celda del puesto contiene solo el titulo", () => {
    const filas: FilaListaOfertas[] = [filaDePrueba({ id: 23, titulo: "SRE Junior", resumen: null })];

    const html = renderToStaticMarkup(
      <ListaOfertas filas={filas} total={1} pagina={1} porPagina={50} q="" />,
    );

    const celda = html.match(/<td[^>]*data-label="Puesto"[^>]*>([\s\S]*?)<\/td>/)?.[1] ?? "";
    expect(celda.replace(/<[^>]+>/g, "").trim()).toBe("SRE Junior");
  });

  it("ofrece el filtro Modalidad y lo conserva en paginacion y enlaces de descartadas", () => {
    const html = renderToStaticMarkup(
      <ListaOfertas
        filas={[filaDePrueba()]}
        total={125}
        pagina={2}
        porPagina={50}
        estado="interesa"
        q="cloud"
        modalidad="remoto"
      />,
    );
    expect(html).not.toMatch(/<select\b/);
    expect(opcionesRadio(html, "modalidad")).toEqual([
      { valor: "", etiqueta: "Todas", marcado: false },
      { valor: "remoto", etiqueta: "Remoto", marcado: true },
      { valor: "hibrido", etiqueta: "Hibrido", marcado: false },
      { valor: "presencial", etiqueta: "Presencial", marcado: false },
    ]);
    expect(resumenSelector(html, "modalidad")).toBe("Remoto");
    expect(html).toContain('href="/ofertas?estado=interesa&amp;q=cloud&amp;modalidad=remoto"');
    expect(html).toContain(
      'href="/ofertas?estado=interesa&amp;q=cloud&amp;modalidad=remoto&amp;pagina=3"',
    );
    expect(html).toContain("Limpiar");

    const vacio = renderToStaticMarkup(
      <ListaOfertas
        filas={[]}
        total={0}
        pagina={1}
        porPagina={50}
        q="devops"
        modalidad="hibrido"
        ofertasOcultas={2}
      />,
    );
    expect(vacio).toContain("(modalidad: Hibrido)");
    expect(vacio).toContain('con la busqueda &quot;devops&quot;');
    expect(vacio).toContain('href="/ofertas?estado=todas&amp;q=devops&amp;modalidad=hibrido"');

    const soloDescartadas = renderToStaticMarkup(
      <ListaOfertas filas={[]} total={0} pagina={1} porPagina={50} q="" ofertasOcultas={3} />,
    );
    expect(soloDescartadas).toContain('href="/ofertas?estado=todas"');
  });

  it("muestra estado vacio para filtros o busqueda activos ofreciendo quitarlos", () => {
    const htmlPorEstado = renderToStaticMarkup(
      <ListaOfertas filas={[]} total={0} pagina={1} porPagina={50} estado="entrevista" q="" />,
    );
    expect(htmlPorEstado).toContain("No hay ofertas que coincidan");
    expect(htmlPorEstado).toContain('href="/ofertas"');
    expect(htmlPorEstado).toContain("Quitar filtros");

    const htmlTodas = renderToStaticMarkup(
      <ListaOfertas filas={[]} total={0} pagina={1} porPagina={50} estado="todas" q="" />,
    );
    expect(htmlTodas).toContain("Todas incluidas descartadas y rechazadas");
    expect(htmlTodas).toContain('href="/ofertas"');

    const htmlPorBusqueda = renderToStaticMarkup(
      <ListaOfertas filas={[]} total={0} pagina={1} porPagina={50} q="inexistente" />,
    );
    expect(htmlPorBusqueda).toContain("No hay ofertas que coincidan");
    expect(htmlPorBusqueda).toContain("inexistente");
    expect(htmlPorBusqueda).toContain('href="/ofertas"');
    expect(htmlPorBusqueda).toContain("Quitar filtros");
  });
});

function filasDeCuerpo(html: string): string[] {
  const cuerpo = html.match(/<tbody>([\s\S]*?)<\/tbody>/)?.[1] ?? "";
  return cuerpo.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/g) ?? [];
}

function celdaDeFila(fila: string, etiqueta: string): string {
  const contenido = fila.match(new RegExp(`<td[^>]*data-label="${etiqueta}"[^>]*>([\\s\\S]*?)<\\/td>`))?.[1];
  return (contenido ?? "").replace(/<[^>]+>/g, "").trim();
}

describe("ListaOfertas - zona, sueldo minimo y orden", () => {
  it("ofrece el selector de zona con 'Todas' y las nueve zonas, marcando la zona actual", () => {
    const html = renderToStaticMarkup(
      <ListaOfertas
        filas={[filaDePrueba()]}
        total={1}
        pagina={1}
        porPagina={50}
        q=""
        zona="andalucia"
      />,
    );

    expect(html).not.toMatch(/<select\b/);
    expect(resumenSelector(html, "zona")).toBe("Andalucia");
    const zonas = opcionesRadio(html, "zona");
    expect(zonas).toHaveLength(10);
    expect(zonas).toEqual(
      expect.arrayContaining([
        { valor: "", etiqueta: "Todas", marcado: false },
        { valor: "granada", etiqueta: "Granada", marcado: false },
        { valor: "andalucia", etiqueta: "Andalucia", marcado: true },
        { valor: "espana", etiqueta: "Espana", marcado: false },
        { valor: "europa", etiqueta: "Europa", marcado: false },
        { valor: "remoto_espana", etiqueta: "Remoto desde Espana", marcado: false },
        { valor: "remoto_europa", etiqueta: "Remoto desde Europa", marcado: false },
        { valor: "remoto_global", etiqueta: "Remoto global", marcado: false },
        { valor: "fuera_de_europa", etiqueta: "Fuera de Europa", marcado: false },
        { valor: "remoto_fuera_de_europa", etiqueta: "Remoto fuera de Europa", marcado: false },
      ]),
    );
  });

  it("pinta el campo de sueldo minimo numerico con su etiqueta y el valor actual", () => {
    const html = renderToStaticMarkup(
      <ListaOfertas
        filas={[filaDePrueba()]}
        total={1}
        pagina={1}
        porPagina={50}
        q=""
        sueldoMinimo={40000}
      />,
    );

    expect(html).toMatch(/<label\b[^>]*for="sueldo"[^>]*>Sueldo anual minimo \(EUR\)<\/label>/);
    const entrada = html.match(/<input\b[^>]*id="sueldo"[^>]*>/)?.[0] ?? "";
    expect(entrada).toContain('name="sueldo"');
    expect(entrada).toContain('type="number"');
    expect(entrada).toContain('min="1"');
    expect(entrada).toMatch(/\binputmode="numeric"/i);
    expect(entrada).toContain('value="40000"');
  });

  it("renderiza el campo de sueldo sin avisos de React sobre inputmode", () => {
    renderToStaticMarkup(
      <ListaOfertas
        filas={[filaDePrueba()]}
        total={1}
        pagina={1}
        porPagina={50}
        q=""
        sueldoMinimo={40000}
      />,
    );

    expect(avisosConsola.filter((aviso) => /inputmode/i.test(aviso))).toEqual([]);
  });

  it("pinta el selector de orden con sus cuatro opciones y marca el orden actual", () => {
    const html = renderToStaticMarkup(
      <ListaOfertas
        filas={[filaDePrueba()]}
        total={1}
        pagina={1}
        porPagina={50}
        q=""
        orden="sueldo"
      />,
    );

    expect(html).not.toMatch(/<select\b/);
    expect(resumenSelector(html, "orden")).toBe("Sueldo");
    expect(opcionesRadio(html, "orden")).toEqual([
      { valor: "puntuacion", etiqueta: "Puntuacion", marcado: false },
      { valor: "sueldo", etiqueta: "Sueldo", marcado: true },
      { valor: "zona", etiqueta: "Zona", marcado: false },
      { valor: "modalidad", etiqueta: "Modalidad", marcado: false },
    ]);
  });

  it("usa 'puntuacion' como orden por defecto cuando no se pasa", () => {
    const html = renderToStaticMarkup(
      <ListaOfertas filas={[filaDePrueba()]} total={1} pagina={1} porPagina={50} q="" />,
    );

    expect(resumenSelector(html, "orden")).toBe("Puntuacion");
    expect(opcionesRadio(html, "orden").find((o) => o.marcado)).toEqual({
      valor: "puntuacion",
      etiqueta: "Puntuacion",
      marcado: true,
    });
  });

  it("los enlaces de paginacion conservan zona, sueldo minimo y orden", () => {
    const html = renderToStaticMarkup(
      <ListaOfertas
        filas={[filaDePrueba({ id: 51 })]}
        total={125}
        pagina={2}
        porPagina={50}
        estado="interesa"
        q="cloud"
        zona="granada"
        sueldoMinimo={40000}
        orden="sueldo"
      />,
    );

    expect(html).toContain(
      'href="/ofertas?estado=interesa&amp;q=cloud&amp;zona=granada&amp;sueldo=40000&amp;orden=sueldo"',
    );
    expect(html).toContain(
      'href="/ofertas?estado=interesa&amp;q=cloud&amp;zona=granada&amp;sueldo=40000&amp;orden=sueldo&amp;pagina=3"',
    );
  });

  it("no anade orden a los enlaces de paginacion cuando es el orden por defecto", () => {
    const html = renderToStaticMarkup(
      <ListaOfertas filas={[filaDePrueba({ id: 51 })]} total={125} pagina={2} porPagina={50} q="" />,
    );

    expect(html).toContain('href="/ofertas?pagina=3"');
    expect(html).not.toContain("orden=");
  });

  it("muestra 'Limpiar' con zona o sueldo activos, pero no cuando solo hay orden", () => {
    const porZona = renderToStaticMarkup(
      <ListaOfertas filas={[filaDePrueba()]} total={1} pagina={1} porPagina={50} q="" zona="granada" />,
    );
    expect(porZona).toContain("Limpiar");

    const porSueldo = renderToStaticMarkup(
      <ListaOfertas
        filas={[filaDePrueba()]}
        total={1}
        pagina={1}
        porPagina={50}
        q=""
        sueldoMinimo={30000}
      />,
    );
    expect(porSueldo).toContain("Limpiar");

    const soloOrden = renderToStaticMarkup(
      <ListaOfertas
        filas={[filaDePrueba()]}
        total={1}
        pagina={1}
        porPagina={50}
        q=""
        orden="sueldo"
      />,
    );
    expect(soloOrden).not.toContain("Limpiar");
  });

  it("el estado vacio con zona activa lo indica en la descripcion y ofrece quitar filtros", () => {
    const html = renderToStaticMarkup(
      <ListaOfertas filas={[]} total={0} pagina={1} porPagina={50} q="" zona="granada" />,
    );

    expect(html).toContain("No hay ofertas que coincidan");
    expect(html).toContain("(zona: Granada)");
    expect(html).toContain('href="/ofertas"');
    expect(html).toContain("Quitar filtros");
  });

  it("el estado vacio con sueldo minimo activo lo indica en la descripcion", () => {
    const html = renderToStaticMarkup(
      <ListaOfertas filas={[]} total={0} pagina={1} porPagina={50} q="" sueldoMinimo={40000} />,
    );

    expect(html).toContain("No hay ofertas que coincidan");
    // El importe puede ir con o sin separador de millar; se comprueba la forma del texto.
    expect(html).toMatch(/\(sueldo minimo: 40\.?000 EUR\)/);
    expect(html).toContain("Quitar filtros");
  });

  it("el estado vacio con zona y ocultas presentes incluye la zona en la descripcion", () => {
    const html = renderToStaticMarkup(
      <ListaOfertas
        filas={[]}
        total={0}
        pagina={1}
        porPagina={50}
        q="devops"
        zona="espana"
        ofertasOcultas={2}
      />,
    );

    expect(html).toContain("No hay ofertas que coincidan");
    expect(html).toContain("(zona: Espana)");
    expect(html).toContain("2 ofertas descartadas o rechazadas");
  });

  it("muestra la etiqueta de zona bajo la ubicacion con data-zona y nada si la zona es null", () => {
    const filas: FilaListaOfertas[] = [
      filaDePrueba({ id: 1, ubicacion: "Granada", zonaUbicacion: "granada" }),
      filaDePrueba({ id: 2, ubicacion: "Remoto", zonaUbicacion: "remoto_espana" }),
      filaDePrueba({ id: 3, ubicacion: "Bilbao", zonaUbicacion: null }),
    ];

    const html = renderToStaticMarkup(
      <ListaOfertas filas={filas} total={3} pagina={1} porPagina={50} q="" />,
    );

    const filasHtml = filasDeCuerpo(html);
    expect(filasHtml).toHaveLength(3);
    expect(filasHtml[0]).toMatch(/<span\b[^>]*data-zona="granada"[^>]*>Granada<\/span>/);
    expect(filasHtml[1]).toMatch(
      /<span\b[^>]*data-zona="remoto_espana"[^>]*>Remoto desde Espana<\/span>/,
    );
    expect(filasHtml[2]).not.toContain("data-zona");
    expect(celdaDeFila(filasHtml[0] ?? "", "Ubicacion")).toContain("Granada");
  });

  it("la columna Sueldo muestra el rango estructurado, luego el texto crudo y por ultimo 'Sin indicar'", () => {
    const filas: FilaListaOfertas[] = [
      filaDePrueba({
        id: 1,
        sueldo: "45.000 - 52.000 EUR",
        sueldoMin: 45000,
        sueldoMax: 52000,
        sueldoMoneda: "EUR",
        sueldoPeriodo: "ano",
      }),
      filaDePrueba({ id: 2, sueldo: "Negociable" }),
      filaDePrueba({ id: 3, sueldo: null }),
    ];

    const html = renderToStaticMarkup(
      <ListaOfertas filas={filas} total={3} pagina={1} porPagina={50} q="" />,
    );

    const filasHtml = filasDeCuerpo(html);
    expect(celdaDeFila(filasHtml[0] ?? "", "Sueldo")).toBe("45.000-52.000 EUR/ano");
    expect(celdaDeFila(filasHtml[1] ?? "", "Sueldo")).toBe("Negociable");
    expect(celdaDeFila(filasHtml[2] ?? "", "Sueldo")).toBe("Sin indicar");
  });
});
