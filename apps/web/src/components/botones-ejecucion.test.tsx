// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BotonesEjecucion } from "./botones-ejecucion";
import { lanzarEjecucion, type ResultadoLanzamiento } from "../lib/ejecuciones/lanzar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { refrescar } = vi.hoisted(() => ({ refrescar: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: refrescar }),
}));

const TEXTO_CONFIRMAR_PUNTUAR =
  "Puntuar pendientes: retoma con Claude las ofertas sin puntuar. No consulta portales y no cuenta para el cupo de pasadas.";
const TEXTO_CONFIRMAR_PASADA =
  "Pasada completa: consulta todos los portales y cuenta contra el cupo diario de pasadas.";
const TEXTO_EN_CURSO = "Hay una ejecucion en curso.";

let contenedor: HTMLDivElement;
let raiz: Root;

beforeEach(() => {
  refrescar.mockReset();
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

function pintar(props: { enCurso: boolean; lanzar?: typeof lanzarEjecucion }): void {
  act(() => {
    raiz.render(<BotonesEjecucion {...props} />);
  });
}

function boton(texto: string): HTMLButtonElement | undefined {
  return [...contenedor.querySelectorAll("button")].find(
    (elemento) => elemento.textContent === texto,
  );
}

function pulsar(texto: string): void {
  const elemento = boton(texto);
  if (elemento === undefined) {
    throw new Error(`[ERROR] no existe el boton "${texto}"`);
  }
  act(() => {
    elemento.click();
  });
}

async function pulsarAsync(texto: string): Promise<void> {
  const elemento = boton(texto);
  if (elemento === undefined) {
    throw new Error(`[ERROR] no existe el boton "${texto}"`);
  }
  await act(async () => {
    elemento.click();
  });
}

function estadoAccesible(): string | null {
  return contenedor.querySelector('[role="status"]')?.textContent ?? null;
}

// Promesa que el test resuelve a mano, para observar el estado mientras la llamada sigue pendiente.
function promesaManual<T>(): { promesa: Promise<T>; resolver: (valor: T) => void } {
  let resolver: (valor: T) => void = () => undefined;
  const promesa = new Promise<T>((res) => {
    resolver = res;
  });
  return { promesa, resolver };
}

describe("BotonesEjecucion en reposo", () => {
  it("muestra los botones Puntuar pendientes y Pasada completa habilitados", () => {
    pintar({ enCurso: false, lanzar: vi.fn<typeof lanzarEjecucion>() });

    expect(boton("Puntuar pendientes")?.disabled).toBe(false);
    expect(boton("Pasada completa")?.disabled).toBe(false);
    expect(contenedor.textContent).not.toContain(TEXTO_EN_CURSO);
  });

  it("no muestra confirmacion ni llama a lanzar al montar", () => {
    const lanzar = vi.fn<typeof lanzarEjecucion>();
    pintar({ enCurso: false, lanzar });

    expect(boton("Confirmar")).toBeUndefined();
    expect(boton("Cancelar")).toBeUndefined();
    expect(lanzar).not.toHaveBeenCalled();
  });
});

describe("BotonesEjecucion confirmacion", () => {
  it("pulsar Pasada completa no lanza y muestra su texto de confirmacion con Confirmar y Cancelar", () => {
    const lanzar = vi.fn<typeof lanzarEjecucion>();
    pintar({ enCurso: false, lanzar });

    pulsar("Pasada completa");

    expect(lanzar).not.toHaveBeenCalled();
    expect(contenedor.textContent).toContain(TEXTO_CONFIRMAR_PASADA);
    expect(boton("Confirmar")).toBeDefined();
    expect(boton("Cancelar")).toBeDefined();
  });

  it("pulsar Puntuar pendientes no lanza y muestra su texto de confirmacion", () => {
    const lanzar = vi.fn<typeof lanzarEjecucion>();
    pintar({ enCurso: false, lanzar });

    pulsar("Puntuar pendientes");

    expect(lanzar).not.toHaveBeenCalled();
    expect(contenedor.textContent).toContain(TEXTO_CONFIRMAR_PUNTUAR);
    expect(contenedor.textContent).not.toContain(TEXTO_CONFIRMAR_PASADA);
  });

  it("Cancelar cierra la confirmacion sin llamar a lanzar", () => {
    const lanzar = vi.fn<typeof lanzarEjecucion>();
    pintar({ enCurso: false, lanzar });

    pulsar("Pasada completa");
    pulsar("Cancelar");

    expect(lanzar).not.toHaveBeenCalled();
    expect(contenedor.textContent).not.toContain(TEXTO_CONFIRMAR_PASADA);
    expect(boton("Confirmar")).toBeUndefined();
    expect(boton("Pasada completa")?.disabled).toBe(false);
  });

  it("Confirmar en Pasada completa llama a lanzar con pasada_completa una sola vez", async () => {
    const lanzar = vi.fn<typeof lanzarEjecucion>(async () => ({ resultado: "lanzada" }));
    pintar({ enCurso: false, lanzar });

    pulsar("Pasada completa");
    await pulsarAsync("Confirmar");

    expect(lanzar).toHaveBeenCalledTimes(1);
    expect(lanzar).toHaveBeenCalledWith("pasada_completa");
  });

  it("Confirmar en Puntuar pendientes llama a lanzar con puntuar_pendientes una sola vez", async () => {
    const lanzar = vi.fn<typeof lanzarEjecucion>(async () => ({ resultado: "lanzada" }));
    pintar({ enCurso: false, lanzar });

    pulsar("Puntuar pendientes");
    await pulsarAsync("Confirmar");

    expect(lanzar).toHaveBeenCalledTimes(1);
    expect(lanzar).toHaveBeenCalledWith("puntuar_pendientes");
  });
});

describe("BotonesEjecucion resultado", () => {
  it("tras lanzar muestra el texto del resultado en role=status y refresca la pagina", async () => {
    const lanzar = vi.fn<typeof lanzarEjecucion>(async () => ({ resultado: "lanzada" }));
    pintar({ enCurso: false, lanzar });

    pulsar("Pasada completa");
    await pulsarAsync("Confirmar");

    expect(estadoAccesible()).toBe(
      "Ejecucion lanzada. Los resultados aparecen abajo al terminar.",
    );
    expect(refrescar).toHaveBeenCalledTimes(1);
  });

  it("con resultado en_curso muestra el aviso y refresca", async () => {
    const lanzar = vi.fn<typeof lanzarEjecucion>(async () => ({ resultado: "en_curso" }));
    pintar({ enCurso: false, lanzar });

    pulsar("Puntuar pendientes");
    await pulsarAsync("Confirmar");

    expect(estadoAccesible()).toBe("Ya hay una ejecucion en curso.");
    expect(refrescar).toHaveBeenCalledTimes(1);
  });

  it("con resultado limite muestra las pasadas hechas y el maximo", async () => {
    const lanzar = vi.fn<typeof lanzarEjecucion>(async () => ({
      resultado: "limite",
      hechas: 2,
      maximo: 2,
    }));
    pintar({ enCurso: false, lanzar });

    pulsar("Pasada completa");
    await pulsarAsync("Confirmar");

    expect(estadoAccesible()).toBe("Ya hay 2 pasadas hoy (maximo 2).");
  });

  it("con resultado limite y maximo 5 muestra el maximo que llega del servidor", async () => {
    const lanzar = vi.fn<typeof lanzarEjecucion>(async () => ({
      resultado: "limite",
      hechas: 3,
      maximo: 5,
    }));
    pintar({ enCurso: false, lanzar });

    pulsar("Pasada completa");
    await pulsarAsync("Confirmar");

    expect(estadoAccesible()).toBe("Ya hay 3 pasadas hoy (maximo 5).");
  });

  it("con resultado no_disponible muestra el aviso de servicio no disponible", async () => {
    const lanzar = vi.fn<typeof lanzarEjecucion>(async () => ({ resultado: "no_disponible" }));
    pintar({ enCurso: false, lanzar });

    pulsar("Puntuar pendientes");
    await pulsarAsync("Confirmar");

    expect(estadoAccesible()).toBe("El servicio interno no esta disponible.");
  });

  it("con resultado error muestra el aviso de fallo y vuelve a habilitar los botones", async () => {
    const lanzar = vi.fn<typeof lanzarEjecucion>(async () => ({ resultado: "error" }));
    pintar({ enCurso: false, lanzar });

    pulsar("Pasada completa");
    await pulsarAsync("Confirmar");

    expect(estadoAccesible()).toBe("No se pudo lanzar la ejecucion.");
    expect(boton("Puntuar pendientes")?.disabled).toBe(false);
    expect(boton("Pasada completa")?.disabled).toBe(false);
  });

  it.each<[ResultadoLanzamiento["resultado"]]>([["en_curso"], ["lanzada"]])(
    "con resultado %s deja los botones deshabilitados hasta el siguiente refresco",
    async (resultado) => {
      const lanzar = vi.fn<typeof lanzarEjecucion>(async () => ({
        resultado,
      } as ResultadoLanzamiento));
      pintar({ enCurso: false, lanzar });

      pulsar("Pasada completa");
      await pulsarAsync("Confirmar");

      expect(boton("Puntuar pendientes")?.disabled).toBe(true);
      expect(boton("Pasada completa")?.disabled).toBe(true);

      pintar({ enCurso: false, lanzar });

      expect(boton("Puntuar pendientes")?.disabled).toBe(false);
      expect(boton("Pasada completa")?.disabled).toBe(false);
    },
  );
});

describe("BotonesEjecucion con ejecucion en curso", () => {
  it("con enCurso true ambos botones estan deshabilitados y se muestra el aviso", () => {
    pintar({ enCurso: true, lanzar: vi.fn<typeof lanzarEjecucion>() });

    expect(boton("Puntuar pendientes")?.disabled).toBe(true);
    expect(boton("Pasada completa")?.disabled).toBe(true);
    expect(contenedor.textContent).toContain(TEXTO_EN_CURSO);
  });

  it("con enCurso true pulsar un boton deshabilitado no abre confirmacion ni lanza", () => {
    const lanzar = vi.fn<typeof lanzarEjecucion>();
    pintar({ enCurso: true, lanzar });

    pulsar("Pasada completa");

    expect(boton("Confirmar")).toBeUndefined();
    expect(lanzar).not.toHaveBeenCalled();
  });

  it("con enCurso false no muestra el aviso de ejecucion en curso", () => {
    pintar({ enCurso: false, lanzar: vi.fn<typeof lanzarEjecucion>() });

    expect(contenedor.textContent).not.toContain(TEXTO_EN_CURSO);
  });
});

describe("BotonesEjecucion mientras la llamada esta pendiente", () => {
  it("deshabilita los botones y el Confirmar, y no permite confirmar dos veces", async () => {
    const pendiente = promesaManual<ResultadoLanzamiento>();
    const lanzar = vi.fn<typeof lanzarEjecucion>(() => pendiente.promesa);
    pintar({ enCurso: false, lanzar });

    pulsar("Pasada completa");
    act(() => {
      boton("Confirmar")?.click();
    });

    expect(boton("Puntuar pendientes")?.disabled).toBe(true);
    expect(boton("Pasada completa")?.disabled).toBe(true);
    expect(boton("Confirmar")?.disabled).toBe(true);

    act(() => {
      boton("Confirmar")?.click();
    });
    expect(lanzar).toHaveBeenCalledTimes(1);

    await act(async () => {
      pendiente.resolver({ resultado: "lanzada" });
    });
    expect(lanzar).toHaveBeenCalledTimes(1);
    expect(estadoAccesible()).toBe(
      "Ejecucion lanzada. Los resultados aparecen abajo al terminar.",
    );
  });
});
