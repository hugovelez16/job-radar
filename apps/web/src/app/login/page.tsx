import type { Metadata } from "next";
import { FormularioAcceso, MENSAJE_CODIGO_INVALIDO } from "../../components/formulario-acceso";
import styles from "../../components/formulario-acceso.module.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Acceso | job-radar",
};

interface Props {
  searchParams: Promise<{ error?: string }>;
}

export default async function LoginPage({ searchParams }: Props) {
  const { error } = await searchParams;

  return (
    <main className={styles.pagina}>
      <div className={styles.contenedor}>
        <header className={styles.marca}>
          <span className={styles.simbolo} aria-hidden="true">
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="12" cy="12" r="9" />
              <circle cx="12" cy="12" r="4" />
              <line x1="12" y1="12" x2="18.36" y2="5.64" />
            </svg>
          </span>
          <h1 className={styles.marcaTitulo}>job-radar</h1>
          <p className={styles.marcaDescripcion}>
            Seguimiento personal de ofertas de empleo y candidaturas.
          </p>
        </header>

        <section className={styles.tarjeta} aria-labelledby="acceso-titulo">
          <div className={styles.tarjetaCabecera}>
            <h2 id="acceso-titulo" className={styles.tarjetaTitulo}>
              Acceso
            </h2>
            <p className={styles.tarjetaDescripcion}>
              Introduce el codigo de 6 digitos de tu aplicacion autenticadora.
            </p>
          </div>
          <FormularioAcceso errorInicial={error ? MENSAJE_CODIGO_INVALIDO : undefined} />
        </section>

        <footer className={styles.pie}>
          <p>Acceso restringido al propietario. Sesion valida durante 12 horas.</p>
        </footer>
      </div>
    </main>
  );
}
