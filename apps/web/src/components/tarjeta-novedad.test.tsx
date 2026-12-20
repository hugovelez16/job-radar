// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { EntradaNovedad } from "../lib/novedades/changelog";
import { TarjetaNovedad } from "./tarjeta-novedad";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("TarjetaNovedad", () => {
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

  function renderizar(tipo: string, entrada: EntradaNovedad) {
    act(() => {
      raiz.render(<TarjetaNovedad tipo={tipo} entrada={entrada} />);
    });
  }

  function articulo(): HTMLElement {
    const elemento = contenedor.querySelector<HTMLElement>("article");
    if (elemento === null) {
      throw new Error("La tarjeta no pinta un article");
    }
    return elemento;
  }

  it("muestra la etiqueta con el tipo de la entrada", () => {
    renderizar("Anadido", {
      texto: "Pagina de novedades (#204)",
      referencias: [204],
    });

    const etiquetas = Array.from(articulo().querySelectorAll("*")).filter(
      (elemento) => elemento.children.length === 0 && elemento.textContent === "Anadido",
    );
    expect(etiquetas.length).toBeGreaterThan(0);
  });

  it("pinta el titular con los backticks como code y sin backticks literales", () => {
    renderizar("Cambiado", {
      texto: "Usa `Novedades` en la pagina: detalle sin codigo",
      referencias: [],
    });

    const codigo = articulo().querySelector("code");
    expect(codigo?.textContent).toBe("Novedades");
    expect(articulo().textContent).not.toContain("`");
  });

  it("deja el detalle plegado por defecto con un summary Ver detalle", () => {
    renderizar("Corregido", {
      texto: "Filtros por fecha: separa el filtro de sueldo del de fecha",
      referencias: [],
    });

    const detalles = articulo().querySelector<HTMLDetailsElement>("details");
    expect(detalles).not.toBeNull();
    expect(detalles?.open).toBe(false);
    expect(detalles?.querySelector(":scope > summary")?.textContent).toBe("Ver detalle");
  });

  it("usa el elemento summary nativo para plegar el detalle", () => {
    renderizar("Corregido", {
      texto: "Filtros por fecha: separa el filtro de sueldo del de fecha",
      referencias: [],
    });

    expect(articulo().querySelector("details > summary")).not.toBeNull();
  });

  it("muestra el detalle con code y enlaces #n dentro del cuerpo plegable", () => {
    renderizar("Anadido", {
      texto: "Titular: cuerpo con `ruta/x.ts` y (#12)",
      referencias: [12],
    });

    const detalles = articulo().querySelector<HTMLDetailsElement>("details");
    expect(detalles?.textContent).toContain("cuerpo con");
    expect(detalles?.querySelector("code")?.textContent).toBe("ruta/x.ts");

    const enlace = detalles?.querySelector<HTMLAnchorElement>(
      'a[href="https://github.com/hugovelez16/job-radar/pull/12"]',
    );
    expect(enlace?.textContent).toBe("#12");
  });

  it("no pinta details cuando la entrada no tiene detalle", () => {
    renderizar("Anadido", {
      texto: "Entrada corta sin separador (#8)",
      referencias: [8],
    });

    expect(articulo().querySelector("details")).toBeNull();
  });

  it("no pinta details cuando el separador deja el detalle vacio", () => {
    renderizar("Cambiado", { texto: "Titular solo:", referencias: [] });

    expect(articulo().querySelector("details")).toBeNull();
  });

  it("convierte cada #n en un enlace a la URL del pull request", () => {
    renderizar("Corregido", {
      texto: "Filtros por fecha y sueldo (#53, #85 y #93)",
      referencias: [53, 85, 93],
    });

    for (const numero of [53, 85, 93]) {
      const enlace = articulo().querySelector<HTMLAnchorElement>(
        `a[href="https://github.com/hugovelez16/job-radar/pull/${numero}"]`,
      );
      expect(enlace?.tagName, `enlace a #${numero}`).toBe("A");
      expect(enlace?.textContent).toBe(`#${numero}`);
    }
  });

  it("pinta el texto con markup como texto literal y no crea script ni img", () => {
    renderizar("Seguridad", {
      texto: "<script>alert(1)</script>: detalle <img src=x>",
      referencias: [],
    });

    expect(articulo().querySelector("script")).toBeNull();
    expect(articulo().querySelector("img")).toBeNull();
    expect(articulo().textContent).toContain("<script>alert(1)</script>");
    expect(articulo().textContent).toContain("<img src=x>");
  });
});
