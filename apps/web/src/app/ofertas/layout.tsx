import type { ReactNode } from "react";
import { MarcoApp } from "../../components/cabecera-app";

export default function OfertasLayout({ children }: { children: ReactNode }) {
  return <MarcoApp rutaActiva="/ofertas">{children}</MarcoApp>;
}
