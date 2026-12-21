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

  it("pinta el logo como svg con role=img y nombre accesible en espanol", () => {
    const html = renderToStaticMarkup(<CabeceraApp />);

    expect(html).toMatch(/<svg[^>]*role="img"[^>]*aria-label="Logotipo de job-radar"/);
  });

  it("el enlace de la marca contiene el logo y el texto job-radar y apunta a /ofertas", () => {
    const html = renderToStaticMarkup(<CabeceraApp />);

    const enlacesMarca = [...html.matchAll(/<a\b[^>]*href="\/ofertas"[^>]*>((?:(?!<\/a>)[\s\S])*)<\/a>/g)]
      .map((coincidencia) => coincidencia[0])
      .filter((enlace) => enlace.includes("<svg") && enlace.includes(">job-radar<"));

    expect(enlacesMarca).toHaveLength(1);
  });

  it("el svg del logo no usa text ni font-family", () => {
    const html = renderToStaticMarkup(<CabeceraApp />);

    const logo = html.match(/<svg[^>]*role="img"[\s\S]*?<\/svg>/)?.[0];

    expect(logo).toBeDefined();
    expect(logo).not.toMatch(/<text\b/);
    expect(logo).not.toContain("font-family");
  });
});

describe("CabeceraApp con el enlace al asistente", () => {
  it("pinta el enlace Asistente hacia /asistente cuando se activa mostrarAsistente", () => {
    const html = renderToStaticMarkup(<CabeceraApp mostrarAsistente />);

    expect(html).toMatch(/<a[^>]*href="\/asistente"[^>]*>\s*Asistente\s*<\/a>/);
  });

  it("marca el enlace /asistente con aria-current cuando es la ruta activa", () => {
    const html = renderToStaticMarkup(<CabeceraApp mostrarAsistente rutaActiva="/asistente" />);

    expect(html).toMatch(/href="\/asistente"[^>]*aria-current="page"/);
    expect(html).not.toMatch(/href="\/ofertas"[^>]*aria-current="page"/);
  });

  it("no pinta el enlace /asistente por defecto", () => {
    const html = renderToStaticMarkup(<CabeceraApp />);

    expect(html).not.toContain('href="/asistente"');
    expect(html).not.toContain(">Asistente<");
  });
});

describe("CabeceraApp con el enlace a novedades", () => {
  it("incluye en la navegacion el enlace Novedades hacia /novedades", () => {
    const html = renderToStaticMarkup(<CabeceraApp />);

    expect(html).toMatch(/<a[^>]*href="\/novedades"[^>]*>\s*Novedades\s*<\/a>/);
  });

  it("marca el enlace /novedades con aria-current cuando es la ruta activa", () => {
    const html = renderToStaticMarkup(<CabeceraApp rutaActiva="/novedades" />);

    expect(html).toMatch(/href="\/novedades"[^>]*aria-current="page"/);
    expect(html).not.toMatch(/href="\/ofertas"[^>]*aria-current="page"/);
  });
});

describe("CabeceraApp con el enlace a calibracion", () => {
  it("incluye en la navegacion el enlace Calibracion hacia /calibracion", () => {
    const html = renderToStaticMarkup(<CabeceraApp />);

    expect(html).toMatch(/<a[^>]*href="\/calibracion"[^>]*>\s*Calibracion\s*<\/a>/);
  });

  it("marca el enlace /calibracion con aria-current cuando es la ruta activa", () => {
    const html = renderToStaticMarkup(<CabeceraApp rutaActiva="/calibracion" />);

    expect(html).toMatch(/href="\/calibracion"[^>]*aria-current="page"/);
    expect(html).not.toMatch(/href="\/ofertas"[^>]*aria-current="page"/);
    expect(html).not.toMatch(/href="\/novedades"[^>]*aria-current="page"/);
  });

  it("no marca /calibracion como activo cuando la ruta activa es otra", () => {
    const html = renderToStaticMarkup(<CabeceraApp rutaActiva="/ofertas" />);

    expect(html).not.toMatch(/href="\/calibracion"[^>]*aria-current="page"/);
  });
});
