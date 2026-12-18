import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import NotFoundPage from "./not-found";

describe("NotFoundPage", () => {
  it("muestra mensaje 404 en espanol y enlace de vuelta a ofertas", () => {
    const html = renderToStaticMarkup(<NotFoundPage />);

    expect(html).toContain("<main");
    expect(html).toContain("404");
    expect(html).toContain("Pagina no encontrada");
    expect(html).toContain('href="/ofertas"');
    expect(html).toContain("Volver a ofertas");
  });
});
