// @vitest-environment jsdom
import { randomUUID } from "node:crypto";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AVISO_MODELO,
  ChatAsistente,
  EJEMPLOS_PREGUNTA,
  formatearHoraMadrid,
  MENSAJE_ERROR_ASISTENTE,
  MENSAJE_SESION_CADUCADA,
  TEXTOS_ACCION,
  MENSAJES_TOPE,
  TEXTO_ESCRIBIENDO,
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
  return json(200, { sesionId: sesionServidor, mensajeId: "42", respuesta });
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

function listaMensajes(): HTMLUListElement | null {
  return contenedor.querySelector<HTMLUListElement>('ul[role="log"]');
}

function zonaScroll(): HTMLElement | null {
  return listaMensajes()?.parentElement ?? null;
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

function pulsarTecla(opciones: { key: string; shiftKey?: boolean; isComposing?: boolean }): KeyboardEvent {
  const campo = textarea();
  if (!campo) throw new Error("[ERROR] no hay textarea en el componente");
  const evento = new KeyboardEvent("keydown", {
    key: opciones.key,
    shiftKey: opciones.shiftKey ?? false,
    bubbles: true,
    cancelable: true,
  });
  if (opciones.isComposing) {
    Object.defineProperty(evento, "isComposing", { value: true });
  }
  act(() => {
    campo.dispatchEvent(evento);
  });
  return evento;
}

function botonPorTexto(texto: string): HTMLButtonElement | undefined {
  return [...contenedor.querySelectorAll("button")].find((boton) => boton.textContent === texto);
}

function configurarScroll(
  el: HTMLElement,
  valores: { scrollHeight: number; clientHeight: number; scrollTop: number },
): { leerScrollTop: () => number; fijarScrollHeight: (h: number) => void } {
  let top = valores.scrollTop;
  let height = valores.scrollHeight;
  Object.defineProperty(el, "scrollHeight", {
    configurable: true,
    get: () => height,
  });
  Object.defineProperty(el, "clientHeight", {
    configurable: true,
    get: () => valores.clientHeight,
  });
  Object.defineProperty(el, "scrollTop", {
    configurable: true,
    get: () => top,
    set: (v: number) => {
      top = v;
    },
  });
  return {
    leerScrollTop: () => top,
    fijarScrollHeight: (h: number) => {
      height = h;
    },
  };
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

  it("mantiene la lista con role log y aria-live polite desde el montaje, sin aria-live en los mensajes", async () => {
    servidorSimulado(() => turnoOk("Respuesta"));

    await montarYEsperar();

    const lista = listaMensajes();
    expect(lista).not.toBeNull();
    expect(lista?.getAttribute("aria-live")).toBe("polite");

    escribir("Hola");
    enviar();
    await esperar();

    const elementos = lista?.querySelectorAll("li") ?? [];
    expect(elementos.length).toBeGreaterThanOrEqual(2);
    for (const li of elementos) {
      expect(li.hasAttribute("aria-live")).toBe(false);
    }
  });

  it("sin mensajes muestra el estado vacio y ejemplos de pregunta pulsables que rellenan el campo sin enviar", async () => {
    const fetchFalso = servidorSimulado();

    await montarYEsperar();

    expect(contenedor.textContent).toContain(TEXTO_VACIO);
    expect(EJEMPLOS_PREGUNTA.length).toBeGreaterThanOrEqual(2);
    for (const ejemplo of EJEMPLOS_PREGUNTA) {
      expect(botonPorTexto(ejemplo)).toBeDefined();
    }

    const primerEjemplo = EJEMPLOS_PREGUNTA[0];
    if (!primerEjemplo) throw new Error("Falta ejemplo de pregunta");
    act(() => {
      botonPorTexto(primerEjemplo)?.click();
    });

    expect(textarea()?.value).toBe(primerEjemplo);
    expect(botonEnviar()?.disabled).toBe(false);
    expect(llamadasPost(fetchFalso)).toHaveLength(0);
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

describe("ChatAsistente burbujas, hora y texto plano", () => {
  it("formatea la hora en zona Europe/Madrid en verano e invierno", () => {
    expect(formatearHoraMadrid(new Date("2026-07-15T12:30:00Z"))).toBe("14:30");
    expect(formatearHoraMadrid(new Date("2026-01-15T12:30:00Z"))).toBe("13:30");
  });

  it("pinta burbujas diferenciadas por emisor, separacion de turnos y hora bajo cada burbuja", async () => {
    const fetchFalso = servidorSimulado(() => turnoOk("Hay dos ofertas nuevas."));
    await montarYEsperar();

    escribir("Que ofertas hay?");
    enviar();
    await esperar();

    expect(llamadasPost(fetchFalso)).toEqual([{ sesionId: null, texto: "Que ofertas hay?" }]);

    const propio = contenedor.querySelector('li[data-tipo="mensaje"][data-autor="propietario"]');
    const asistente = contenedor.querySelector('li[data-tipo="mensaje"][data-autor="asistente"]');
    expect(propio).not.toBeNull();
    expect(asistente).not.toBeNull();
    expect(propio?.textContent).toContain("Que ofertas hay?");
    expect(asistente?.textContent).toContain("Hay dos ofertas nuevas.");
    expect(propio?.getAttribute("data-mismo-emisor")).toBe("false");
    expect(asistente?.getAttribute("data-mismo-emisor")).toBe("false");

    const horaPropio = propio?.querySelector("time");
    const horaAsistente = asistente?.querySelector("time");
    expect(horaPropio?.textContent).toMatch(/^\d{2}:\d{2}$/);
    expect(horaAsistente?.textContent).toMatch(/^\d{2}:\d{2}$/);
    expect(horaPropio?.getAttribute("dateTime")).toBeTruthy();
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
    expect(listaMensajes()?.querySelector("img, script, a, strong, em")).toBeNull();
  });

  it("enlaza al historial de acciones desde la cabecera", async () => {
    servidorSimulado();
    await montarYEsperar();

    const enlace = contenedor.querySelector<HTMLAnchorElement>("header a");

    expect(enlace?.textContent).toBe("Historial de acciones");
    expect(enlace?.getAttribute("href")).toBe("/asistente/acciones");
  });
});

describe("ChatAsistente teclado y estado de espera", () => {
  it("Enter envia el mensaje, Mayus+Enter no envia e isComposing no envia", async () => {
    const fetchFalso = servidorSimulado(() => turnoOk("Listo"));
    await montarYEsperar();

    escribir("Primera linea");
    const evMayus = pulsarTecla({ key: "Enter", shiftKey: true });
    expect(evMayus.defaultPrevented).toBe(false);
    expect(llamadasPost(fetchFalso)).toHaveLength(0);

    const evComposicion = pulsarTecla({ key: "Enter", isComposing: true });
    expect(evComposicion.defaultPrevented).toBe(false);
    expect(llamadasPost(fetchFalso)).toHaveLength(0);

    const evEnter = pulsarTecla({ key: "Enter" });
    expect(evEnter.defaultPrevented).toBe(true);
    await esperar();

    expect(llamadasPost(fetchFalso)).toEqual([{ sesionId: null, texto: "Primera linea" }]);
  });

  it("muestra la burbuja de espera mientras responde y la oculta al terminar", async () => {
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
    const escribiendo = contenedor.querySelector('li[data-tipo="escribiendo"]');
    expect(escribiendo).not.toBeNull();
    expect(escribiendo?.textContent).toContain(TEXTO_ESCRIBIENDO);
    expect(escribiendo?.hasAttribute("tabindex")).toBe(false);
    expect(escribiendo?.querySelector('[aria-hidden="true"]')).not.toBeNull();

    await act(async () => {
      resolverTurno(turnoOk("Respuesta"));
    });
    await esperar();

    expect(contenedor.querySelector('li[data-tipo="escribiendo"]')).toBeNull();
    expect(botonEnviar()?.disabled).toBe(true);
  });
});

describe("ChatAsistente scroll interno", () => {
  it("baja al ultimo mensaje si el usuario estaba abajo y ofrece boton si subio a leer", async () => {
    let resolverTurno!: (respuesta: Response) => void;
    servidorSimulado(
      () =>
        new Promise<Response>((resolver) => {
          resolverTurno = resolver;
        }),
    );
    await montarYEsperar();

    const zona = zonaScroll();
    expect(zona).not.toBeNull();
    const ctrl = configurarScroll(zona!, {
      scrollHeight: 1000,
      clientHeight: 300,
      scrollTop: 700,
    });

    escribir("Primera");
    enviar();
    expect(ctrl.leerScrollTop()).toBe(1000);
    expect(botonPorTexto("Ir al ultimo mensaje")).toBeUndefined();

    // Simulamos que el usuario sube a leer antes de que llegue la respuesta
    act(() => {
      zona!.scrollTop = 100;
      zona!.dispatchEvent(new Event("scroll"));
    });
    expect(botonPorTexto("Ir al ultimo mensaje")).toBeDefined();

    ctrl.fijarScrollHeight(1200);
    await act(async () => {
      resolverTurno(turnoOk("Respuesta larga"));
    });
    await esperar();

    // No debe forzar el scroll hacia abajo si el usuario subio a leer
    expect(ctrl.leerScrollTop()).toBe(100);
    const botonIr = botonPorTexto("Ir al ultimo mensaje");
    expect(botonIr).toBeDefined();

    act(() => {
      botonIr?.click();
    });
    expect(ctrl.leerScrollTop()).toBe(1200);
    expect(botonPorTexto("Ir al ultimo mensaje")).toBeUndefined();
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

  it("con ocupado muestra burbuja de sistema en el hilo con Reintentar", async () => {
    servidorSimulado(() => json(429, { razon: "ocupado" }));
    await montarYEsperar();

    escribir("Hola");
    enviar();
    await esperar();

    const errorEl = contenedor.querySelector('li[data-tipo="error"]');
    expect(errorEl).not.toBeNull();
    expect(errorEl?.textContent).toContain(MENSAJES_TOPE.ocupado);
    expect(botonPorTexto("Reintentar")).toBeDefined();
  });

  it("con 502 muestra burbuja de error en el hilo y Reintentar reenvia el ultimo mensaje sin duplicar el del propietario", async () => {
    let intentos = 0;
    const fetchFalso = servidorSimulado(() => {
      intentos += 1;
      return intentos === 1 ? json(502, { error: "error_asistente" }) : turnoOk("Recuperado");
    });
    await montarYEsperar();

    escribir("Pregunta importante");
    enviar();
    await esperar();

    const burbujaError = contenedor.querySelector('li[data-tipo="error"]');
    expect(burbujaError).not.toBeNull();
    expect(burbujaError?.textContent).toContain(MENSAJE_ERROR_ASISTENTE);

    const botonReintentar = botonPorTexto("Reintentar");
    expect(botonReintentar).toBeDefined();

    act(() => {
      botonReintentar?.click();
    });
    await esperar();

    expect(llamadasPost(fetchFalso)).toEqual([
      { sesionId: null, texto: "Pregunta importante" },
      { sesionId: null, texto: "Pregunta importante" },
    ]);
    expect(contenedor.querySelector('li[data-tipo="error"]')).toBeNull();
    expect(contenedor.querySelectorAll('li[data-tipo="mensaje"][data-autor="propietario"]')).toHaveLength(1);
    expect(contenedor.textContent).toContain("Recuperado");
  });

  it("con 410 reinicia sesionId a null y muestra burbuja de error reintentable", async () => {
    let turnoActual = 0;
    const fetchFalso = servidorSimulado(() => {
      turnoActual += 1;
      if (turnoActual === 1) return turnoOk("Uno");
      if (turnoActual === 2) return json(410, { error: "sesion_caducada" });
      return turnoOk("Tres");
    });
    await montarYEsperar();

    escribir("Primero");
    enviar();
    await esperar();

    escribir("Segundo");
    enviar();
    await esperar();

    expect(contenedor.querySelector('li[data-tipo="error"]')?.textContent).toContain(
      MENSAJE_SESION_CADUCADA,
    );

    act(() => {
      botonPorTexto("Reintentar")?.click();
    });
    await esperar();

    const envios = llamadasPost(fetchFalso);
    expect(envios.at(-1)).toEqual({ sesionId: null, texto: "Segundo" });
    expect(contenedor.textContent).toContain("Tres");
  });

  it("con error de red muestra burbuja de error en el hilo", async () => {
    const fetchFalso = vi.fn<typeof fetch>(async (_entrada, init) => {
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

    const burbujaError = contenedor.querySelector('li[data-tipo="error"]');
    expect(burbujaError).not.toBeNull();
    expect(burbujaError?.textContent).toContain(MENSAJE_ERROR_ASISTENTE);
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

describe("ChatAsistente propuestas de accion", () => {
  const MOTIVO_HTML = "<b>motivo</b> **negrita** [a](https://ejemplo.invalid)";
  const TARJETA = "Cambiar la oferta #3 <i>Backend</i> de nueva a descartada";

  function propuesta(id = "17") {
    return { id, tipo: "cambiar_estado", tarjeta: TARJETA, motivo: MOTIVO_HTML, caducaEn: "2026-12-20T10:15:00.000Z" };
  }

  interface Accion {
    url: string;
    cuerpo: unknown;
  }

  // Servidor simulado: el turno devuelve propuestas y la resolucion de la accion se pasa por parametro.
  function servidorConPropuestas(
    propuestas: unknown[],
    resolver: (url: string) => Response | Promise<Response>,
  ) {
    const acciones: Accion[] = [];
    const fetchFalso = vi.fn<typeof fetch>(async (entrada, init) => {
      const url = String(entrada);
      const metodo = init?.method ?? "GET";
      if (metodo === "GET" && url.startsWith(RUTA_ESTADO)) {
        return json(200, estado);
      }
      if (metodo === "POST" && url === RUTA_MENSAJES) {
        return json(200, { sesionId: sesionServidor, mensajeId: "42", respuesta: "Propongo un cambio", propuestas });
      }
      if (metodo === "POST" && url.startsWith("/api/asistente/acciones/")) {
        acciones.push({ url, cuerpo: JSON.parse(String(init?.body)) });
        return resolver(url);
      }
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal("fetch", fetchFalso);
    return { fetchFalso, acciones };
  }

  async function conversarYMostrar(): Promise<void> {
    await montarYEsperar();
    escribir("Descarta la oferta 3");
    enviar();
    await esperar();
  }

  function tarjetas(): HTMLElement[] {
    return [...contenedor.querySelectorAll<HTMLElement>('li[data-tipo="propuesta"]')];
  }

  async function pulsar(texto: string): Promise<void> {
    const boton = botonPorTexto(texto);
    if (!boton) throw new Error(`[ERROR] no hay boton ${texto}`);
    act(() => {
      boton.click();
    });
    await esperar();
  }

  it("muestra una tarjeta por propuesta con tarjeta y motivo como texto plano y dos botones", async () => {
    servidorConPropuestas([propuesta("1"), propuesta("2")], () => json(200, {}));

    await conversarYMostrar();

    const lista = tarjetas();
    expect(lista).toHaveLength(2);
    expect(lista[0]?.textContent).toContain(TARJETA);
    expect(lista[0]?.textContent).toContain(`${TEXTOS_ACCION.etiquetaMotivo} ${MOTIVO_HTML}`);
    expect(lista[0]?.querySelector("b, i, strong, a, img, script")).toBeNull();
    expect(botonPorTexto("Confirmar")).toBeDefined();
    expect(botonPorTexto("Cancelar")).toBeDefined();
  });

  it("sin propuestas no pinta tarjetas", async () => {
    servidorConPropuestas([], () => json(200, {}));

    await conversarYMostrar();

    expect(tarjetas()).toHaveLength(0);
  });

  it("Confirmar envia POST con el sesionId y sustituye los botones por Estado cambiado.", async () => {
    const { acciones } = servidorConPropuestas([propuesta("17")], () =>
      json(200, { id: "17", estado: "ejecutada", resultado: "ok" }),
    );
    await conversarYMostrar();

    await pulsar("Confirmar");

    expect(acciones).toEqual([
      { url: "/api/asistente/acciones/17/confirmar", cuerpo: { sesionId: sesionServidor } },
    ]);
    expect(tarjetas()[0]?.textContent).toContain("Estado cambiado.");
    expect(botonPorTexto("Confirmar")).toBeUndefined();
    expect(botonPorTexto("Cancelar")).toBeUndefined();
  });

  it("Cancelar envia POST a cancelar y muestra Propuesta cancelada.", async () => {
    const { acciones } = servidorConPropuestas([propuesta("17")], () =>
      json(200, { id: "17", estado: "cancelada" }),
    );
    await conversarYMostrar();

    await pulsar("Cancelar");

    expect(acciones[0]?.url).toBe("/api/asistente/acciones/17/cancelar");
    expect(tarjetas()[0]?.textContent).toContain("Propuesta cancelada.");
    expect(botonPorTexto("Confirmar")).toBeUndefined();
  });

  it("Confirmar un recalculo muestra Puntuacion recalculada con el resultado del worker", async () => {
    const recalculo = { ...propuesta("21"), tipo: "recalcular_puntuacion" };
    const { acciones } = servidorConPropuestas([recalculo], () =>
      json(200, { id: "21", estado: "ejecutada", resultado: "puntuacion de 40 a 72" }),
    );
    await conversarYMostrar();

    await pulsar("Confirmar");

    expect(acciones[0]?.url).toBe("/api/asistente/acciones/21/confirmar");
    expect(tarjetas()[0]?.textContent).toContain(`${TEXTOS_ACCION.recalculada}: puntuacion de 40 a 72.`);
    expect(botonPorTexto("Confirmar")).toBeUndefined();
  });

  it("con el tope diario agotado el recalculo sigue pendiente con su aviso y sus botones", async () => {
    const recalculo = { ...propuesta("22"), tipo: "recalcular_puntuacion" };
    servidorConPropuestas([recalculo], () => json(429, { error: "tope_global" }));
    await conversarYMostrar();

    await pulsar("Confirmar");

    expect(tarjetas()[0]?.textContent).toContain(TEXTOS_ACCION.topeRecalculo);
    expect(botonPorTexto("Confirmar")).toBeDefined();
    expect(botonPorTexto("Cancelar")).toBeDefined();
  });

  it("una doble pulsacion no envia dos peticiones y los botones se deshabilitan mientras tanto", async () => {
    let liberar: (r: Response) => void = () => undefined;
    const pendiente = new Promise<Response>((resolver) => {
      liberar = resolver;
    });
    const { acciones } = servidorConPropuestas([propuesta("17")], () => pendiente);
    await conversarYMostrar();

    const confirmar = botonPorTexto("Confirmar");
    act(() => {
      confirmar?.click();
      confirmar?.click();
    });
    await esperar();

    expect(acciones).toHaveLength(1);
    expect(botonPorTexto("Confirmar")?.disabled).toBe(true);
    expect(botonPorTexto("Cancelar")?.disabled).toBe(true);

    liberar(json(200, { id: "17", estado: "ejecutada" }));
    await esperar();
    expect(tarjetas()[0]?.textContent).toContain("Estado cambiado.");
  });

  it.each([
    [409, { error: "no_pendiente" }, "Esta propuesta ya estaba resuelta."],
    [409, { error: "obsoleta" }, "La oferta cambio desde la propuesta: no se aplico."],
    [410, { error: "caducada" }, "La propuesta caduco (15 minutos): pidela de nuevo."],
    [404, { error: "accion_no_encontrada" }, "No se encontro la propuesta."],
  ])("con %i %j muestra el texto y retira los botones", async (estadoHttp, cuerpo, texto) => {
    servidorConPropuestas([propuesta("17")], () => json(estadoHttp, cuerpo));
    await conversarYMostrar();

    await pulsar("Confirmar");

    expect(tarjetas()[0]?.textContent).toContain(texto);
    expect(botonPorTexto("Confirmar")).toBeUndefined();
    expect(botonPorTexto("Cancelar")).toBeUndefined();
  });

  it.each([
    ["502 fallida", () => json(502, { error: "fallida" })],
    ["500", () => json(500, null)],
    ["fallo de red", () => Promise.reject(new TypeError("red"))],
  ])("con %s muestra el error generico y vuelve a habilitar los botones", async (_, resolver) => {
    servidorConPropuestas([propuesta("17")], resolver);
    await conversarYMostrar();

    await pulsar("Confirmar");

    expect(tarjetas()[0]?.textContent).toContain(
      "No se pudo completar la accion. Vuelve a intentarlo.",
    );
    expect(botonPorTexto("Confirmar")?.disabled).toBe(false);
    expect(botonPorTexto("Cancelar")?.disabled).toBe(false);
  });
});
