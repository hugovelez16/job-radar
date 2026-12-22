// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ReactElement } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Selector, type OpcionSelector } from "./selector";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ID = "zona";
const NAME = "zona";

const OPCIONES: readonly OpcionSelector[] = [
  { valor: "", etiqueta: "Todas" },
  { valor: "andalucia", etiqueta: "Andalucía" },
  { valor: "espana", etiqueta: "España" },
  { valor: "europa", etiqueta: "Europa" },
  { valor: "remoto_global", etiqueta: "Remoto global" },
];

let contenedor: HTMLDivElement;
let raiz: Root;

function formulario(
  defaultValue: string,
  opciones: readonly OpcionSelector[] = OPCIONES,
): ReactElement {
  return (
    <form>
      <label htmlFor={ID}>Zona</label>
      <Selector
        id={ID}
        name={NAME}
        etiqueta="Zona"
        opciones={opciones}
        defaultValue={defaultValue}
      />
    </form>
  );
}

// Markup de servidor sin JavaScript, insertado tal cual en el DOM (sin hidratar).
function montarSinJs(defaultValue: string): HTMLFormElement {
  contenedor.innerHTML = renderToStaticMarkup(formulario(defaultValue));
  return contenedor.querySelector("form")!;
}

function hidratar(
  defaultValue: string,
  opciones: readonly OpcionSelector[] = OPCIONES,
): HTMLFormElement {
  act(() => {
    raiz.render(formulario(defaultValue, opciones));
  });
  return contenedor.querySelector("form")!;
}

function radios(form: HTMLFormElement): HTMLInputElement[] {
  return Array.from(form.querySelectorAll<HTMLInputElement>('input[type="radio"]'));
}

function valorFormulario(form: HTMLFormElement): string | null {
  return new FormData(form).get(NAME) as string | null;
}

const boton = (): HTMLButtonElement => contenedor.querySelector<HTMLButtonElement>(`button#${ID}`)!;

const listbox = (): HTMLElement | null => contenedor.querySelector<HTMLElement>('[role="listbox"]');

const listboxVisible = (): boolean => {
  const lista = listbox();
  return lista !== null && !lista.hidden;
};

const opcionesDom = (): HTMLElement[] =>
  Array.from(contenedor.querySelectorAll<HTMLElement>('[role="option"]'));

const abierto = (): boolean => boton().getAttribute("aria-expanded") === "true";

const activa = (): HTMLElement | null => {
  const id = boton().getAttribute("aria-activedescendant");
  return id ? document.getElementById(id) : null;
};

const etiquetaActiva = (): string | null => activa()?.textContent?.trim() ?? null;

const valorOculto = (): string | null =>
  contenedor.querySelector<HTMLInputElement>(`input[type="hidden"][name="${NAME}"]`)?.value ??
  null;

function opcionPorEtiqueta(etiqueta: string): HTMLElement {
  const opcion = opcionesDom().find((o) => o.textContent?.trim() === etiqueta);
  if (!opcion) throw new Error(`No hay opcion con etiqueta ${etiqueta}`);
  return opcion;
}

function pulsar(elemento: HTMLElement): void {
  act(() => {
    elemento.click();
  });
}

function tecla(key: string): KeyboardEvent {
  const evento = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  act(() => {
    boton().dispatchEvent(evento);
  });
  return evento;
}

function escribir(texto: string): void {
  for (const letra of texto) {
    tecla(letra);
  }
}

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
  vi.useRealTimers();
});

describe("Selector sin JavaScript (markup de servidor)", () => {
  it("no usa select: un radio por opcion, con name y value, dentro de su label", () => {
    const form = montarSinJs("espana");

    expect(form.querySelector("select")).toBeNull();
    expect(radios(form).map((r) => r.value)).toEqual(OPCIONES.map((o) => o.valor));
    expect(radios(form).every((r) => r.name === NAME)).toBe(true);
    radios(form).forEach((radio, indice) => {
      expect(radio.closest("label")?.textContent?.trim()).toBe(OPCIONES[indice]!.etiqueta);
    });
  });

  it("marca solo la inicial y el summary con el id muestra su etiqueta", () => {
    const form = montarSinJs("espana");

    expect(radios(form).filter((r) => r.checked).map((r) => r.value)).toEqual(["espana"]);
    const resumen = form.querySelector("details > summary");
    expect(resumen?.id).toBe(ID);
    expect(resumen?.textContent?.trim()).toBe("España");
  });

  it("con inicial vacia marca la opcion '' y el summary muestra 'Todas'", () => {
    const form = montarSinJs("");

    expect(radios(form).filter((r) => r.checked).map((r) => r.value)).toEqual([""]);
    expect(form.querySelector("details > summary")?.textContent?.trim()).toBe("Todas");
  });

  it("el formulario envia el name con el valor marcado y cambia al elegir otro radio", () => {
    const form = montarSinJs("espana");
    expect(valorFormulario(form)).toBe("espana");

    radios(form).find((r) => r.value === "andalucia")!.click();

    expect(valorFormulario(form)).toBe("andalucia");
  });

  it("sin JS, la opcion vacia se envia como cadena vacia", () => {
    const form = montarSinJs("");

    expect(valorFormulario(form)).toBe("");
  });
});

describe("Selector hidratado: markup inicial", () => {
  it("sustituye los radios por un input hidden con el valor actual y un boton combobox con la etiqueta", () => {
    const form = hidratar("espana");

    expect(radios(form)).toHaveLength(0);
    expect(form.querySelector("select")).toBeNull();
    expect(valorOculto()).toBe("espana");
    expect(boton().getAttribute("role")).toBe("combobox");
    expect(boton().getAttribute("aria-haspopup")).toBe("listbox");
    expect(boton().getAttribute("type")).toBe("button");
    expect(boton().textContent?.trim()).toBe("España");
  });

  it("cerrado: aria-expanded es false, aria-controls esta presente y el listbox no es visible", () => {
    hidratar("");

    expect(boton().getAttribute("aria-expanded")).toBe("false");
    expect(boton().getAttribute("aria-controls")).toBeTruthy();
    expect(listboxVisible()).toBe(false);
  });

  it("con inicial vacia muestra 'Todas' y el input hidden vale ''", () => {
    hidratar("");

    expect(boton().textContent?.trim()).toBe("Todas");
    expect(valorOculto()).toBe("");
  });

  it("el label con htmlFor sigue asociado al boton", () => {
    hidratar("espana");

    const etiqueta = contenedor.querySelector<HTMLLabelElement>(`label[for="${ID}"]`);
    expect(etiqueta?.control).toBe(boton());
  });
});

describe("Selector hidratado: raton", () => {
  it("click en el boton abre la lista y un segundo click la cierra", () => {
    hidratar("");

    pulsar(boton());
    expect(abierto()).toBe(true);
    expect(listboxVisible()).toBe(true);

    pulsar(boton());
    expect(abierto()).toBe(false);
    expect(listboxVisible()).toBe(false);
  });

  it("abierta, el listbox tiene una role option por opcion, aria-selected solo en la seleccionada y activa la seleccionada", () => {
    hidratar("espana");

    pulsar(boton());

    expect(listbox()?.id).toBe(boton().getAttribute("aria-controls"));
    expect(opcionesDom().map((o) => o.textContent?.trim())).toEqual(
      OPCIONES.map((o) => o.etiqueta),
    );
    const seleccionadas = opcionesDom().filter((o) => o.getAttribute("aria-selected") === "true");
    expect(seleccionadas.map((o) => o.textContent?.trim())).toEqual(["España"]);
    expect(etiquetaActiva()).toBe("España");
  });

  it("click en una opcion la selecciona, cierra la lista y actualiza valor y etiqueta", () => {
    hidratar("espana");
    pulsar(boton());

    pulsar(opcionPorEtiqueta("Europa"));

    expect(valorOculto()).toBe("europa");
    expect(boton().textContent?.trim()).toBe("Europa");
    expect(abierto()).toBe(false);
    expect(listboxVisible()).toBe(false);
  });

  it("perder el foco cierra la lista", () => {
    hidratar("");
    act(() => {
      boton().focus();
    });
    pulsar(boton());
    expect(abierto()).toBe(true);

    const fuera = document.createElement("button");
    document.body.appendChild(fuera);
    act(() => {
      fuera.focus();
    });

    expect(abierto()).toBe(false);
    expect(listboxVisible()).toBe(false);
    fuera.remove();
  });
});

describe("Selector hidratado: teclado", () => {
  it.each([
    ["Enter", "Enter"],
    [" ", "Espacio"],
    ["ArrowDown", "ArrowDown"],
    ["ArrowUp", "ArrowUp"],
  ])("cerrado: %s abre la lista con la activa en la seleccionada", (tecla_) => {
    hidratar("espana");

    tecla(tecla_);

    expect(abierto()).toBe(true);
    expect(listboxVisible()).toBe(true);
    expect(etiquetaActiva()).toBe("España");
  });

  it("cerrado: Home abre en la primera opcion y End en la ultima", () => {
    hidratar("espana");

    tecla("Home");
    expect(abierto()).toBe(true);
    expect(etiquetaActiva()).toBe("Todas");

    tecla("Escape");
    tecla("End");
    expect(abierto()).toBe(true);
    expect(etiquetaActiva()).toBe("Remoto global");
  });

  it("abierto: ArrowDown y ArrowUp mueven la activa sin dar la vuelta", () => {
    hidratar("");

    tecla("ArrowDown");
    expect(etiquetaActiva()).toBe("Todas");
    tecla("ArrowDown");
    expect(etiquetaActiva()).toBe("Andalucía");
    tecla("ArrowDown");
    expect(etiquetaActiva()).toBe("España");
    tecla("ArrowUp");
    expect(etiquetaActiva()).toBe("Andalucía");
    tecla("ArrowUp");
    expect(etiquetaActiva()).toBe("Todas");

    tecla("ArrowUp");
    expect(etiquetaActiva()).toBe("Todas");
    expect(abierto()).toBe(true);

    tecla("End");
    tecla("ArrowDown");
    expect(etiquetaActiva()).toBe("Remoto global");
    expect(abierto()).toBe(true);
  });

  it("abierto: Home y End mueven la activa a la primera y a la ultima", () => {
    hidratar("espana");
    tecla("ArrowDown");
    expect(etiquetaActiva()).toBe("España");

    tecla("Home");
    expect(etiquetaActiva()).toBe("Todas");

    tecla("End");
    expect(etiquetaActiva()).toBe("Remoto global");
    expect(abierto()).toBe(true);
  });

  it("abierto: Enter selecciona la activa y cierra", () => {
    hidratar("");
    tecla("ArrowDown");
    tecla("ArrowDown");
    expect(etiquetaActiva()).toBe("Andalucía");

    tecla("Enter");

    expect(valorOculto()).toBe("andalucia");
    expect(abierto()).toBe(false);
  });

  it("abierto: Espacio selecciona la activa y cierra", () => {
    hidratar("");
    tecla("ArrowDown");
    tecla("ArrowDown");
    tecla("ArrowDown");
    expect(etiquetaActiva()).toBe("España");

    tecla(" ");

    expect(valorOculto()).toBe("espana");
    expect(abierto()).toBe(false);
  });

  it("abierto: Escape cierra sin cambiar el valor", () => {
    hidratar("espana");
    tecla("ArrowDown");
    tecla("ArrowUp");

    tecla("Escape");

    expect(abierto()).toBe(false);
    expect(valorOculto()).toBe("espana");
  });

  it("abierto: Tab selecciona la activa, cierra y no cancela el evento", () => {
    hidratar("");
    tecla("ArrowDown");
    tecla("ArrowDown");
    expect(etiquetaActiva()).toBe("Andalucía");

    const evento = tecla("Tab");

    expect(evento.defaultPrevented).toBe(false);
    expect(valorOculto()).toBe("andalucia");
    expect(abierto()).toBe(false);
  });
});

describe("Selector hidratado: teclear letras (typeahead)", () => {
  it("cerrado: teclear letras abre la lista y activa la opcion que empieza por lo tecleado, sin distinguir mayusculas", () => {
    hidratar("");

    escribir("ESP");

    expect(abierto()).toBe(true);
    expect(etiquetaActiva()).toBe("España");
    expect(valorOculto()).toBe("");

    tecla("Enter");
    expect(valorOculto()).toBe("espana");
  });

  it.each([["andalucia"], ["andalucía"]])(
    "ignora acentos: teclear '%s' activa 'Andalucía' (con o sin tilde en lo tecleado)",
    (texto) => {
      hidratar("");

      escribir(texto);

      expect(etiquetaActiva()).toBe("Andalucía");
    },
  );

  it("con la lista abierta, teclear mueve la activa y no cambia el valor", () => {
    hidratar("");
    tecla("ArrowDown");

    escribir("e");

    expect(abierto()).toBe(true);
    expect(etiquetaActiva()).toBe("España");
    expect(valorOculto()).toBe("");
  });

  it("el buffer de letras expira a los 500 ms", () => {
    vi.useFakeTimers();
    hidratar("");

    tecla("e");
    expect(etiquetaActiva()).toBe("España");

    act(() => {
      vi.advanceTimersByTime(600);
    });
    tecla("u");

    expect(etiquetaActiva()).toBe("España");
  });

  it("dentro de 500 ms el buffer sigue acumulando letras", () => {
    vi.useFakeTimers();
    hidratar("");

    tecla("e");
    act(() => {
      vi.advanceTimersByTime(100);
    });
    tecla("u");

    expect(etiquetaActiva()).toBe("Europa");
  });
});

describe("Selector hidratado: envio del formulario", () => {
  it("tras elegir con el raton, el formulario envia el valor elegido", () => {
    const form = hidratar("espana");
    pulsar(boton());

    pulsar(opcionPorEtiqueta("Europa"));

    expect(valorFormulario(form)).toBe("europa");
  });

  it("tras elegir con el teclado, el formulario envia el valor elegido", () => {
    const form = hidratar("");
    tecla("ArrowDown");
    tecla("ArrowDown");
    tecla("Enter");

    expect(valorFormulario(form)).toBe("andalucia");
  });

  it("eligiendo la opcion vacia, el formulario envia cadena vacia", () => {
    const form = hidratar("espana");
    pulsar(boton());

    pulsar(opcionPorEtiqueta("Todas"));

    expect(valorFormulario(form)).toBe("");
  });

  it("sin cambios, el formulario envia el valor inicial", () => {
    const form = hidratar("espana");

    expect(valorFormulario(form)).toBe("espana");
  });
});

describe("Selector: nombre accesible", () => {
  it("hidratado: el listbox se llama como el campo y no como el valor del boton", () => {
    hidratar("espana");

    expect(listbox()?.getAttribute("aria-label")).toBe("Zona");
    expect(listbox()?.hasAttribute("aria-labelledby")).toBe(false);
  });

  it("sin JS: los radios van dentro de un radiogroup con el nombre del campo", () => {
    const form = montarSinJs("espana");

    const grupo = form.querySelector('[role="radiogroup"]');
    expect(grupo?.getAttribute("aria-label")).toBe("Zona");
    expect(grupo?.querySelectorAll('input[type="radio"]')).toHaveLength(OPCIONES.length);
  });
});

describe("Selector hidratado: espacio durante la busqueda tecleada", () => {
  const conEspacios: readonly OpcionSelector[] = [
    { valor: "", etiqueta: "Todas" },
    { valor: "remoto_global", etiqueta: "Remoto global" },
    { valor: "remoto_europa", etiqueta: "Remoto desde Europa" },
  ];

  it("con busqueda en curso, el espacio se anade a lo tecleado en vez de seleccionar", () => {
    hidratar("", conEspacios);

    escribir("remoto desde europa");

    expect(abierto()).toBe(true);
    expect(etiquetaActiva()).toBe("Remoto desde Europa");
    expect(valorOculto()).toBe("");
  });

  it("caducada la busqueda, el espacio vuelve a seleccionar la activa", () => {
    vi.useFakeTimers();
    hidratar("", conEspacios);
    escribir("remoto");
    act(() => {
      vi.advanceTimersByTime(600);
    });

    tecla(" ");

    expect(valorOculto()).toBe("remoto_global");
    expect(abierto()).toBe(false);
  });
});

describe("selector.module.css", () => {
  const css = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "selector.module.css"),
    "utf8",
  );
  const regla = (selector: string): string => {
    const inicio = css.indexOf(`\n${selector} {`);
    return inicio < 0 ? "" : css.slice(inicio, css.indexOf("}", inicio));
  };

  it("el disparador queda en una linea con puntos suspensivos y altura de input", () => {
    const disparador = regla(".disparador");

    expect(disparador).toMatch(/\sheight: 2\.5rem;/);
    expect(disparador).toMatch(/min-width: 0;/);
    expect(disparador).toMatch(/white-space: nowrap;/);
    expect(disparador).toMatch(/overflow: hidden;/);
    expect(disparador).toMatch(/text-overflow: ellipsis;/);
  });

  it("sin JavaScript el panel va en el flujo y, hidratado, sigue absoluto", () => {
    expect(regla("details > .panel")).toMatch(/position: static;/);
    expect(regla(".panel")).toMatch(/position: absolute;/);
  });
});
