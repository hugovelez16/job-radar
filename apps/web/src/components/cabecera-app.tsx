import type { ReactNode } from "react";
import { asistenteActivo } from "../lib/asistente/config";
import styles from "./cabecera-app.module.css";

export type RutaApp =
  | "/ofertas"
  | "/empresas"
  | "/ejecuciones"
  | "/novedades"
  | "/calibracion"
  | "/asistente";

const ENLACES_BASE: readonly { href: RutaApp; etiqueta: string }[] = [
  { href: "/ofertas", etiqueta: "Ofertas" },
  { href: "/empresas", etiqueta: "Empresas" },
  { href: "/ejecuciones", etiqueta: "Ejecuciones" },
  { href: "/novedades", etiqueta: "Novedades" },
  { href: "/calibracion", etiqueta: "Calibracion" },
];

const ENLACE_ASISTENTE: { href: RutaApp; etiqueta: string } = {
  href: "/asistente",
  etiqueta: "Asistente",
};

export interface PropsCabeceraApp {
  rutaActiva?: RutaApp;
  mostrarAsistente?: boolean;
}

export function CabeceraApp({ rutaActiva, mostrarAsistente = false }: PropsCabeceraApp = {}) {
  const ENLACES_NAVEGACION = mostrarAsistente ? [...ENLACES_BASE, ENLACE_ASISTENTE] : ENLACES_BASE;
  return (
    <>
      <a className={styles.saltar} href="#contenido">
        Saltar al contenido
      </a>
      <header className={styles.cabecera}>
        <div className={styles.interior}>
          <a className={styles.marca} href="/ofertas">
            <span className={styles.simbolo}>
              <svg
                width="16"
                height="16"
                viewBox="0 0 32 32"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                role="img"
                aria-label="Logotipo de job-radar"
              >
                <circle cx="16" cy="16" r="11" />
                <circle cx="16" cy="16" r="5.5" />
                <line x1="16" y1="16" x2="23.8" y2="8.2" />
                <circle cx="21" cy="11" r="1.6" fill="currentColor" stroke="none" />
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
  mostrarAsistente = asistenteActivo(),
  children,
}: {
  rutaActiva?: RutaApp;
  mostrarAsistente?: boolean;
  children: ReactNode;
}) {
  return (
    <>
      <CabeceraApp rutaActiva={rutaActiva} mostrarAsistente={mostrarAsistente} />
      <main id="contenido" className={styles.contenido}>
        {children}
      </main>
    </>
  );
}
