import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CabeceraApp } from "./cabecera-app";

describe("CabeceraApp", () => {
  it("muestra la marca, navegacion de ofertas, empresas, ejecuciones y enlace de descarga al CSV", () => {
    const html = renderToStaticMarkup(<CabeceraApp />);

    expect(html).toContain("<header");
    expect(html).toContain("job-radar");
    expect(html).toContain("<nav");
    expect(html).toContain('aria-label="Navegacion principal"');
    expect(html).toContain('href="/ofertas"');
    expect(html).toContain("Ofertas");
    expect(html).toContain('href="/empresas"');
    expect(html).toContain("Empresas");
    expect(html).toContain('href="/ejecuciones"');
    expect(html).toContain("Ejecuciones");
    expect(html).toContain('href="/api/exportar"');
    expect(html).toContain("Exportar CSV");
    expect(html).toContain('href="#contenido"');
  });

  it("marca con aria-current la seccion activa cuando se indica rutaActiva", () => {
    const html = renderToStaticMarkup(<CabeceraApp rutaActiva="/empresas" />);

    expect(html).toMatch(/href="\/empresas"[^>]*aria-current="page"/);
    expect(html).not.toMatch(/href="\/ofertas"[^>]*aria-current="page"/);
    expect(html).not.toMatch(/href="\/ejecuciones"[^>]*aria-current="page"/);
  });

  it("no pinta boton de cerrar sesion mientras no exista la ruta de cierre", () => {
    const html = renderToStaticMarkup(<CabeceraApp />);

    expect(html).not.toContain("/api/logout");
    expect(html).not.toContain("Cerrar sesion");
  });
});
