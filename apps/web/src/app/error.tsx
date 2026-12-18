"use client";

import styles from "../components/estado-pagina.module.css";

interface Props {
  error: Error & { digest?: string };
  reset: () => void;
}

export default function ErrorPage({ reset }: Props) {
  return (
    <main className={styles.pagina}>
      <section className={styles.tarjeta} aria-labelledby="error-titulo" role="alert">
        <p className={styles.codigo}>Error</p>
        <h1 id="error-titulo" className={styles.titulo}>
          Ha ocurrido un error inesperado
        </h1>
        <p className={styles.descripcion}>
          No se ha podido cargar esta pagina en este momento. Puedes volver a intentarlo o regresar
          al listado de ofertas.
        </p>
        <div className={styles.acciones}>
          <button type="button" className={styles.botonPrimario} onClick={reset}>
            Reintentar
          </button>
          <a className={styles.botonSecundario} href="/ofertas">
            Volver a ofertas
          </a>
        </div>
      </section>
    </main>
  );
}
