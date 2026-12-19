"use client";

import type { MouseEvent, ReactNode } from "react";

interface PropsEnlaceFila {
  href: string;
  className?: string;
  children: ReactNode;
}

interface SeleccionTexto {
  toString(): string;
}

export function debeCancelarNavegacion(seleccion: SeleccionTexto | null | undefined): boolean {
  if (!seleccion) {
    return false;
  }
  return seleccion.toString().trim() !== "";
}

export function alPulsarEnlaceFila(
  evento: { preventDefault(): void },
  seleccion: SeleccionTexto | null | undefined,
): void {
  if (debeCancelarNavegacion(seleccion)) {
    evento.preventDefault();
  }
}

export function EnlaceFila({ href, className, children }: PropsEnlaceFila) {
  return (
    <a
      href={href}
      className={className}
      onClick={(evento: MouseEvent<HTMLAnchorElement>) => {
        const seleccion = window.getSelection();
        const fila = evento.currentTarget.closest("tr");
        const dentroDeLaFila =
          fila !== null && seleccion?.anchorNode != null && fila.contains(seleccion.anchorNode);
        alPulsarEnlaceFila(evento, dentroDeLaFila ? seleccion : null);
      }}
    >
      {children}
    </a>
  );
}
