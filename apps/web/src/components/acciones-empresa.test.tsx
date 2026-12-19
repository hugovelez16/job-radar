// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ResultadoDecisionEmpresa } from "../app/empresas/acciones";
import { AccionesEmpresa } from "./acciones-empresa";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("AccionesEmpresa", () => {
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
    vi.restoreAllMocks();
  });

  it("pinta los botones Aprobar y Descartar para una empresa candidata", () => {
    const accion = vi.fn<
      (estado: ResultadoDecisionEmpresa | null, fd: FormData) => Promise<ResultadoDecisionEmpresa>
    >(async () => ({ ok: true, empresaId: 7, estado: "aprobada" }));

    act(() => {
      raiz.render(<AccionesEmpresa empresaId={7} nombre="Vega Redes" accion={accion} />);
    });

    const botones = Array.from(contenedor.querySelectorAll("button"));
    expect(botones.map((b) => b.textContent?.trim())).toEqual(["Aprobar", "Descartar"]);
    expect(contenedor.querySelector('input[name="empresaId"][value="7"]')).not.toBeNull();
  });

  it("muestra alerta accesible si la accion devuelve error", async () => {
    const accion = vi.fn<
      (estado: ResultadoDecisionEmpresa | null, fd: FormData) => Promise<ResultadoDecisionEmpresa>
    >(async () => ({
      ok: false,
      error: "Sesion no valida. Vuelve a iniciar sesion.",
    }));

    act(() => {
      raiz.render(<AccionesEmpresa empresaId={7} nombre="Vega Redes" accion={accion} />);
    });

    const form = contenedor.querySelector("form");
    const botonAprobar = contenedor.querySelector<HTMLButtonElement>('button[value="aprobada"]');
    expect(form).not.toBeNull();
    expect(botonAprobar).not.toBeNull();
    if (!form || !botonAprobar) return;

    await act(async () => {
      botonAprobar.click();
    });

    expect(accion).toHaveBeenCalledTimes(1);
    const [, datosEnviados] = accion.mock.calls[0] ?? [];
    expect(datosEnviados?.get("empresaId")).toBe("7");
    expect(datosEnviados?.get("decision")).toBe("aprobada");
    const alerta = contenedor.querySelector('[role="alert"]');
    expect(alerta?.textContent).toContain("Sesion no valida");
  });

  it("envia decision descartada al pulsar Descartar", async () => {
    const accion = vi.fn<
      (estado: ResultadoDecisionEmpresa | null, fd: FormData) => Promise<ResultadoDecisionEmpresa>
    >(async () => ({ ok: true, empresaId: 7, estado: "descartada" }));

    act(() => {
      raiz.render(<AccionesEmpresa empresaId={7} nombre="Vega Redes" accion={accion} />);
    });

    const botonDescartar = contenedor.querySelector<HTMLButtonElement>(
      'button[value="descartada"]',
    );
    expect(botonDescartar).not.toBeNull();
    if (!botonDescartar) return;

    await act(async () => {
      botonDescartar.click();
    });

    expect(accion).toHaveBeenCalledTimes(1);
    const [, datosEnviados] = accion.mock.calls[0] ?? [];
    expect(datosEnviados?.get("empresaId")).toBe("7");
    expect(datosEnviados?.get("decision")).toBe("descartada");
    expect(contenedor.querySelector('[role="alert"]')).toBeNull();
  });
});
