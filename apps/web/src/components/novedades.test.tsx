// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SeccionNovedades } from "../lib/novedades/changelog";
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
