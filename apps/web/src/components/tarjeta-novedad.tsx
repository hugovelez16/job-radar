import { Fragment } from "react";
import {
  derivarTitular,
  type EntradaNovedad,
  trocearTexto,
  urlReferencia,
} from "../lib/novedades/changelog";
import styles from "./tarjeta-novedad.module.css";

interface Props {
  tipo: string;
  entrada: EntradaNovedad;
}

function Fragmentos({ texto }: { texto: string }) {
  return trocearTexto(texto).map((trozo, indice) => (
    <Fragment key={indice}>
      {trozo.referencia !== undefined ? (
        <a
          className={styles.referencia}
          href={urlReferencia(trozo.referencia)}
          target="_blank"
          rel="noopener noreferrer"
        >
          {trozo.texto}
        </a>
      ) : trozo.codigo === true ? (
        <code className={styles.codigo}>{trozo.texto}</code>
      ) : (
        trozo.texto
      )}
    </Fragment>
  ));
}

export function TarjetaNovedad({ tipo, entrada }: Props) {
  const { titular, detalle } = derivarTitular(entrada.texto);

  return (
    <article className={styles.tarjeta}>
      <span className={styles.etiqueta}>{tipo}</span>
      <h3 className={styles.titular}>
        <Fragmentos texto={titular} />
      </h3>
      {detalle !== "" && (
        <details className={styles.detalle}>
          <summary className={styles.resumen}>Ver detalle</summary>
          <div className={styles.cuerpo}>
            <Fragmentos texto={detalle} />
          </div>
        </details>
      )}
    </article>
  );
}
