"use client";

import {
  type FormEvent,
  type KeyboardEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import styles from "./chat-asistente.module.css";

export const TEXTO_VACIO = "Todavia no hay mensajes. Pregunta por tus ofertas y puntuaciones.";
export const AVISO_MODELO =
  "Las respuestas las genera un modelo de lenguaje a partir de tus datos y puede equivocarse. Comprueba la informacion importante en la oferta.";
export const MENSAJE_ERROR_ASISTENTE =
  "El asistente no pudo responder. Vuelve a intentarlo en unos minutos.";
export const MENSAJE_SESION_CADUCADA =
  "La conversacion ha caducado. Se iniciara una nueva con tu siguiente mensaje.";
export const TEXTO_ESCRIBIENDO = "El asistente esta escribiendo";

export const EJEMPLOS_PREGUNTA: readonly string[] = [
  "Cuantas ofertas nuevas hay esta semana",
  "Explica la puntuacion de la oferta 1",
  "Que ofertas en remoto tienen mejor puntuacion",
];

export const MENSAJES_TOPE = {
  tope_sesion: "Has llegado al limite de mensajes de esta conversacion. Empieza una nueva.",
  tope_dia: "Has llegado al limite de mensajes de hoy. Vuelve a intentarlo manana.",
  tope_global: "El asistente ha alcanzado su limite de uso. Vuelve a intentarlo mas tarde.",
  ocupado: "El asistente esta atendiendo otra peticion. Espera unos segundos y reintenta.",
} as const;

type RazonTope = keyof typeof MENSAJES_TOPE;

const LONGITUD_MAXIMA = 2000;
const UMBRAL_FONDO_PX = 40;
const RUTA_ESTADO = "/api/asistente/estado";
const RUTA_MENSAJES = "/api/asistente/mensajes";

const FORMATEADOR_HORA_MADRID = new Intl.DateTimeFormat("es-ES", {
  timeZone: "Europe/Madrid",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

export function formatearHoraMadrid(fecha: Date): string {
  return FORMATEADOR_HORA_MADRID.format(fecha);
}

export interface MensajeTextoHilo {
  id: number;
  tipo: "mensaje";
  autor: "propietario" | "asistente";
  texto: string;
  creadoEn: Date;
}

export interface ErrorSistemaHilo {
  id: number;
  tipo: "error";
  texto: string;
  creadoEn: Date;
  reintentable: boolean;
  textoOriginal?: string;
}

// Clase de la accion propuesta (campo `tipo` de la respuesta de mensajes).
export type ClaseAccion = "cambiar_estado" | "recalcular_puntuacion";

export interface PropuestaHilo {
  id: number;
  tipo: "propuesta";
  clase: ClaseAccion;
  propuestaId: string;
  sesionId: string;
  tarjeta: string;
  motivo: string;
  creadoEn: Date;
  enviando: boolean;
  // Texto final que sustituye a los botones; null mientras la propuesta sigue pendiente.
  resultado: string | null;
  // Texto del ultimo intento fallido (genericos): los botones siguen disponibles.
  errorAccion: string | null;
}

export type ElementoHilo = MensajeTextoHilo | ErrorSistemaHilo | PropuestaHilo;

export const TEXTOS_ACCION = {
  etiquetaMotivo: "Motivo segun el asistente:",
  ejecutada: "Estado cambiado.",
  recalculada: "Puntuacion recalculada",
  topeRecalculo: "Se alcanzo el limite diario de uso: la propuesta sigue pendiente.",
  cancelada: "Propuesta cancelada.",
  noPendiente: "Esta propuesta ya estaba resuelta.",
  obsoleta: "La oferta cambio desde la propuesta: no se aplico.",
  caducada: "La propuesta caduco (15 minutos): pidela de nuevo.",
  noEncontrada: "No se encontro la propuesta.",
  errorGenerico: "No se pudo completar la accion. Vuelve a intentarlo.",
} as const;

type AccionPropuesta = "confirmar" | "cancelar";

const RUTA_ACCIONES = "/api/asistente/acciones";

interface DatosPropuesta {
  id: string;
  clase: ClaseAccion;
  tarjeta: string;
  motivo: string;
}

function leerPropuestas(cuerpo: unknown): DatosPropuesta[] {
  if (!Array.isArray(cuerpo)) {
    return [];
  }
  const resultado: DatosPropuesta[] = [];
  for (const candidata of cuerpo as unknown[]) {
    if (typeof candidata !== "object" || candidata === null) {
      continue;
    }
    const { id, tipo, tarjeta, motivo } = candidata as Record<string, unknown>;
    if (
      typeof id === "string" &&
      (tipo === "cambiar_estado" || tipo === "recalcular_puntuacion") &&
      typeof tarjeta === "string" &&
      typeof motivo === "string"
    ) {
      resultado.push({ id, clase: tipo, tarjeta, motivo });
    }
  }
  return resultado;
}

function datosDe(cuerpo: unknown): Record<string, unknown> {
  return typeof cuerpo === "object" && cuerpo !== null ? (cuerpo as Record<string, unknown>) : {};
}

// Traduce la respuesta de confirmar/cancelar al texto final; null si es un error reintentable.
function textoResultadoAccion(
  estado: number,
  cuerpo: unknown,
  accion: AccionPropuesta,
  clase: ClaseAccion,
): string | null {
  const codigo = datosDe(cuerpo).error;
  if (estado === 200) {
    if (accion === "cancelar") {
      return TEXTOS_ACCION.cancelada;
    }
    if (clase === "recalcular_puntuacion") {
      const resultado = datosDe(cuerpo).resultado;
      return typeof resultado === "string"
        ? `${TEXTOS_ACCION.recalculada}: ${resultado}.`
        : TEXTOS_ACCION.recalculada;
    }
    return TEXTOS_ACCION.ejecutada;
  }
  if (estado === 409 && codigo === "no_pendiente") {
    return TEXTOS_ACCION.noPendiente;
  }
  if (estado === 409 && codigo === "obsoleta") {
    return TEXTOS_ACCION.obsoleta;
  }
  if (estado === 410) {
    return TEXTOS_ACCION.caducada;
  }
  if (estado === 404) {
    return TEXTOS_ACCION.noEncontrada;
  }
  return null;
}

interface Contadores {
  sesion: number;
  dia: number;
}

function esRazonTope(valor: unknown): valor is RazonTope {
  return typeof valor === "string" && Object.hasOwn(MENSAJES_TOPE, valor);
}

function leerContadores(cuerpo: unknown): Contadores | null {
  if (typeof cuerpo !== "object" || cuerpo === null) {
    return null;
  }
  const { mensajesRestantesSesion, mensajesRestantesDia } = cuerpo as Record<string, unknown>;
  if (typeof mensajesRestantesSesion !== "number" || typeof mensajesRestantesDia !== "number") {
    return null;
  }
  return { sesion: mensajesRestantesSesion, dia: mensajesRestantesDia };
}

async function pedirJson(respuesta: Response): Promise<unknown> {
  try {
    return await respuesta.json();
  } catch {
    return null;
  }
}

export function ChatAsistente() {
  const [elementos, setElementos] = useState<ElementoHilo[]>([]);
  const [texto, setTexto] = useState("");
  const [sesionId, setSesionId] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [contadores, setContadores] = useState<Contadores | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [tope, setTope] = useState<RazonTope | null>(null);
  const [mostrarIrAlFinal, setMostrarIrAlFinal] = useState(false);

  const siguienteId = useRef(1);
  const refConversacion = useRef<HTMLDivElement | null>(null);
  const refEntrada = useRef<HTMLTextAreaElement | null>(null);
  const estabaAbajoRef = useRef(true);
  const accionesEnCurso = useRef(new Set<number>());

  const cargarEstado = useCallback(async (sesion: string | null): Promise<void> => {
    try {
      const url = sesion === null ? RUTA_ESTADO : `${RUTA_ESTADO}?sesion=${sesion}`;
      const respuesta = await fetch(url);
      if (!respuesta.ok) {
        return;
      }
      const leidos = leerContadores(await pedirJson(respuesta));
      if (leidos !== null) {
        setContadores(leidos);
      }
    } catch {
      // El contador es informativo: un fallo aqui no bloquea el chat.
    }
  }, []);

  useEffect(() => {
    void cargarEstado(null);
  }, [cargarEstado]);

  useEffect(() => {
    const el = refConversacion.current;
    if (!el || !estabaAbajoRef.current) {
      return;
    }
    el.scrollTop = el.scrollHeight;
  }, [elementos, enviando]);

  function alDesplazar(): void {
    const el = refConversacion.current;
    if (!el) {
      return;
    }
    const distanciaAlFondo = el.scrollHeight - el.scrollTop - el.clientHeight;
    const abajo = distanciaAlFondo <= UMBRAL_FONDO_PX;
    estabaAbajoRef.current = abajo;
    setMostrarIrAlFinal(!abajo);
  }

  function irAlUltimoMensaje(): void {
    const el = refConversacion.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
    estabaAbajoRef.current = true;
    setMostrarIrAlFinal(false);
  }

  function nuevoId(): number {
    const id = siguienteId.current;
    siguienteId.current += 1;
    return id;
  }

  function anadirMensaje(autor: MensajeTextoHilo["autor"], contenido: string): void {
    setElementos((previos) => [
      ...previos,
      { id: nuevoId(), tipo: "mensaje", autor, texto: contenido, creadoEn: new Date() },
    ]);
  }

  function anadirPropuestas(sesion: string, propuestas: DatosPropuesta[]): void {
    if (propuestas.length === 0) {
      return;
    }
    setElementos((previos) => [
      ...previos,
      ...propuestas.map(
        (p): PropuestaHilo => ({
          id: nuevoId(),
          tipo: "propuesta",
          clase: p.clase,
          propuestaId: p.id,
          sesionId: sesion,
          tarjeta: p.tarjeta,
          motivo: p.motivo,
          creadoEn: new Date(),
          enviando: false,
          resultado: null,
          errorAccion: null,
        }),
      ),
    ]);
  }

  function actualizarPropuesta(idElemento: number, cambios: Partial<PropuestaHilo>): void {
    setElementos((previos) =>
      previos.map((el) => (el.tipo === "propuesta" && el.id === idElemento ? { ...el, ...cambios } : el)),
    );
  }

  async function resolverPropuesta(propuesta: PropuestaHilo, accion: AccionPropuesta): Promise<void> {
    // La referencia sincrona evita dos peticiones con una doble pulsacion antes de que React repinte.
    if (propuesta.resultado !== null || accionesEnCurso.current.has(propuesta.id)) {
      return;
    }
    accionesEnCurso.current.add(propuesta.id);
    actualizarPropuesta(propuesta.id, { enviando: true, errorAccion: null });
    let resultado: string | null;
    let topeAlcanzado = false;
    try {
      const respuesta = await fetch(
        `${RUTA_ACCIONES}/${encodeURIComponent(propuesta.propuestaId)}/${accion}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sesionId: propuesta.sesionId }),
        },
      );
      const cuerpo = await pedirJson(respuesta);
      // El recalculo queda pendiente con el tope diario agotado: los botones siguen.
      topeAlcanzado = respuesta.status === 429 && datosDe(cuerpo).error === "tope_global";
      resultado = topeAlcanzado
        ? null
        : textoResultadoAccion(respuesta.status, cuerpo, accion, propuesta.clase);
    } catch {
      resultado = null;
    } finally {
      accionesEnCurso.current.delete(propuesta.id);
    }
    if (topeAlcanzado) {
      actualizarPropuesta(propuesta.id, { enviando: false, errorAccion: TEXTOS_ACCION.topeRecalculo });
    } else if (resultado === null) {
      actualizarPropuesta(propuesta.id, { enviando: false, errorAccion: TEXTOS_ACCION.errorGenerico });
    } else {
      actualizarPropuesta(propuesta.id, { enviando: false, resultado, errorAccion: null });
    }
  }

  function anadirError(contenido: string, textoOriginal: string): void {
    setElementos((previos) => [
      ...previos,
      {
        id: nuevoId(),
        tipo: "error",
        texto: contenido,
        creadoEn: new Date(),
        reintentable: true,
        textoOriginal,
      },
    ]);
  }

  function nuevaConversacion(): void {
    setElementos([]);
    setSesionId(null);
    setAviso(null);
    setTope(null);
    estabaAbajoRef.current = true;
    setMostrarIrAlFinal(false);
    void cargarEstado(null);
  }

  async function enviarTexto(
    limpio: string,
    opciones: { agregarMensaje: boolean },
  ): Promise<void> {
    if (limpio === "" || enviando || tope === "tope_dia" || tope === "tope_global") {
      return;
    }
    setEnviando(true);
    setAviso(null);
    setTope(null);

    if (opciones.agregarMensaje) {
      anadirMensaje("propietario", limpio);
    }

    let sesionParaEnvio = sesionId;
    try {
      const respuesta = await fetch(RUTA_MENSAJES, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sesionId: sesionParaEnvio, texto: limpio }),
      });
      const cuerpo = (await pedirJson(respuesta)) as Record<string, unknown> | null;
      if (
        respuesta.ok &&
        cuerpo !== null &&
        typeof cuerpo.respuesta === "string" &&
        typeof cuerpo.sesionId === "string"
      ) {
        anadirMensaje("asistente", cuerpo.respuesta);
        anadirPropuestas(cuerpo.sesionId, leerPropuestas(cuerpo.propuestas));
        setSesionId(cuerpo.sesionId);
        await cargarEstado(cuerpo.sesionId);
      } else if (respuesta.status === 429 && esRazonTope(cuerpo?.razon)) {
        if (cuerpo.razon === "ocupado") {
          anadirError(MENSAJES_TOPE.ocupado, limpio);
        } else {
          setTope(cuerpo.razon);
          setAviso(MENSAJES_TOPE[cuerpo.razon]);
        }
      } else if (respuesta.status === 410) {
        sesionParaEnvio = null;
        setSesionId(null);
        anadirError(MENSAJE_SESION_CADUCADA, limpio);
      } else {
        anadirError(MENSAJE_ERROR_ASISTENTE, limpio);
      }
    } catch {
      anadirError(MENSAJE_ERROR_ASISTENTE, limpio);
    } finally {
      setEnviando(false);
    }
  }

  async function enviar(): Promise<void> {
    const limpio = texto.trim();
    if (limpio === "" || enviando || tope === "tope_dia" || tope === "tope_global") {
      return;
    }
    setElementos((previos) =>
      previos.map((el) => (el.tipo === "error" && el.reintentable ? { ...el, reintentable: false } : el)),
    );
    setTexto("");
    await enviarTexto(limpio, { agregarMensaje: true });
  }

  async function reintentar(idError: number, textoOriginal: string): Promise<void> {
    if (textoOriginal.trim() === "" || enviando || tope === "tope_dia" || tope === "tope_global") {
      return;
    }
    setElementos((previos) => previos.filter((el) => el.id !== idError));
    await enviarTexto(textoOriginal, { agregarMensaje: false });
  }

  function seleccionarEjemplo(ejemplo: string): void {
    setTexto(ejemplo);
    refEntrada.current?.focus();
  }

  function alEnviar(evento: FormEvent<HTMLFormElement>): void {
    evento.preventDefault();
    void enviar();
  }

  function alPulsarTecla(evento: KeyboardEvent<HTMLTextAreaElement>): void {
    if (
      evento.key === "Enter" &&
      !evento.shiftKey &&
      !evento.nativeEvent.isComposing &&
      evento.keyCode !== 229
    ) {
      evento.preventDefault();
      void enviar();
    }
  }

  const bloqueado = tope === "tope_dia" || tope === "tope_global" || tope === "tope_sesion";
  const sinTexto = texto.trim() === "";

  function renderizarElementoHilo(elemento: ElementoHilo, indice: number): React.ReactNode {
    const anterior = indice > 0 ? elementos[indice - 1] : undefined;
    const mismoEmisor =
      anterior?.tipo === "mensaje" &&
      elemento.tipo === "mensaje" &&
      anterior.autor === elemento.autor;
    const claseSeparacion =
      indice === 0 ? "" : mismoEmisor ? styles.mismoEmisor : styles.nuevoTurno;

    switch (elemento.tipo) {
      case "mensaje": {
        const esPropio = elemento.autor === "propietario";
        const claseFila = `${styles.fila} ${esPropio ? styles.filaPropio : styles.filaAsistente} ${claseSeparacion}`.trim();
        const claseBurbuja = `${styles.burbuja} ${esPropio ? styles.burbujaPropio : styles.burbujaAsistente}`;
        return (
          <li
            key={elemento.id}
            data-tipo="mensaje"
            data-autor={elemento.autor}
            data-mismo-emisor={mismoEmisor ? "true" : "false"}
            className={claseFila}
          >
            <div className={claseBurbuja}>
              <span className={styles.soloLector}>{esPropio ? "Tu: " : "Asistente: "}</span>
              <p className={styles.texto}>{elemento.texto}</p>
            </div>
            <time className={styles.hora} dateTime={elemento.creadoEn.toISOString()}>
              {formatearHoraMadrid(elemento.creadoEn)}
            </time>
          </li>
        );
      }
      case "propuesta": {
        const claseFila = `${styles.fila} ${styles.filaAsistente} ${claseSeparacion}`.trim();
        return (
          <li
            key={elemento.id}
            data-tipo="propuesta"
            data-mismo-emisor="false"
            className={claseFila}
          >
            <div className={styles.tarjeta}>
              <span className={styles.soloLector}>Propuesta del asistente: </span>
              <p className={styles.tarjetaTexto}>{elemento.tarjeta}</p>
              <p className={styles.tarjetaMotivo}>
                {TEXTOS_ACCION.etiquetaMotivo} {elemento.motivo}
              </p>
              {elemento.resultado !== null ? (
                <p className={styles.tarjetaResultado} role="status">
                  {elemento.resultado}
                </p>
              ) : (
                <>
                  {elemento.errorAccion !== null ? (
                    <p className={styles.tarjetaError} role="alert">
                      {elemento.errorAccion}
                    </p>
                  ) : null}
                  <div className={styles.tarjetaAcciones}>
                    <button
                      type="button"
                      className={styles.boton}
                      disabled={elemento.enviando}
                      onClick={() => void resolverPropuesta(elemento, "confirmar")}
                    >
                      Confirmar
                    </button>
                    <button
                      type="button"
                      className={styles.botonSecundario}
                      disabled={elemento.enviando}
                      onClick={() => void resolverPropuesta(elemento, "cancelar")}
                    >
                      Cancelar
                    </button>
                  </div>
                </>
              )}
            </div>
          </li>
        );
      }
      case "error": {
        const claseFila = `${styles.fila} ${styles.filaSistema} ${claseSeparacion}`.trim();
        return (
          <li
            key={elemento.id}
            data-tipo="error"
            data-mismo-emisor="false"
            className={claseFila}
          >
            <div className={styles.burbujaSistema} role="alert">
              <p className={styles.textoSistema}>{elemento.texto}</p>
              {elemento.reintentable ? (
                <button
                  type="button"
                  className={styles.botonReintentar}
                  onClick={() => void reintentar(elemento.id, elemento.textoOriginal ?? "")}
                  disabled={enviando || bloqueado}
                >
                  Reintentar
                </button>
              ) : null}
            </div>
          </li>
        );
      }
    }
  }

  return (
    <section className={styles.pagina} aria-labelledby="titulo-asistente">
      <header className={styles.cabecera}>
        <div className={styles.cabeceraSuperior}>
          <h1 id="titulo-asistente" className={styles.titulo}>
            Asistente
          </h1>
          <a className={styles.enlaceHistorial} href="/asistente/acciones">
            Historial de acciones
          </a>
          <p className={styles.contadores} aria-live="polite">
            {contadores === null ? (
              "Mensajes restantes: -"
            ) : (
              <>
                Mensajes restantes: <span className={styles.cifra}>{contadores.sesion}</span> sesion,{" "}
                <span className={styles.cifra}>{contadores.dia}</span> hoy
              </>
            )}
          </p>
        </div>
        <p className={styles.aviso}>{AVISO_MODELO}</p>
      </header>

      <div className={styles.zonaHilo}>
        <div
          ref={refConversacion}
          className={styles.conversacion}
          onScroll={alDesplazar}
        >
          {elementos.length === 0 && !enviando ? (
            <div className={styles.vacio}>
              <p className={styles.textoVacio}>{TEXTO_VACIO}</p>
              <div className={styles.ejemplos} role="group" aria-label="Ejemplos de preguntas">
                {EJEMPLOS_PREGUNTA.map((ejemplo) => (
                  <button
                    key={ejemplo}
                    type="button"
                    className={styles.ejemplo}
                    onClick={() => seleccionarEjemplo(ejemplo)}
                  >
                    {ejemplo}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          <ul
            className={
              elementos.length === 0 && !enviando
                ? `${styles.lista} ${styles.listaVacia}`
                : styles.lista
            }
            role="log"
            aria-live="polite"
            aria-label="Conversacion"
          >
            {elementos.map((elemento, indice) => renderizarElementoHilo(elemento, indice))}
            {enviando ? (
              <li
                data-tipo="escribiendo"
                data-autor="asistente"
                className={`${styles.fila} ${styles.filaAsistente} ${elementos.length > 0 ? styles.nuevoTurno : ""}`.trim()}
              >
                <div className={`${styles.burbuja} ${styles.burbujaAsistente} ${styles.burbujaEscribiendo}`}>
                  <span className={styles.puntos} aria-hidden="true">
                    <span className={styles.punto} />
                    <span className={styles.punto} />
                    <span className={styles.punto} />
                  </span>
                  <span className={styles.textoEscribiendo}>{TEXTO_ESCRIBIENDO}</span>
                </div>
              </li>
            ) : null}
          </ul>
        </div>

        {mostrarIrAlFinal ? (
          <button
            type="button"
            className={styles.botonIrAlFinal}
            onClick={irAlUltimoMensaje}
          >
            Ir al ultimo mensaje
          </button>
        ) : null}
      </div>

      {aviso !== null ? (
        <div className={styles.alerta} role="alert">
          <p>{aviso}</p>
          {tope === "tope_sesion" ? (
            <button type="button" className={styles.botonSecundario} onClick={nuevaConversacion}>
              Nueva conversacion
            </button>
          ) : null}
        </div>
      ) : null}

      <form className={styles.formulario} onSubmit={alEnviar}>
        <label className={styles.soloLector} htmlFor="mensaje-asistente">
          Mensaje
        </label>
        <textarea
          ref={refEntrada}
          id="mensaje-asistente"
          aria-label="Mensaje"
          className={styles.entrada}
          rows={2}
          maxLength={LONGITUD_MAXIMA}
          placeholder="Escribe tu pregunta sobre ofertas o puntuaciones..."
          value={texto}
          onChange={(evento) => setTexto(evento.target.value)}
          onKeyDown={alPulsarTecla}
        />
        <div className={styles.pieFormulario}>
          <span className={styles.longitud}>
            {texto.length}/{LONGITUD_MAXIMA}
          </span>
          <button type="submit" className={styles.boton} disabled={sinTexto || enviando || bloqueado}>
            Enviar
          </button>
        </div>
      </form>
    </section>
  );
}
