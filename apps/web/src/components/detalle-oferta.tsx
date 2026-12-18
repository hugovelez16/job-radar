import { estadoOfertaEnum, type DetalleOferta as DatosDetalleOferta } from "@job-radar/db";
import { MAX_NOTA, separarNotas } from "../lib/ofertas/formulario";
import { clasificarPuntuacion, etiquetaEstado } from "../lib/ofertas/listado";
import styles from "./detalle-oferta.module.css";

const ESTADOS = estadoOfertaEnum.enumValues;
const ESTADOS_RAPIDOS = ["interesa", "aplicada", "descartada"] as const;

interface Props {
  oferta: DatosDetalleOferta;
  error?: string;
}

// Solo se enlaza la url original si es http o https; cualquier otro esquema se ignora.
function esUrlWeb(url: string): boolean {
  return /^https?:\/\//.test(url);
}

export function DetalleOferta({ oferta, error }: Props) {
  const { nota, cvEnviado } = separarNotas(oferta.notas);
  const puntuacion = clasificarPuntuacion(oferta.puntuacion);
  const rutaGuardado = `/api/ofertas/${oferta.id}`;

  return (
    <article className={styles.articulo}>
      <header className={styles.cabecera}>
        <div className={styles.cabeceraSuperior}>
          <div className={styles.titular}>
            <h1 className={styles.titulo}>{oferta.titulo}</h1>
            <p className={styles.empresa}>{oferta.empresa}</p>
          </div>
          <div className={styles.insignias}>
            <span className={styles.puntuacion} data-nivel={puntuacion.nivel}>
              {puntuacion.texto}
            </span>
            <span className={styles.estado} data-estado={oferta.estado}>
              {etiquetaEstado(oferta.estado)}
            </span>
          </div>
        </div>

        {oferta.desaparecida ? (
          <p className={styles.avisoDesaparecida} role="status">
            Esta oferta ya no aparece en el portal.
          </p>
        ) : null}

        <dl className={styles.metadatos}>
          <div className={styles.dato}>
            <dt>Ubicacion</dt>
            <dd>{oferta.ubicacion ?? "Sin indicar"}</dd>
          </div>
          <div className={styles.dato}>
            <dt>Sueldo</dt>
            <dd>{oferta.sueldo ?? "Sin indicar"}</dd>
          </div>
          <div className={styles.dato}>
            <dt>Primera vez vista</dt>
            <dd>{oferta.primeraVez.toISOString().slice(0, 10)}</dd>
          </div>
          <div className={styles.dato}>
            <dt>Ultima vez vista</dt>
            <dd>{oferta.ultimaVez.toISOString().slice(0, 10)}</dd>
          </div>
          <div className={styles.dato}>
            <dt>Puntuacion</dt>
            <dd>{oferta.puntuacion ?? "Sin puntuar"}</dd>
          </div>
          {oferta.motivo !== null ? (
            <div className={`${styles.dato} ${styles.motivo}`}>
              <dt>Motivo</dt>
              <dd>{oferta.motivo}</dd>
            </div>
          ) : null}
        </dl>

        {esUrlWeb(oferta.url) ? (
          <div className={styles.accionesCabecera}>
            <a
              className={styles.enlaceOriginal}
              href={oferta.url}
              rel="noopener noreferrer"
              target="_blank"
            >
              <span>Ver oferta original</span>
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                <polyline points="15 3 21 3 21 9" />
                <line x1="10" y1="14" x2="21" y2="3" />
              </svg>
            </a>
          </div>
        ) : null}
      </header>

      <div className={styles.cuerpo}>
        <section className={styles.tarjeta} aria-labelledby="descripcion-titulo">
          <h2 id="descripcion-titulo" className={styles.subtitulo}>
            Descripcion
          </h2>
          <pre className={styles.descripcion}>{oferta.texto}</pre>
        </section>

        <aside className={`${styles.tarjeta} ${styles.panelSeguimiento}`} aria-labelledby="seguimiento-titulo">
          <h2 id="seguimiento-titulo" className={styles.subtitulo}>
            Seguimiento
          </h2>

          <div className={styles.bloqueRapido}>
            <p className={styles.etiquetaBloque}>Cambio rapido de estado</p>
            <div className={styles.accionesRapidas}>
              {ESTADOS_RAPIDOS.map((estadoRapido) => (
                <form
                  key={estadoRapido}
                  className={styles.formRapido}
                  method="POST"
                  action={rutaGuardado}
                >
                  <input type="hidden" name="estado" value={estadoRapido} />
                  <input type="hidden" name="cvEnviado" value={cvEnviado} />
                  <input type="hidden" name="nota" value={nota} />
                  <button
                    type="submit"
                    className={styles.botonRapido}
                    aria-pressed={oferta.estado === estadoRapido}
                  >
                    {etiquetaEstado(estadoRapido)}
                  </button>
                </form>
              ))}
            </div>
          </div>

          <form className={styles.formulario} method="POST" action={rutaGuardado}>
            {error ? (
              <p role="alert" className={styles.alerta}>
                {error}
              </p>
            ) : null}

            <div className={styles.campo}>
              <label className={styles.etiqueta} htmlFor="estado">
                Estado
              </label>
              <select
                id="estado"
                name="estado"
                defaultValue={oferta.estado}
                className={styles.control}
              >
                {ESTADOS.map((valor) => (
                  <option key={valor} value={valor}>
                    {etiquetaEstado(valor)}
                  </option>
                ))}
              </select>
            </div>

            <div className={styles.campo}>
              <label className={styles.etiqueta} htmlFor="cvEnviado">
                Fecha de envio del CV
              </label>
              <input
                id="cvEnviado"
                name="cvEnviado"
                type="date"
                defaultValue={cvEnviado}
                className={styles.control}
              />
            </div>

            <div className={styles.campo}>
              <label className={styles.etiqueta} htmlFor="nota">
                Nota
              </label>
              <textarea
                id="nota"
                name="nota"
                maxLength={MAX_NOTA}
                defaultValue={nota}
                className={`${styles.control} ${styles.areaTexto}`}
              />
            </div>

            <button type="submit" className={styles.botonGuardar}>
              Guardar
            </button>
          </form>
        </aside>
      </div>
    </article>
  );
}
