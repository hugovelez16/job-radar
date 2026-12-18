"use client";

import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import styles from "./formulario-acceso.module.css";

export const MENSAJE_CODIGO_INCOMPLETO = "Introduce los 6 digitos del codigo.";
export const MENSAJE_CODIGO_INVALIDO = "Codigo no valido";
export const MENSAJE_DEMASIADOS_INTENTOS =
  "Demasiados intentos. Espera unos minutos antes de volver a intentarlo.";
export const MENSAJE_ERROR_RED =
  "No se pudo conectar con el servidor. Comprueba tu conexion e intentalo de nuevo.";
export const MENSAJE_ERROR_SERVIDOR = "No se pudo comprobar el codigo. Intentalo de nuevo.";

export function limpiarCodigo(valor: string): string {
  return valor.replace(/\D/g, "").slice(0, 6);
}

async function extraerMensajeError(respuesta: Response): Promise<string> {
  try {
    const cuerpo: unknown = await respuesta.json();
    const error = (cuerpo as { error?: unknown } | null)?.error;
    if (typeof error === "string" && error.trim().length > 0) {
      return error;
    }
  } catch {
    // Respuesta sin JSON valido: se usa el mensaje por codigo de estado.
  }

  if (respuesta.status === 429) {
    return MENSAJE_DEMASIADOS_INTENTOS;
  }
  if (respuesta.status === 401) {
    return MENSAJE_CODIGO_INVALIDO;
  }
  return MENSAJE_ERROR_SERVIDOR;
}

export interface PropsFormularioAcceso {
  errorInicial?: string;
  alAutenticar?: () => void;
  enviarPeticion?: typeof fetch;
}

export function FormularioAcceso({
  errorInicial,
  alAutenticar,
  enviarPeticion,
}: PropsFormularioAcceso) {
  const [codigo, setCodigo] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(errorInicial ?? null);
  const enviandoRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  function enfocarEntrada(): void {
    inputRef.current?.focus();
    inputRef.current?.select();
  }

  async function enviarCodigo(valor: string): Promise<void> {
    if (enviandoRef.current) {
      return;
    }

    enviandoRef.current = true;
    setEnviando(true);
    setError(null);

    try {
      const fetchFn = enviarPeticion ?? fetch;
      const respuesta = await fetchFn("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ codigo: valor }),
        credentials: "same-origin",
        redirect: "manual",
      });

      const esRedireccionOpaca = respuesta.type === "opaqueredirect";
      const destino = respuesta.headers.get("location");
      const esRedireccionLogin = destino !== null && destino.includes("/login");
      const esExito =
        !esRedireccionLogin &&
        (esRedireccionOpaca ||
          respuesta.ok ||
          (respuesta.status >= 300 && respuesta.status < 400));

      if (esExito) {
        if (alAutenticar) {
          alAutenticar();
        } else {
          window.location.assign("/ofertas");
        }
        return;
      }

      const mensaje = await extraerMensajeError(respuesta);
      enviandoRef.current = false;
      setEnviando(false);
      setError(mensaje);
      enfocarEntrada();
    } catch {
      enviandoRef.current = false;
      setEnviando(false);
      setError(MENSAJE_ERROR_RED);
      enfocarEntrada();
    }
  }

  function manejarCambio(evento: ChangeEvent<HTMLInputElement>): void {
    const limpio = limpiarCodigo(evento.target.value);
    if (limpio !== codigo) {
      setCodigo(limpio);
      if (error !== null) {
        setError(null);
      }
    }
    if (limpio.length === 6 && limpio !== codigo && !enviandoRef.current) {
      void enviarCodigo(limpio);
    }
  }

  function manejarEnvio(evento: FormEvent<HTMLFormElement>): void {
    evento.preventDefault();
    if (enviandoRef.current) {
      return;
    }
    if (codigo.length !== 6) {
      setError(MENSAJE_CODIGO_INCOMPLETO);
      enfocarEntrada();
      return;
    }
    void enviarCodigo(codigo);
  }

  return (
    <form className={styles.formulario} method="POST" action="/api/login" onSubmit={manejarEnvio}>
      <div className={styles.campo}>
        <label className={styles.etiqueta} htmlFor="codigo">
          Codigo de verificacion
        </label>
        <input
          ref={inputRef}
          id="codigo"
          name="codigo"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          placeholder="000000"
          value={codigo}
          onChange={manejarCambio}
          aria-invalid={error ? "true" : undefined}
          aria-describedby={error ? "codigo-ayuda codigo-error" : "codigo-ayuda"}
          className={styles.entrada}
          required
          autoFocus
        />
        <p id="codigo-ayuda" className={styles.ayuda}>
          Se enviara automaticamente al completar los 6 digitos.
        </p>
      </div>

      <div className={styles.regionEstado} aria-live="polite" aria-atomic="true">
        {error ? (
          <p id="codigo-error" role="alert" className={styles.alerta}>
            <svg
              className={styles.alertaIcono}
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="8" x2="12" y2="12" />
              <line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
            <span>{error}</span>
          </p>
        ) : null}
      </div>

      <button
        type="submit"
        className={styles.boton}
        disabled={enviando}
        aria-busy={enviando || undefined}
      >
        {enviando ? (
          <>
            <svg
              data-testid="indicador-carga"
              className={styles.indicador}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M21 12a9 9 0 1 1-6.219-8.56" />
            </svg>
            <span>Comprobando...</span>
          </>
        ) : (
          "Entrar"
        )}
      </button>
    </form>
  );
}
