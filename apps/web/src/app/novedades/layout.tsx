import type { ReactNode } from "react";
import { MarcoApp } from "../../components/cabecera-app";

export default function NovedadesLayout({ children }: { children: ReactNode }) {
  return <MarcoApp rutaActiva="/novedades">{children}</MarcoApp>;
}
