import type { ReactNode } from "react";
import { MarcoApp } from "../../components/cabecera-app";

export default function EjecucionesLayout({ children }: { children: ReactNode }) {
  return <MarcoApp rutaActiva="/ejecuciones">{children}</MarcoApp>;
}
