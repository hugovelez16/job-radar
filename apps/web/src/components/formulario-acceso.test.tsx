// @vitest-environment jsdom
import { randomInt } from "node:crypto";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FormularioAcceso,
  MENSAJE_CODIGO_INCOMPLETO,
  MENSAJE_CODIGO_INVALIDO,
  MENSAJE_DEMASIADOS_INTENTOS,
  MENSAJE_ERROR_RED,
} from "./formulario-acceso";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function codigoAleatorio(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, "0");
}

function escribirEnInput(input: HTMLInputElement, valor: string): void {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
  act(() => {
    descriptor?.set?.call(input, valor);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("FormularioAcceso", () => {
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

  it("asocia el label al campo, configura los atributos TOTP y recibe foco inicial", () => {
    act(() => {
      raiz.render(<FormularioAcceso />);
    });

    const etiqueta = contenedor.querySelector('label[for="codigo"]');
    const input = contenedor.querySelector<HTMLInputElement>("input#codigo");
    const boton = contenedor.querySelector<HTMLButtonElement>('button[type="submit"]');

    expect(etiqueta).not.toBeNull();
    expect(input).not.toBeNull();
    expect(boton).not.toBeNull();
    expect(input?.inputMode).toBe("numeric");
    expect(input?.autocomplete).toBe("one-time-code");
    expect(input?.maxLength).toBe(6);
    expect(document.activeElement).toBe(input);
  });

  it("acepta solo digitos y recorta a 6 caracteres", () => {
    const enviarPeticion = vi.fn<typeof fetch>(
      async () => new Response(null, { status: 303, headers: { location: "/ofertas" } }),
    );
    const esperado = codigoAleatorio();
    const sucio = `ab ${esperado.slice(0, 2)}-${esperado.slice(2, 4)} ${esperado.slice(4)}99`;

    act(() => {
      raiz.render(<FormularioAcceso enviarPeticion={enviarPeticion} alAutenticar={() => {}} />);
    });

    const input = contenedor.querySelector<HTMLInputElement>("input#codigo");
    expect(input).not.toBeNull();
    if (!input) return;

    escribirEnInput(input, sucio);

    expect(input.value).toBe(esperado);
  });

  it("envia automaticamente al completar 6 digitos y evita envios duplicados en curso", async () => {
    let resolver!: (res: Response) => void;
    const enviarPeticion = vi.fn<typeof fetch>(
      () =>
        new Promise<Response>((resolve) => {
          resolver = resolve;
        }),
    );
    const alAutenticar = vi.fn();
    const codigo = codigoAleatorio();

    act(() => {
      raiz.render(<FormularioAcceso enviarPeticion={enviarPeticion} alAutenticar={alAutenticar} />);
    });

    const input = contenedor.querySelector<HTMLInputElement>("input#codigo");
    const form = contenedor.querySelector("form");
    expect(input).not.toBeNull();
    expect(form).not.toBeNull();
    if (!input || !form) return;

    escribirEnInput(input, codigo);

    expect(enviarPeticion).toHaveBeenCalledTimes(1);
    const [url, opciones] = enviarPeticion.mock.calls[0] ?? [];
    expect(url).toBe("/api/login");
    expect(opciones?.method).toBe("POST");
    expect(opciones?.headers).toEqual({ "Content-Type": "application/json" });
    expect(opciones?.body).toBe(JSON.stringify({ codigo }));

    act(() => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(enviarPeticion).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolver(new Response(null, { status: 303, headers: { location: "/ofertas" } }));
    });
    expect(alAutenticar).toHaveBeenCalledTimes(1);
  });

  it("muestra aviso si se envia manualmente con menos de 6 digitos sin llamar a fetch", () => {
    const enviarPeticion = vi.fn<typeof fetch>();

    act(() => {
      raiz.render(<FormularioAcceso enviarPeticion={enviarPeticion} />);
    });

    const input = contenedor.querySelector<HTMLInputElement>("input#codigo");
    const form = contenedor.querySelector("form");
    expect(input).not.toBeNull();
    expect(form).not.toBeNull();
    if (!input || !form) return;

    escribirEnInput(input, codigoAleatorio().slice(0, 3));
    act(() => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    expect(enviarPeticion).not.toHaveBeenCalled();
    const alerta = contenedor.querySelector('[role="alert"]');
    expect(alerta?.textContent).toContain(MENSAJE_CODIGO_INCOMPLETO);
  });

  it("muestra estado cargando con boton deshabilitado e indicador mientras valida", async () => {
    let resolver!: (res: Response) => void;
    const enviarPeticion = vi.fn<typeof fetch>(
      () =>
        new Promise<Response>((resolve) => {
          resolver = resolve;
        }),
    );

    act(() => {
      raiz.render(<FormularioAcceso enviarPeticion={enviarPeticion} alAutenticar={() => {}} />);
    });

    const input = contenedor.querySelector<HTMLInputElement>("input#codigo");
    const boton = contenedor.querySelector<HTMLButtonElement>('button[type="submit"]');
    expect(input).not.toBeNull();
    expect(boton).not.toBeNull();
    if (!input || !boton) return;

    escribirEnInput(input, codigoAleatorio());

    expect(boton.disabled).toBe(true);
    expect(boton.getAttribute("aria-busy")).toBe("true");
    expect(boton.textContent).toContain("Comprobando...");
    expect(contenedor.querySelector('[data-testid="indicador-carga"]')).not.toBeNull();

    await act(async () => {
      resolver(new Response(null, { status: 303, headers: { location: "/ofertas" } }));
    });
  });

  it("muestra error de codigo incorrecto (401), marca aria-invalid y mantiene el foco", async () => {
    const enviarPeticion = vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ error: MENSAJE_CODIGO_INVALIDO }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        }),
    );

    act(() => {
      raiz.render(<FormularioAcceso enviarPeticion={enviarPeticion} />);
    });

    const input = contenedor.querySelector<HTMLInputElement>("input#codigo");
    const boton = contenedor.querySelector<HTMLButtonElement>('button[type="submit"]');
    expect(input).not.toBeNull();
    expect(boton).not.toBeNull();
    if (!input || !boton) return;

    escribirEnInput(input, codigoAleatorio());
    await act(async () => {
      await Promise.resolve();
    });

    const alerta = contenedor.querySelector('[role="alert"]');
    expect(alerta?.textContent).toContain(MENSAJE_CODIGO_INVALIDO);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(boton.disabled).toBe(false);
    expect(document.activeElement).toBe(input);
  });

  it("muestra el mensaje de demasiados intentos (429) del servidor y su respaldo", async () => {
    const mensajeServidor = "Demasiados intentos. Intentalo mas tarde.";
    const enviarPeticion = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: mensajeServidor }), {
          status: 429,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 429 }));

    act(() => {
      raiz.render(<FormularioAcceso enviarPeticion={enviarPeticion} />);
    });

    const input = contenedor.querySelector<HTMLInputElement>("input#codigo");
    expect(input).not.toBeNull();
    if (!input) return;

    escribirEnInput(input, codigoAleatorio());
    await act(async () => {
      await Promise.resolve();
    });
    expect(contenedor.querySelector('[role="alert"]')?.textContent).toContain(mensajeServidor);

    escribirEnInput(input, codigoAleatorio());
    await act(async () => {
      await Promise.resolve();
    });
    expect(contenedor.querySelector('[role="alert"]')?.textContent).toContain(
      MENSAJE_DEMASIADOS_INTENTOS,
    );
  });

  it("muestra error de red cuando fetch rechaza y rehabilita el boton", async () => {
    const enviarPeticion = vi.fn<typeof fetch>(async () => {
      throw new TypeError("Failed to fetch");
    });

    act(() => {
      raiz.render(<FormularioAcceso enviarPeticion={enviarPeticion} />);
    });

    const input = contenedor.querySelector<HTMLInputElement>("input#codigo");
    const boton = contenedor.querySelector<HTMLButtonElement>('button[type="submit"]');
    expect(input).not.toBeNull();
    expect(boton).not.toBeNull();
    if (!input || !boton) return;

    escribirEnInput(input, codigoAleatorio());
    await act(async () => {
      await Promise.resolve();
    });

    expect(contenedor.querySelector('[role="alert"]')?.textContent).toContain(MENSAJE_ERROR_RED);
    expect(boton.disabled).toBe(false);
  });

  it("muestra el error inicial recibido por prop", () => {
    act(() => {
      raiz.render(<FormularioAcceso errorInicial={MENSAJE_CODIGO_INVALIDO} />);
    });

    expect(contenedor.querySelector('[role="alert"]')?.textContent).toContain(
      MENSAJE_CODIGO_INVALIDO,
    );
  });

  it("invoca alAutenticar cuando la respuesta es opaqueredirect", async () => {
    const alAutenticar = vi.fn();
    const respuestaOpaca = {
      type: "opaqueredirect",
      ok: false,
      status: 0,
      headers: new Headers(),
    } as Response;
    const enviarPeticion = vi.fn<typeof fetch>(async () => respuestaOpaca);

    act(() => {
      raiz.render(<FormularioAcceso enviarPeticion={enviarPeticion} alAutenticar={alAutenticar} />);
    });

    const input = contenedor.querySelector<HTMLInputElement>("input#codigo");
    expect(input).not.toBeNull();
    if (!input) return;

    escribirEnInput(input, codigoAleatorio());
    await act(async () => {
      await Promise.resolve();
    });

    expect(alAutenticar).toHaveBeenCalledTimes(1);
  });
});
