// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SeccionNovedades } from "../lib/novedades/changelog";
import type { VersionNovedades } from "../lib/novedades/versiones";
import { Novedades } from "./novedades";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const VERSION_CON_FECHA = { sha: "abcdef1", fecha: "2026-12-20T10:00:00Z" };

const SECCIONES_DE_PRUEBA: SeccionNovedades[] = [
  {
    tipo: "Anadido",
    tipoConocido: true,
    entradas: [{ texto: "Pagina de novedades (#204)", referencias: [204] }],
  },
  {
    tipo: "Corregido",
    tipoConocido: true,
    entradas: [
      { texto: "Filtros por fecha y sueldo (#53, #85 y #93)", referencias: [53, 85, 93] },
    ],
  },
];

describe("Novedades", () => {
  let contenedor: HTMLDivElement;
  let raiz: Root;

  beforeEach(() => {
    contenedor = document.createElement("div");
    document.body.appendChild(contenedor);
    raiz = createRoot(contenedor);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    contenedor.remove();
  });

  function renderizar(props: Parameters<typeof Novedades>[0]) {
    act(() => {
      raiz.render(<Novedades {...props} />);
    });
  }

  function encabezados(texto: string): Element[] {
    return Array.from(contenedor.querySelectorAll("h1, h2, h3, h4, h5, h6")).filter(
      (elemento) => elemento.textContent?.trim() === texto,
    );
  }

  it("muestra el SHA y el anio de la fecha de build", () => {
    renderizar({ secciones: SECCIONES_DE_PRUEBA, version: VERSION_CON_FECHA });

    expect(contenedor.textContent).toContain("abcdef1");
    expect(contenedor.textContent).toContain("2026");
  });

  it("muestra desarrollo cuando la version no trae fecha de build", () => {
    renderizar({
      secciones: SECCIONES_DE_PRUEBA,
      version: { sha: "desarrollo", fecha: null },
    });

    expect(contenedor.textContent).toContain("desarrollo");
  });

  it("pinta un unico encabezado por cada tipo de seccion", () => {
    renderizar({ secciones: SECCIONES_DE_PRUEBA, version: VERSION_CON_FECHA });

    expect(encabezados("Anadido")).toHaveLength(1);
    expect(encabezados("Corregido")).toHaveLength(1);
  });

  it("pinta un h2 por tipo y no deja h2 extra", () => {
    renderizar({ secciones: SECCIONES_DE_PRUEBA, version: VERSION_CON_FECHA });

    expect(contenedor.querySelectorAll("h2")).toHaveLength(SECCIONES_DE_PRUEBA.length);
  });

  it("pinta una tarjeta article por cada entrada dentro de su seccion", () => {
    renderizar({ secciones: SECCIONES_DE_PRUEBA, version: VERSION_CON_FECHA });

    const seccionAnadido = contenedor.querySelector(
      'section[aria-labelledby="novedades-Anadido"]',
    );
    const seccionCorregido = contenedor.querySelector(
      'section[aria-labelledby="novedades-Corregido"]',
    );

    expect(seccionAnadido?.querySelectorAll("article")).toHaveLength(1);
    expect(seccionCorregido?.querySelectorAll("article")).toHaveLength(1);
  });

  it("pinta varias tarjetas cuando una seccion tiene varias entradas", () => {
    renderizar({
      secciones: [
        {
          tipo: "Anadido",
          tipoConocido: true,
          entradas: [
            { texto: "Primera entrada (#1)", referencias: [1] },
            { texto: "Segunda entrada: con detalle (#2)", referencias: [2] },
            { texto: "Tercera entrada (#3)", referencias: [3] },
          ],
        },
      ],
      version: VERSION_CON_FECHA,
    });

    const seccion = contenedor.querySelector('section[aria-labelledby="novedades-Anadido"]');
    expect(seccion?.querySelectorAll("article")).toHaveLength(3);
    expect(contenedor.querySelectorAll("h2")).toHaveLength(1);
  });

  it("no pinta entradas como li de texto plano", () => {
    renderizar({ secciones: SECCIONES_DE_PRUEBA, version: VERSION_CON_FECHA });

    expect(contenedor.querySelectorAll("li")).toHaveLength(0);
  });

  it("convierte cada #n del texto en un enlace a la URL del pull request", () => {
    renderizar({ secciones: SECCIONES_DE_PRUEBA, version: VERSION_CON_FECHA });

    for (const numero of [204, 53, 85, 93]) {
      const enlace = contenedor.querySelector<HTMLAnchorElement>(
        `a[href="https://github.com/hugovelez16/job-radar/pull/${numero}"]`,
      );

      expect(enlace, `enlace a #${numero}`).not.toBeNull();
      expect(enlace?.tagName).toBe("A");
      expect(enlace?.textContent).toBe(`#${numero}`);
    }
  });

  it("muestra el texto de la entrada sin el #n convertido en texto plano", () => {
    renderizar({ secciones: SECCIONES_DE_PRUEBA, version: VERSION_CON_FECHA });

    expect(contenedor.textContent).toContain("Pagina de novedades (#204)");
    expect(contenedor.textContent).toContain("Filtros por fecha y sueldo (#53, #85 y #93)");
  });

  it("muestra el estado vacio cuando no hay secciones", () => {
    renderizar({ secciones: [], version: VERSION_CON_FECHA });

    expect(contenedor.textContent).toContain("No hay novedades");
    expect(contenedor.querySelectorAll("a[href*='github.com']")).toHaveLength(0);
  });

  it("pinta el texto de una entrada como texto y no crea elementos script", () => {
    renderizar({
      secciones: [
        {
          tipo: "Seguridad",
          tipoConocido: true,
          entradas: [{ texto: "<script>alert(1)</script> (#5)", referencias: [5] }],
        },
      ],
      version: VERSION_CON_FECHA,
    });

    expect(contenedor.querySelector("script")).toBeNull();
    expect(contenedor.textContent).toContain("<script>alert(1)</script>");
  });
});

const VERSIONES_DE_PRUEBA: VersionNovedades[] = [
  {
    sha: "abcdef1234",
    fecha: "2026-12-20T10:00:00Z",
    secciones: [
      {
        tipo: "Anadido",
        tipoConocido: true,
        entradas: [{ texto: "Pagina de novedades (#204)", referencias: [204] }],
      },
    ],
  },
  {
    sha: "1111111aaaa",
    fecha: null,
    secciones: [
      {
        tipo: "Corregido",
        tipoConocido: true,
        entradas: [{ texto: "Filtros por fecha (#53)", referencias: [53] }],
      },
    ],
  },
];

// Version desplegada: su sha corto coincide con el primer bloque de VERSIONES_DE_PRUEBA.
const VERSION_DESPLEGADA = { sha: "abcdef1", fecha: "2026-12-20T10:00:00Z" };

describe("Novedades con versiones", () => {
  let contenedor: HTMLDivElement;
  let raiz: Root;

  beforeEach(() => {
    contenedor = document.createElement("div");
    document.body.appendChild(contenedor);
    raiz = createRoot(contenedor);
  });

  afterEach(() => {
    act(() => {
      raiz.unmount();
    });
    contenedor.remove();
  });

  function renderizar(props: Parameters<typeof Novedades>[0]) {
    act(() => {
      raiz.render(<Novedades {...props} />);
    });
  }

  function bloquesDeVersion(): HTMLElement[] {
    return Array.from(contenedor.querySelectorAll<HTMLElement>("section[data-desplegada]"));
  }

  it("pinta un bloque section por version, en el orden recibido", () => {
    renderizar({
      secciones: SECCIONES_DE_PRUEBA,
      versiones: VERSIONES_DE_PRUEBA,
      version: VERSION_DESPLEGADA,
    });

    const bloques = bloquesDeVersion();
    expect(bloques).toHaveLength(2);
    expect(bloques[0]?.querySelector("code")?.textContent).toBe("abcdef1");
    expect(bloques[1]?.querySelector("code")?.textContent).toBe("1111111");
  });

  it("enlaza cada bloque de version con su cabecera mediante aria-labelledby", () => {
    renderizar({
      secciones: SECCIONES_DE_PRUEBA,
      versiones: VERSIONES_DE_PRUEBA,
      version: VERSION_DESPLEGADA,
    });

    expect(bloquesDeVersion()).toHaveLength(2);
    for (const bloque of bloquesDeVersion()) {
      const idCabecera = bloque.getAttribute("aria-labelledby");
      expect(idCabecera, "aria-labelledby del bloque").toBeTruthy();
      const cabecera = document.getElementById(idCabecera ?? "");
      expect(cabecera, `elemento con id ${idCabecera}`).not.toBeNull();
      expect(cabecera?.textContent).toContain(bloque.querySelector("code")?.textContent ?? "");
    }
  });

  it("marca como desplegada solo la version que coincide con la version desplegada", () => {
    renderizar({
      secciones: SECCIONES_DE_PRUEBA,
      versiones: VERSIONES_DE_PRUEBA,
      version: VERSION_DESPLEGADA,
    });

    const bloques = bloquesDeVersion();
    expect(bloques[0]?.getAttribute("data-desplegada")).toBe("si");
    expect(bloques[1]?.getAttribute("data-desplegada")).toBe("no");
  });

  it("muestra el texto visible Desplegada solo en la version desplegada", () => {
    renderizar({
      secciones: SECCIONES_DE_PRUEBA,
      versiones: VERSIONES_DE_PRUEBA,
      version: VERSION_DESPLEGADA,
    });

    const bloques = bloquesDeVersion();
    const marcas = (bloque: HTMLElement) =>
      Array.from(bloque.querySelectorAll("*")).filter(
        (elemento) => elemento.textContent?.trim() === "Desplegada",
      );

    expect(marcas(bloques[0] as HTMLElement)).toHaveLength(1);
    expect(marcas(bloques[1] as HTMLElement)).toHaveLength(0);
  });

  it("pinta la fecha con time y dateTime cuando la version trae fecha", () => {
    renderizar({
      secciones: SECCIONES_DE_PRUEBA,
      versiones: VERSIONES_DE_PRUEBA,
      version: VERSION_DESPLEGADA,
    });

    const bloques = bloquesDeVersion();
    expect(bloques[0]?.querySelector("time")?.getAttribute("dateTime")).toBe(
      "2026-12-20T10:00:00Z",
    );
    expect(bloques[1]?.querySelector("time")).toBeNull();
  });

  it("enlaza las issues de cada version a la URL del pull request", () => {
    renderizar({
      secciones: SECCIONES_DE_PRUEBA,
      versiones: VERSIONES_DE_PRUEBA,
      version: VERSION_DESPLEGADA,
    });

    const enlace = bloquesDeVersion()[1]?.querySelector<HTMLAnchorElement>(
      'a[href="https://github.com/hugovelez16/job-radar/pull/53"]',
    );
    expect(enlace?.textContent).toBe("#53");
  });

  it("pinta las secciones por tipo dentro de cada version con su tarjeta", () => {
    renderizar({
      secciones: SECCIONES_DE_PRUEBA,
      versiones: VERSIONES_DE_PRUEBA,
      version: VERSION_DESPLEGADA,
    });

    const bloques = bloquesDeVersion();
    expect(bloques[0]?.querySelector("h2")?.textContent).toBe("Anadido");
    expect(bloques[0]?.querySelectorAll("article")).toHaveLength(1);
    expect(bloques[1]?.querySelector("h2")?.textContent).toBe("Corregido");
    expect(bloques[1]?.querySelectorAll("article")).toHaveLength(1);
  });

  it("no pinta las secciones sueltas cuando hay versiones", () => {
    renderizar({
      secciones: SECCIONES_DE_PRUEBA,
      versiones: VERSIONES_DE_PRUEBA,
      version: VERSION_DESPLEGADA,
    });

    expect(contenedor.textContent).not.toContain("Filtros por fecha y sueldo");
    expect(contenedor.textContent).toContain("Filtros por fecha (#53)");
  });

  it.each([
    ["null", null],
    ["undefined", undefined],
    ["vacio", []],
  ])("mantiene el comportamiento actual con secciones cuando versiones es %s", (_nombre, versiones) => {
    renderizar({
      secciones: SECCIONES_DE_PRUEBA,
      versiones,
      version: VERSION_DESPLEGADA,
    });

    expect(contenedor.querySelectorAll("section[data-desplegada]")).toHaveLength(0);
    expect(encabezadosH2()).toEqual(["Anadido", "Corregido"]);
  });

  it("no interpreta el HTML del texto de una version y no crea elementos script", () => {
    renderizar({
      secciones: SECCIONES_DE_PRUEBA,
      versiones: [
        {
          sha: "abcdef1234",
          fecha: null,
          secciones: [
            {
              tipo: "Seguridad",
              tipoConocido: true,
              entradas: [{ texto: "<script>alert(1)</script> (#7)", referencias: [7] }],
            },
          ],
        },
      ],
      version: VERSION_DESPLEGADA,
    });

    expect(contenedor.querySelector("script")).toBeNull();
    expect(contenedor.textContent).toContain("<script>alert(1)</script>");
  });

  function encabezadosH2(): string[] {
    return Array.from(contenedor.querySelectorAll("h2")).map((h2) => h2.textContent ?? "");
  }
});
