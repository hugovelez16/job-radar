import type { ReactNode } from "react";
import { MarcoApp } from "../../components/cabecera-app";

export default function CalibracionLayout({ children }: { children: ReactNode }) {
  return <MarcoApp rutaActiva="/calibracion">{children}</MarcoApp>;
}
