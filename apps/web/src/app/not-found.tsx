import styles from "../components/estado-pagina.module.css";

export default function NotFoundPage() {
  return (
    <main className={styles.pagina}>
      <section className={styles.tarjeta} aria-labelledby="no-encontrado-titulo">
        <p className={styles.codigo}>404</p>
        <h1 id="no-encontrado-titulo" className={styles.titulo}>
          Pagina no encontrada
        </h1>
        <p className={styles.descripcion}>
          La oferta o la direccion que buscas no existe o ya no esta disponible.
        </p>
        <div className={styles.acciones}>
          <a className={styles.botonPrimario} href="/ofertas">
            Volver a ofertas
          </a>
        </div>
      </section>
    </main>
  );
}
