// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ErrorPage from "./error";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("ErrorPage", () => {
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

  it("muestra un mensaje en espanol sin filtrar detalles internos del error", () => {
    const errorInterno = new Error(
      'SELECT * FROM ofertas WHERE secret_column = 1; relation "ofertas" does not exist',
    );
    errorInterno.stack = "Error: detalle interno\n    at /app/packages/db/src/client.ts:42:9";
    const errorConDigest = Object.assign(errorInterno, { digest: "DIGEST_INTERNO_999" });
    const reset = vi.fn();

    act(() => {
      raiz.render(<ErrorPage error={errorConDigest} reset={reset} />);
    });

    const texto = contenedor.textContent ?? "";
    expect(texto).toContain("Ha ocurrido un error");
    expect(texto).not.toContain("SELECT * FROM");
    expect(texto).not.toContain("secret_column");
    expect(texto).not.toContain("client.ts");
    expect(texto).not.toContain("DIGEST_INTERNO_999");

    const enlace = contenedor.querySelector('a[href="/ofertas"]');
    expect(enlace).not.toBeNull();
    expect(enlace?.textContent).toContain("Volver a ofertas");

    const boton = contenedor.querySelector("button");
    expect(boton).not.toBeNull();
    act(() => {
      boton?.click();
    });
    expect(reset).toHaveBeenCalledTimes(1);
  });
});
