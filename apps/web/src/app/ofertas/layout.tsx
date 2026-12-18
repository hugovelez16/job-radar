import type { ReactNode } from "react";
import { CabeceraApp } from "../../components/cabecera-app";
import styles from "../../components/cabecera-app.module.css";

export default function OfertasLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <CabeceraApp />
      <main id="contenido" className={styles.contenido}>
        {children}
      </main>
    </>
  );
}
