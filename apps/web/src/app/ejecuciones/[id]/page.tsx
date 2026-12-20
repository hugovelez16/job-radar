import { obtenerDetalleEjecucion } from "@job-radar/db";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { DetalleEjecucion } from "../../../components/detalle-ejecucion";
import styles from "../../../components/detalle-ejecucion.module.css";
import { NOMBRE_COOKIE, obtenerAcceso } from "../../../lib/auth/acceso";
import { obtenerDb } from "../../../lib/db";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Detalle de ejecucion | job-radar",
};

const PATRON_ID = /^\d+$/;
// Maximo de una columna integer de PostgreSQL.
const ID_MAXIMO = 2_147_483_647;

interface Props {
  params: Promise<{ id: string }>;
}

export default async function DetalleEjecucionPage({ params }: Props) {
  // Defensa en profundidad: el proxy ya filtra, pero la pagina comprueba la sesion antes de la BD.
  const cookie = (await cookies()).get(NOMBRE_COOKIE)?.value;
  if (!obtenerAcceso().estaAutenticado(cookie)) {
    redirect("/login");
  }

  const { id } = await params;
  const numero = Number(id);
  if (!PATRON_ID.test(id) || numero <= 0 || numero > ID_MAXIMO) {
    notFound();
  }

  const ejecucion = await obtenerDetalleEjecucion(obtenerDb(), numero);
  if (!ejecucion) {
    notFound();
  }

  return (
    <>
      <p className={styles.volver}>
        <a className={styles.enlaceVolver} href="/ejecuciones">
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
            <line x1="19" y1="12" x2="5" y2="12" />
            <polyline points="12 19 5 12 12 5" />
          </svg>
          <span>Volver a ejecuciones</span>
        </a>
      </p>
      <DetalleEjecucion ejecucion={ejecucion} />
    </>
  );
}
