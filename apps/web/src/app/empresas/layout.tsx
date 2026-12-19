import type { ReactNode } from "react";
import { MarcoApp } from "../../components/cabecera-app";

export default function EmpresasLayout({ children }: { children: ReactNode }) {
  return <MarcoApp rutaActiva="/empresas">{children}</MarcoApp>;
}
