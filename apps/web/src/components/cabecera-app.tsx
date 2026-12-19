import type { ReactNode } from "react";
import styles from "./cabecera-app.module.css";

export type RutaApp = "/ofertas" | "/empresas" | "/ejecuciones";

const ENLACES_NAVEGACION: readonly { href: RutaApp; etiqueta: string }[] = [
  { href: "/ofertas", etiqueta: "Ofertas" },
  { href: "/empresas", etiqueta: "Empresas" },
  { href: "/ejecuciones", etiqueta: "Ejecuciones" },
];

export interface PropsCabeceraApp {
  rutaActiva?: RutaApp;
}

export function CabeceraApp({ rutaActiva }: PropsCabeceraApp = {}) {
  return (
    <>
      <a className={styles.saltar} href="#contenido">
        Saltar al contenido
      </a>
      <header className={styles.cabecera}>
        <div className={styles.interior}>
          <a className={styles.marca} href="/ofertas">
            <span className={styles.simbolo} aria-hidden="true">
              <svg
                width="16"
                height="16"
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
            <span>job-radar</span>
          </a>

          <nav className={styles.navegacion} aria-label="Navegacion principal">
            {ENLACES_NAVEGACION.map(({ href, etiqueta }) => {
              const activo = rutaActiva === href;
              return (
                <a
                  key={href}
                  className={activo ? `${styles.enlace} ${styles.enlaceActivo}` : styles.enlace}
                  href={href}
                  aria-current={activo ? "page" : undefined}
                >
                  {etiqueta}
                </a>
              );
            })}
            <a
              className={`${styles.enlace} ${styles.enlaceExportar}`}
              href="/api/exportar"
              download="candidaturas.csv"
            >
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
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
              <span>Exportar CSV</span>
            </a>
          </nav>
        </div>
      </header>
    </>
  );
}

export function MarcoApp({
  rutaActiva,
  children,
}: {
  rutaActiva?: RutaApp;
  children: ReactNode;
}) {
  return (
    <>
      <CabeceraApp rutaActiva={rutaActiva} />
      <main id="contenido" className={styles.contenido}>
        {children}
      </main>
    </>
  );
}
