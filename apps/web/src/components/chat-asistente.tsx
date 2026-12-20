"use client";

import { type FormEvent, type KeyboardEvent, useCallback, useEffect, useRef, useState } from "react";
import styles from "./chat-asistente.module.css";

export const TEXTO_VACIO = "Todavia no hay mensajes. Pregunta por tus ofertas y puntuaciones.";
export const AVISO_MODELO =
  "Las respuestas las genera un modelo de lenguaje a partir de tus datos y puede equivocarse. Comprueba la informacion importante en la oferta.";
export const MENSAJE_ERROR_ASISTENTE =
  "El asistente no pudo responder. Vuelve a intentarlo en unos minutos.";
export const MENSAJE_SESION_CADUCADA =
  "La conversacion ha caducado. Se iniciara una nueva con tu siguiente mensaje.";

export const MENSAJES_TOPE = {
  tope_sesion: "Has llegado al limite de mensajes de esta conversacion. Empieza una nueva.",
  tope_dia: "Has llegado al limite de mensajes de hoy. Vuelve a intentarlo manana.",
  tope_global: "El asistente ha alcanzado su limite de uso. Vuelve a intentarlo mas tarde.",
  ocupado: "El asistente esta atendiendo otra peticion. Espera unos segundos y reintenta.",
} as const;

type RazonTope = keyof typeof MENSAJES_TOPE;

const LONGITUD_MAXIMA = 2000;
const RUTA_ESTADO = "/api/asistente/estado";
const RUTA_MENSAJES = "/api/asistente/mensajes";

interface Mensaje {
  id: number;
  autor: "propietario" | "asistente";
  texto: string;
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
  const [mensajes, setMensajes] = useState<Mensaje[]>([]);
  const [texto, setTexto] = useState("");
  const [sesionId, setSesionId] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [contadores, setContadores] = useState<Contadores | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [tope, setTope] = useState<RazonTope | null>(null);
  const siguienteId = useRef(1);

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

  function anadir(autor: Mensaje["autor"], contenido: string): void {
    const id = siguienteId.current;
    siguienteId.current += 1;
    setMensajes((previos) => [...previos, { id, autor, texto: contenido }]);
  }

  function nuevaConversacion(): void {
    setMensajes([]);
    setSesionId(null);
    setAviso(null);
    setTope(null);
    void cargarEstado(null);
  }

  async function enviar(): Promise<void> {
    const limpio = texto.trim();
    if (limpio === "" || enviando || tope === "tope_dia" || tope === "tope_global") {
      return;
    }
    setEnviando(true);
    setAviso(null);
    setTope(null);
    anadir("propietario", limpio);
    setTexto("");
    try {
      const respuesta = await fetch(RUTA_MENSAJES, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sesionId, texto: limpio }),
      });
      const cuerpo = (await pedirJson(respuesta)) as Record<string, unknown> | null;
      if (respuesta.ok && cuerpo !== null && typeof cuerpo.respuesta === "string" && typeof cuerpo.sesionId === "string") {
        anadir("asistente", cuerpo.respuesta);
        setSesionId(cuerpo.sesionId);
        await cargarEstado(cuerpo.sesionId);
      } else if (respuesta.status === 429 && esRazonTope(cuerpo?.razon)) {
        setTope(cuerpo.razon);
        setAviso(MENSAJES_TOPE[cuerpo.razon]);
        setTexto(limpio);
      } else if (respuesta.status === 410) {
        setSesionId(null);
        setAviso(MENSAJE_SESION_CADUCADA);
        setTexto(limpio);
      } else {
        setAviso(MENSAJE_ERROR_ASISTENTE);
        setTexto(limpio);
      }
    } catch {
      setAviso(MENSAJE_ERROR_ASISTENTE);
      setTexto(limpio);
    } finally {
      setEnviando(false);
    }
  }

  function alEnviar(evento: FormEvent<HTMLFormElement>): void {
    evento.preventDefault();
    void enviar();
  }

  function alPulsarTecla(evento: KeyboardEvent<HTMLTextAreaElement>): void {
    if (evento.key === "Enter" && !evento.shiftKey && !evento.nativeEvent.isComposing) {
      evento.preventDefault();
      void enviar();
    }
  }

  const bloqueado = tope === "tope_dia" || tope === "tope_global" || tope === "tope_sesion";
  const sinTexto = texto.trim() === "";

  return (
    <section className={styles.pagina} aria-labelledby="titulo-asistente">
      <div className={styles.cabeceraPagina}>
        <h1 id="titulo-asistente" className={styles.titulo}>
          Asistente
        </h1>
        <p className={styles.contadores} aria-live="polite">
          {contadores === null ? (
            "Mensajes restantes: -"
          ) : (
            <>
              Mensajes restantes: <span className={styles.cifra}>{contadores.sesion}</span> en esta
              conversacion, <span className={styles.cifra}>{contadores.dia}</span> hoy
            </>
          )}
        </p>
      </div>

      <p className={styles.aviso}>{AVISO_MODELO}</p>

      <div className={styles.conversacion} aria-live="polite" aria-label="Conversacion">
        {mensajes.length === 0 ? (
          <p className={styles.vacio}>{TEXTO_VACIO}</p>
        ) : (
          <ul className={styles.lista}>
            {mensajes.map((mensaje) => (
              <li
                key={mensaje.id}
                className={
                  mensaje.autor === "propietario"
                    ? `${styles.mensaje} ${styles.mensajePropio}`
                    : `${styles.mensaje} ${styles.mensajeAsistente}`
                }
              >
                <span className={styles.autor}>
                  {mensaje.autor === "propietario" ? "Tu" : "Asistente"}
                </span>
                <p className={styles.texto}>{mensaje.texto}</p>
              </li>
            ))}
          </ul>
        )}
        {enviando ? <p className={styles.pensando}>El asistente esta respondiendo...</p> : null}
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
        <label className={styles.etiqueta} htmlFor="mensaje-asistente">
          Mensaje
        </label>
        <textarea
          id="mensaje-asistente"
          aria-label="Mensaje"
          className={styles.entrada}
          rows={3}
          maxLength={LONGITUD_MAXIMA}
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
