"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  lanzarEjecucion,
  textoResultado,
  type ResultadoLanzamiento,
  type TipoEjecucion,
} from "../lib/ejecuciones/lanzar";
import styles from "./botones-ejecucion.module.css";

const INTERVALO_REFRESCO_MS = 5000;

const TEXTO_CONFIRMACION: Record<TipoEjecucion, string> = {
  puntuar_pendientes:
    "Puntuar pendientes: retoma con Claude las ofertas sin puntuar. No consulta portales y no cuenta para el cupo de pasadas.",
  pasada_completa:
    "Pasada completa: consulta todos los portales y cuenta contra el cupo de 2 pasadas al dia.",
};

export interface PropsBotonesEjecucion {
  enCurso: boolean;
  lanzar?: typeof lanzarEjecucion;
}

export function BotonesEjecucion(props: PropsBotonesEjecucion) {
  const { enCurso, lanzar = lanzarEjecucion } = props;
  const router = useRouter();
  const refrescarRef = useRef(router.refresh);
  const [confirmando, setConfirmando] = useState<TipoEjecucion | null>(null);
  const [pendiente, setPendiente] = useState(false);
  const [bloqueado, setBloqueado] = useState(false);
  const [resultado, setResultado] = useState<ResultadoLanzamiento | null>(null);
  const enVuelo = useRef(false);

  useEffect(() => {
    refrescarRef.current = router.refresh;
  });

  // Cada refresco de la pagina trae props nuevas: desbloquea los botones.
  useEffect(() => {
    setBloqueado(false);
  }, [props]);

  // Mientras hay una ejecucion en curso, repinta la lista cada 5 s.
  useEffect(() => {
    if (!enCurso) {
      return undefined;
    }
    const id = setInterval(() => {
      refrescarRef.current();
    }, INTERVALO_REFRESCO_MS);
    return () => {
      clearInterval(id);
    };
  }, [enCurso]);

  const deshabilitado = enCurso || pendiente || bloqueado;

  async function confirmar(): Promise<void> {
    if (confirmando === null || enVuelo.current) {
      return;
    }
    enVuelo.current = true;
    setPendiente(true);
    const tipo = confirmando;
    let respuesta: ResultadoLanzamiento;
    try {
      respuesta = await lanzar(tipo);
    } catch {
      respuesta = { resultado: "error" };
    }
    enVuelo.current = false;
    setPendiente(false);
    setConfirmando(null);
    setResultado(respuesta);
    if (respuesta.resultado === "lanzada" || respuesta.resultado === "en_curso") {
      setBloqueado(true);
    }
    refrescarRef.current();
  }

  return (
    <section className={styles.contenedor} aria-label="Lanzar ejecuciones">
      <div className={styles.acciones}>
        <button
          type="button"
          className={styles.botonSecundario}
          disabled={deshabilitado}
          onClick={() => {
            setConfirmando("puntuar_pendientes");
          }}
        >
          Puntuar pendientes
        </button>
        <button
          type="button"
          className={styles.botonSecundario}
          disabled={deshabilitado}
          onClick={() => {
            setConfirmando("pasada_completa");
          }}
        >
          Pasada completa
        </button>
      </div>
      {enCurso ? <p className={styles.texto}>Hay una ejecucion en curso.</p> : null}
      {confirmando !== null ? (
        <div className={styles.confirmacion}>
          <p className={styles.texto}>{TEXTO_CONFIRMACION[confirmando]}</p>
          <div className={styles.acciones}>
            <button
              type="button"
              className={styles.boton}
              disabled={pendiente}
              onClick={() => {
                void confirmar();
              }}
            >
              Confirmar
            </button>
            <button
              type="button"
              className={styles.botonSecundario}
              disabled={pendiente}
              onClick={() => {
                setConfirmando(null);
              }}
            >
              Cancelar
            </button>
          </div>
        </div>
      ) : null}
      <p className={styles.texto} role="status">
        {resultado === null ? "" : textoResultado(resultado)}
      </p>
    </section>
  );
}
