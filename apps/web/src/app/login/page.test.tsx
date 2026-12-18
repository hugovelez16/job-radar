import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import LoginPage from "./page";

describe("LoginPage", () => {
  it("renderiza la identidad de job-radar, el formulario de acceso y el pie sin alertas iniciales", async () => {
    const elemento = await LoginPage({ searchParams: Promise.resolve({}) });
    const html = renderToStaticMarkup(elemento);

    expect(html).toContain("<main");
    expect(html).toContain("job-radar");
    expect(html).toContain("Seguimiento personal de ofertas de empleo y candidaturas.");
    expect(html).toContain("<footer");

    const formulario = html.match(/<form\b[^>]*>/)?.[0] ?? "";
    expect(formulario).toContain('method="POST"');
    expect(formulario).toContain('action="/api/login"');
    expect(html).not.toContain('role="alert"');
  });

  it("muestra alerta accesible cuando searchParams incluye error", async () => {
    const elemento = await LoginPage({ searchParams: Promise.resolve({ error: "1" }) });
    const html = renderToStaticMarkup(elemento);

    expect(html).toContain('role="alert"');
    expect(html).toContain("Codigo no valido");
  });
});
