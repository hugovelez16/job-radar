import { type SeccionNovedades, urlReferencia } from "../lib/novedades/changelog";
import type { VersionDesplegada } from "../lib/novedades/version";
import {
  esVersionDesplegada,
  referenciasDeVersion,
  SHA_CORTO,
  type VersionNovedades,
} from "../lib/novedades/versiones";
import { TarjetaNovedad } from "./tarjeta-novedad";
import styles from "./novedades.module.css";

interface Props {
  secciones: SeccionNovedades[];
  versiones?: VersionNovedades[] | null;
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

function SeccionesSueltas({ secciones }: { secciones: SeccionNovedades[] }) {
  if (secciones.length === 0) {
    return (
      <section className={styles.tarjeta} aria-label="Sin novedades">
        <p className={styles.vacioTexto}>No hay novedades pendientes de publicar.</p>
      </section>
    );
  }

  return secciones.map((seccion) => (
    <section
      key={seccion.tipo}
      className={styles.tarjeta}
      aria-labelledby={`novedades-${seccion.tipo}`}
      data-tipo-conocido={seccion.tipoConocido ? "si" : "no"}
    >
      <h2 id={`novedades-${seccion.tipo}`} className={styles.subtitulo}>
        {seccion.tipo}
      </h2>
      <div className={styles.entradas}>
        {seccion.entradas.map((entrada, indiceEntrada) => (
          <TarjetaNovedad key={indiceEntrada} tipo={seccion.tipo} entrada={entrada} />
        ))}
      </div>
    </section>
  ));
}

function BloqueVersion({
  version,
  indice,
  desplegada,
}: {
  version: VersionNovedades;
  indice: number;
  desplegada: boolean;
}) {
  const idCabecera = `novedades-version-${indice}`;
  const referencias = referenciasDeVersion(version);

  return (
    <section
      className={styles.version}
      aria-labelledby={idCabecera}
      data-desplegada={desplegada ? "si" : "no"}
    >
      <header className={styles.versionCabecera}>
        <p id={idCabecera} className={styles.versionTitulo}>
          <span>Version</span>
          <code className={styles.sha}>{version.sha.slice(0, SHA_CORTO)}</code>
          {desplegada && <span className={styles.marca}>Desplegada</span>}
        </p>
        {version.fecha !== null && (
          <time className={styles.fecha} dateTime={version.fecha}>
            {textoFechaBuild(version.fecha)}
          </time>
        )}
      </header>

      {referencias.length > 0 && (
        <div className={styles.referencias}>
          <span className={styles.datoEtiqueta}>Issues</span>
          {referencias.map((numero) => (
            <a
              key={numero}
              className={styles.enlace}
              href={urlReferencia(numero)}
              target="_blank"
              rel="noopener noreferrer"
            >
              #{numero}
            </a>
          ))}
        </div>
      )}

      {version.secciones.map((seccion) => (
        <div key={seccion.tipo} className={styles.grupo}>
          <h2 id={`novedades-${indice}-${seccion.tipo}`} className={styles.subtitulo}>
            {seccion.tipo}
          </h2>
          <div className={styles.entradas}>
            {seccion.entradas.map((entrada, indiceEntrada) => (
              <TarjetaNovedad key={indiceEntrada} tipo={seccion.tipo} entrada={entrada} />
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}

export function Novedades({ secciones, versiones, version }: Props) {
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

      {versiones && versiones.length > 0 ? (
        versiones.map((bloque, indice) => (
          <BloqueVersion
            key={`${indice}-${bloque.sha}`}
            version={bloque}
            indice={indice}
            desplegada={esVersionDesplegada(bloque, version.sha)}
          />
        ))
      ) : (
        <SeccionesSueltas secciones={secciones} />
      )}
    </article>
  );
}
