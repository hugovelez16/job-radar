// @vitest-environment jsdom
import { randomUUID } from "node:crypto";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AVISO_MODELO,
  ChatAsistente,
  MENSAJE_ERROR_ASISTENTE,
  MENSAJES_TOPE,
  TEXTO_VACIO,
} from "./chat-asistente";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const RUTA_ESTADO = "/api/asistente/estado";
const RUTA_MENSAJES = "/api/asistente/mensajes";
const RESPUESTA_MARKDOWN =
  "**negrita** <img src=x onerror=alert(1)> <script>x</script> [enlace](https://ejemplo.invalid) https://ejemplo.invalid";

interface CuerpoEnvio {
  sesionId: string | null;
  texto: string;
}

type Turno = (cuerpo: CuerpoEnvio) => Response | Promise<Response>;

let contenedor: HTMLDivElement;
let raiz: Root;
let estado: { mensajesRestantesSesion: number; mensajesRestantesDia: number };
let sesionServidor: string;

function json(status: number, cuerpo: unknown): Response {
  return new Response(JSON.stringify(cuerpo), {
    status,
    headers: { "content-type": "application/json" },
  });
}

// Servidor simulado: contadores en la variable `estado` y turnos con la funcion que reciba cada test.
function servidorSimulado(turno: Turno = () => turnoOk()) {
  const fetchFalso = vi.fn<typeof fetch>(async (entrada, init) => {
    const url = String(entrada);
    const metodo = init?.method ?? "GET";
    if (metodo === "GET" && url.startsWith(RUTA_ESTADO)) {
      return json(200, estado);
    }
    if (metodo === "POST" && url === RUTA_MENSAJES) {
      return turno(JSON.parse(String(init?.body)) as CuerpoEnvio);
    }
    return new Response(null, { status: 404 });
  });
  vi.stubGlobal("fetch", fetchFalso);
  return fetchFalso;
}

function turnoOk(respuesta = "Respuesta de prueba"): Response {
  return json(200, { sesionId: sesionServidor, mensajeId: randomUUID(), respuesta });
}

function llamadasPost(fetchFalso: ReturnType<typeof servidorSimulado>): CuerpoEnvio[] {
  return fetchFalso.mock.calls
    .filter(([, init]) => init?.method === "POST")
    .map(([, init]) => JSON.parse(String(init?.body)) as CuerpoEnvio);
}

async function esperar(): Promise<void> {
  await act(async () => {
    await new Promise((resolver) => setTimeout(resolver, 0));
  });
}

function textarea(): HTMLTextAreaElement | null {
  return contenedor.querySelector<HTMLTextAreaElement>('textarea[aria-label="Mensaje"]');
}

function botonEnviar(): HTMLButtonElement | null {
  return contenedor.querySelector<HTMLButtonElement>('button[type="submit"]');
}

function formulario(): HTMLFormElement | null {
  return contenedor.querySelector("form");
}

function escribir(texto: string): void {
  const campo = textarea();
  if (!campo) throw new Error("[ERROR] no hay textarea en el componente");
  const descriptor = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value");
  act(() => {
    descriptor?.set?.call(campo, texto);
    campo.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function enviar(): void {
  const form = formulario();
  if (!form) throw new Error("[ERROR] no hay formulario en el componente");
  act(() => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

function botonPorTexto(texto: string): HTMLButtonElement | undefined {
  return [...contenedor.querySelectorAll("button")].find((boton) => boton.textContent === texto);
}

async function montarYEsperar(): Promise<void> {
  act(() => {
    raiz.render(<ChatAsistente />);
  });
  await esperar();
}

beforeEach(() => {
  contenedor = document.createElement("div");
  document.body.appendChild(contenedor);
  raiz = createRoot(contenedor);
  estado = { mensajesRestantesSesion: 17, mensajesRestantesDia: 93 };
  sesionServidor = randomUUID();
});

afterEach(() => {
  act(() => {
    raiz.unmount();
  });
  contenedor.remove();
  vi.unstubAllGlobals();
});

describe("ChatAsistente al montar", () => {
  it("pide el estado y muestra los dos contadores con el texto Mensajes restantes", async () => {
    const fetchFalso = servidorSimulado();

    await montarYEsperar();

    const pidioEstado = fetchFalso.mock.calls.some(([entrada]) =>
      String(entrada).startsWith(RUTA_ESTADO),
    );
    expect(pidioEstado).toBe(true);
    expect(contenedor.textContent).toContain("Mensajes restantes");
    expect(contenedor.textContent).toContain("17");
    expect(contenedor.textContent).toContain("93");
  });

  it("sin mensajes muestra el estado vacio", async () => {
    servidorSimulado();

    await montarYEsperar();

    expect(contenedor.textContent).toContain(TEXTO_VACIO);
  });

  it("muestra el aviso fijo sobre el modelo", async () => {
    servidorSimulado();

    await montarYEsperar();

    expect(AVISO_MODELO).toContain("genera un modelo");
    expect(AVISO_MODELO).toContain("puede equivocarse");
    expect(contenedor.textContent).toContain(AVISO_MODELO);
  });

  it("pinta un textarea con aria-label Mensaje, maxLength 2000 y boton Enviar", async () => {
    servidorSimulado();

    await montarYEsperar();

    expect(textarea()).not.toBeNull();
    expect(textarea()?.maxLength).toBe(2000);
    expect(botonEnviar()?.textContent).toBe("Enviar");
  });

  it("deshabilita Enviar mientras el texto esta vacio", async () => {
    servidorSimulado();

    await montarYEsperar();

    expect(botonEnviar()?.disabled).toBe(true);
    escribir("Hola");
    expect(botonEnviar()?.disabled).toBe(false);
    escribir("");
    expect(botonEnviar()?.disabled).toBe(true);
  });
});

describe("ChatAsistente al enviar", () => {
  it("envia POST con sesionId null y el texto, y pinta el mensaje del propietario y la respuesta", async () => {
    const fetchFalso = servidorSimulado(() => turnoOk("Hay dos ofertas nuevas."));
    await montarYEsperar();

    escribir("Que ofertas hay?");
    enviar();
    await esperar();

    expect(llamadasPost(fetchFalso)).toEqual([{ sesionId: null, texto: "Que ofertas hay?" }]);
    expect(contenedor.textContent).toContain("Que ofertas hay?");
    expect(contenedor.textContent).toContain("Hay dos ofertas nuevas.");
  });

  it("el segundo envio reutiliza el sesionId devuelto por el worker", async () => {
    const fetchFalso = servidorSimulado(() => turnoOk());
    await montarYEsperar();

    escribir("Primera pregunta");
    enviar();
    await esperar();
    escribir("Segunda pregunta");
    enviar();
    await esperar();

    const envios = llamadasPost(fetchFalso);
    expect(envios).toHaveLength(2);
    expect(envios[1]).toEqual({ sesionId: sesionServidor, texto: "Segunda pregunta" });
  });

  it("tras la respuesta vuelve a pedir el estado de la sesion y actualiza el contador", async () => {
    const fetchFalso = servidorSimulado(() => turnoOk());
    await montarYEsperar();

    estado = { mensajesRestantesSesion: 16, mensajesRestantesDia: 92 };
    escribir("Hola");
    enviar();
    await esperar();

    const pidioSesion = fetchFalso.mock.calls.some(([entrada]) =>
      String(entrada).startsWith(`${RUTA_ESTADO}?sesion=${sesionServidor}`),
    );
    expect(pidioSesion).toBe(true);
    expect(contenedor.textContent).toContain("16");
    expect(contenedor.textContent).toContain("92");
  });

  it("muestra markdown, HTML y URL de la respuesta como texto plano, sin elementos hijos", async () => {
    servidorSimulado(() => turnoOk(RESPUESTA_MARKDOWN));
    await montarYEsperar();

    escribir("Dame un enlace");
    enviar();
    await esperar();

    expect(contenedor.textContent).toContain(RESPUESTA_MARKDOWN);
    expect(contenedor.querySelector("img, script, a, strong, em")).toBeNull();
  });

  it("deshabilita Enviar mientras la peticion esta en curso", async () => {
    let resolverTurno!: (respuesta: Response) => void;
    servidorSimulado(
      () =>
        new Promise<Response>((resolver) => {
          resolverTurno = resolver;
        }),
    );
    await montarYEsperar();

    escribir("Hola");
    enviar();

    expect(botonEnviar()?.disabled).toBe(true);

    await act(async () => {
      resolverTurno(turnoOk());
    });
    await esperar();
    expect(botonEnviar()?.disabled).toBe(true);
  });
});

describe("ChatAsistente con topes y errores", () => {
  it("con tope_sesion muestra el aviso en role alert y el boton Nueva conversacion", async () => {
    servidorSimulado(() => json(429, { razon: "tope_sesion" }));
    await montarYEsperar();

    escribir("Hola");
    enviar();
    await esperar();

    expect(contenedor.querySelector('[role="alert"]')?.textContent).toContain(
      MENSAJES_TOPE.tope_sesion,
    );
    expect(botonPorTexto("Nueva conversacion")).toBeDefined();
  });

  it("con tope_sesion, Nueva conversacion reinicia mensajes y el siguiente envio usa sesionId null", async () => {
    let intentos = 0;
    const fetchFalso = servidorSimulado(() => {
      intentos += 1;
      return intentos === 1 ? json(429, { razon: "tope_sesion" }) : turnoOk("Nueva respuesta");
    });
    await montarYEsperar();

    escribir("Primera");
    enviar();
    await esperar();

    act(() => {
      botonPorTexto("Nueva conversacion")?.click();
    });
    expect(contenedor.textContent).toContain(TEXTO_VACIO);

    escribir("Tras reiniciar");
    enviar();
    await esperar();

    const envios = llamadasPost(fetchFalso);
    expect(envios.at(-1)).toEqual({ sesionId: null, texto: "Tras reiniciar" });
  });

  it.each(["tope_dia", "tope_global"] as const)(
    "con %s muestra el aviso y deshabilita Enviar",
    async (razon) => {
      servidorSimulado(() => json(429, { razon }));
      await montarYEsperar();

      escribir("Hola");
      enviar();
      await esperar();

      expect(contenedor.querySelector('[role="alert"]')?.textContent).toContain(MENSAJES_TOPE[razon]);
      expect(botonEnviar()?.disabled).toBe(true);
    },
  );

  it("con ocupado muestra el aviso de la razon ocupado", async () => {
    servidorSimulado(() => json(429, { razon: "ocupado" }));
    await montarYEsperar();

    escribir("Hola");
    enviar();
    await esperar();

    expect(contenedor.querySelector('[role="alert"]')?.textContent).toContain(MENSAJES_TOPE.ocupado);
  });

  it("con 502 muestra el mensaje de error del asistente", async () => {
    servidorSimulado(() => json(502, { error: "error_asistente" }));
    await montarYEsperar();

    escribir("Hola");
    enviar();
    await esperar();

    expect(contenedor.textContent).toContain(MENSAJE_ERROR_ASISTENTE);
  });

  it("con error de red muestra el mensaje de error del asistente", async () => {
    const fetchFalso = vi.fn<typeof fetch>(async (entrada, init) => {
      if (init?.method === "POST") {
        throw new TypeError("fallo de red simulado");
      }
      return json(200, estado);
    });
    vi.stubGlobal("fetch", fetchFalso);
    await montarYEsperar();

    escribir("Hola");
    enviar();
    await esperar();

    expect(contenedor.textContent).toContain(MENSAJE_ERROR_ASISTENTE);
  });
});

describe("ChatAsistente formulario", () => {
  it("no envia nada si el texto esta vacio", async () => {
    const fetchFalso = servidorSimulado();
    await montarYEsperar();

    enviar();
    await esperar();

    expect(llamadasPost(fetchFalso)).toHaveLength(0);
  });
});
