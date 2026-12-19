"use client";

import { useActionState } from "react";
import type { ResultadoDecisionEmpresa } from "../app/empresas/acciones";
import styles from "./lista-empresas.module.css";

export type AccionDecisionEmpresa = (
  estadoAnterior: ResultadoDecisionEmpresa | null,
  formData: FormData,
) => Promise<ResultadoDecisionEmpresa>;

export interface PropsAccionesEmpresa {
  empresaId: number;
  nombre: string;
  accion: AccionDecisionEmpresa;
}

export function AccionesEmpresa({ empresaId, nombre, accion }: PropsAccionesEmpresa) {
  const [estado, formAction, pendiente] = useActionState(accion, null);

  return (
    <div className={styles.accionesFila}>
      <form action={formAction} className={styles.formAcciones}>
        <input type="hidden" name="empresaId" value={String(empresaId)} />
        <button
          type="submit"
          name="decision"
          value="aprobada"
          disabled={pendiente}
          aria-label={`Aprobar ${nombre}`}
          className={styles.botonAprobar}
        >
          Aprobar
        </button>
        <button
          type="submit"
          name="decision"
          value="descartada"
          disabled={pendiente}
          aria-label={`Descartar ${nombre}`}
          className={styles.botonDescartar}
        >
          Descartar
        </button>
      </form>
      {estado && !estado.ok ? (
        <p className={styles.errorAccion} role="alert">
          {estado.error}
        </p>
      ) : null}
    </div>
  );
}
