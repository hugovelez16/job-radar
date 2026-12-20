import {
  type SeccionNovedades,
  trocearReferencias,
  urlReferencia,
} from "../lib/novedades/changelog";
import type { VersionDesplegada } from "../lib/novedades/version";
import styles from "./novedades.module.css";

interface Props {
  secciones: SeccionNovedades[];
  version: VersionDesplegada;
}

const FORMATEADOR_FECHA_BUILD = new Intl.DateTimeFormat("es-ES", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Europe/Madrid",
});

function textoFechaBuild(fecha: string | null): string {
  if (fecha === null) {
    return "No disponible";
  }
  return FORMATEADOR_FECHA_BUILD.format(new Date(fecha));
}

export function Novedades({ secciones, version }: Props) {
  return (
    <article className={styles.articulo} aria-labelledby="novedades-titulo">
      <header className={styles.cabecera}>
        <h1 id="novedades-titulo" className={styles.titulo}>
          Novedades
        </h1>
        <dl className={styles.metadatos}>
          <div className={styles.dato}>
            <dt className={styles.datoEtiqueta}>Version desplegada</dt>
            <dd className={styles.datoValor}>
              <code className={styles.sha}>{version.sha}</code>
            </dd>
          </div>
          <div className={styles.dato}>
            <dt className={styles.datoEtiqueta}>Fecha de build</dt>
            <dd className={styles.datoValor}>
              {version.fecha === null ? (
                <span className={styles.valorSecundario}>{textoFechaBuild(null)}</span>
              ) : (
                <time dateTime={version.fecha}>{textoFechaBuild(version.fecha)}</time>
              )}
            </dd>
          </div>
        </dl>
      </header>

      {secciones.length === 0 ? (
        <section className={styles.tarjeta} aria-label="Sin novedades">
          <p className={styles.vacioTexto}>No hay novedades pendientes de publicar.</p>
        </section>
      ) : (
        secciones.map((seccion) => (
          <section
            key={seccion.tipo}
            className={styles.tarjeta}
            aria-labelledby={`novedades-${seccion.tipo}`}
            data-tipo-conocido={seccion.tipoConocido ? "si" : "no"}
          >
            <h2 id={`novedades-${seccion.tipo}`} className={styles.subtitulo}>
              {seccion.tipo}
            </h2>
            <ul className={styles.lista}>
              {seccion.entradas.map((entrada, indiceEntrada) => (
                <li key={indiceEntrada} className={styles.entrada}>
                  {trocearReferencias(entrada.texto).map((trozo, indiceTrozo) =>
                    trozo.referencia === undefined ? (
                      trozo.texto
                    ) : (
                      <a
                        key={indiceTrozo}
                        className={styles.referencia}
                        href={urlReferencia(trozo.referencia)}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {trozo.texto}
                      </a>
                    ),
                  )}
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </article>
  );
}
