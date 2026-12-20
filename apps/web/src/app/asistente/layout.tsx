import type { ReactNode } from "react";
import { MarcoApp } from "../../components/cabecera-app";

export default function AsistenteLayout({ children }: { children: ReactNode }) {
  return <MarcoApp rutaActiva="/asistente">{children}</MarcoApp>;
}
