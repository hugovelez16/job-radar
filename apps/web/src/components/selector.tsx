"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from "react";
import styles from "./selector.module.css";

export interface OpcionSelector {
  valor: string;
  etiqueta: string;
}

const ESPERA_TECLEO_MS = 500;

const sinSuscripcion = () => () => {};

function normalizar(texto: string): string {
  return texto.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

// Indice de la opcion cuya etiqueta empieza por lo tecleado, o -1. Repetir una misma letra
// recorre las opciones que empiezan por ella.
function buscarOpcion(
  opciones: readonly OpcionSelector[],
  texto: string,
  actual: number,
): number {
  const etiquetas = opciones.map((opcion) => normalizar(opcion.etiqueta));
  const directa = etiquetas.findIndex((etiqueta) => etiqueta.startsWith(texto));
  const letra = texto.charAt(0);
  if (directa >= 0 || texto.length === 1 || texto !== letra.repeat(texto.length)) {
    return directa;
  }
  for (let paso = 1; paso <= etiquetas.length; paso += 1) {
    const indice = (actual + paso) % etiquetas.length;
    if (etiquetas[indice]?.startsWith(letra)) {
      return indice;
    }
  }
  return -1;
}

export function Selector({
  id,
  name,
  etiqueta,
  opciones,
  defaultValue,
}: {
  id: string;
  name: string;
  // Texto del label del campo: nombre accesible de la lista de opciones.
  etiqueta: string;
  opciones: readonly OpcionSelector[];
  defaultValue: string;
}) {
  // false en el servidor y durante la hidratacion; true una vez hay JavaScript.
  const hidratado = useSyncExternalStore(
    sinSuscripcion,
    () => true,
    () => false,
  );
  // Como un select nativo: un valor inicial desconocido equivale a la primera opcion.
  const inicial = opciones.some((opcion) => opcion.valor === defaultValue)
    ? defaultValue
    : (opciones[0]?.valor ?? "");
  const [valor, setValor] = useState(inicial);
  const [abierto, setAbierto] = useState(false);
  const [activa, setActiva] = useState(0);
  const tecleado = useRef("");
  const temporizador = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const idLista = `${useId()}-lista`;
  const idOpcion = (indice: number) => `${idLista}-${indice}`;

  useEffect(() => () => clearTimeout(temporizador.current), []);

  useEffect(() => {
    if (abierto) {
      // jsdom no implementa scrollIntoView.
      document.getElementById(`${idLista}-${activa}`)?.scrollIntoView?.({ block: "nearest" });
    }
  }, [abierto, activa, idLista]);

  if (!hidratado) {
    return (
      <details className={styles.selector}>
        <summary id={id} className={styles.disparador}>
          {opciones.find((opcion) => opcion.valor === inicial)?.etiqueta}
        </summary>
        <div className={styles.panel} role="radiogroup" aria-label={etiqueta}>
          {opciones.map((opcion) => (
            <label key={opcion.valor} className={styles.opcion}>
              <input
                type="radio"
                name={name}
                value={opcion.valor}
                defaultChecked={opcion.valor === inicial}
              />
              {opcion.etiqueta}
            </label>
          ))}
        </div>
      </details>
    );
  }

  const seleccionada = Math.max(
    0,
    opciones.findIndex((opcion) => opcion.valor === valor),
  );
  const ultima = opciones.length - 1;

  const abrir = (indice: number) => {
    setActiva(indice);
    setAbierto(true);
  };

  const seleccionar = (indice: number) => {
    const opcion = opciones[indice];
    if (opcion) {
      setValor(opcion.valor);
    }
    setAbierto(false);
  };

  const teclear = (letra: string) => {
    clearTimeout(temporizador.current);
    temporizador.current = setTimeout(() => {
      tecleado.current = "";
    }, ESPERA_TECLEO_MS);
    tecleado.current += normalizar(letra);

    const actual = abierto ? activa : seleccionada;
    const encontrada = buscarOpcion(opciones, tecleado.current, actual);
    abrir(encontrada >= 0 ? encontrada : actual);
  };

  const alPulsarTecla = (evento: KeyboardEvent<HTMLButtonElement>) => {
    const { key } = evento;
    if (evento.ctrlKey || evento.metaKey || evento.altKey) {
      return;
    }
    // Con una busqueda en curso, el espacio forma parte de lo tecleado.
    if (key.length === 1 && (key !== " " || (abierto && tecleado.current !== ""))) {
      evento.preventDefault();
      teclear(key);
      return;
    }
    if (key === "Tab") {
      if (abierto) {
        seleccionar(activa);
      }
      return;
    }
    if (key === "Escape") {
      if (abierto) {
        evento.preventDefault();
        evento.stopPropagation();
        setAbierto(false);
      }
      return;
    }
    if (key === "Home" || key === "End") {
      evento.preventDefault();
      abrir(key === "Home" ? 0 : ultima);
      return;
    }
    if (key === "ArrowDown" || key === "ArrowUp") {
      evento.preventDefault();
      const paso = key === "ArrowDown" ? 1 : -1;
      abrir(abierto ? Math.min(ultima, Math.max(0, activa + paso)) : seleccionada);
      return;
    }
    if (key === "Enter" || key === " ") {
      // Sin preventDefault el navegador dispararia ademas el click del boton.
      evento.preventDefault();
      if (abierto) {
        seleccionar(activa);
      } else {
        abrir(seleccionada);
      }
    }
  };

  return (
    <div className={styles.selector}>
      <input type="hidden" name={name} value={valor} />
      <button
        type="button"
        id={id}
        className={styles.disparador}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={abierto}
        aria-controls={idLista}
        aria-activedescendant={abierto ? idOpcion(activa) : undefined}
        onClick={(evento) => {
          // Safari no enfoca los botones al hacer click; sin foco no habria blur que cierre.
          evento.currentTarget.focus();
          if (abierto) {
            setAbierto(false);
          } else {
            abrir(seleccionada);
          }
        }}
        onKeyDown={alPulsarTecla}
        // Firefox dispara el click de Espacio en keyup.
        onKeyUp={(evento) => {
          if (evento.key === " ") {
            evento.preventDefault();
          }
        }}
        onBlur={() => setAbierto(false)}
      >
        {opciones[seleccionada]?.etiqueta}
      </button>
      <ul
        id={idLista}
        role="listbox"
        aria-label={etiqueta}
        className={styles.panel}
        hidden={!abierto}
        onMouseDown={(evento) => evento.preventDefault()}
      >
        {opciones.map((opcion, indice) => (
          <li
            key={opcion.valor}
            id={idOpcion(indice)}
            role="option"
            aria-selected={indice === seleccionada}
            data-activa={indice === activa ? "true" : undefined}
            className={styles.opcion}
            onClick={() => seleccionar(indice)}
          >
            {opcion.etiqueta}
          </li>
        ))}
      </ul>
    </div>
  );
}
