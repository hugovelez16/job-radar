import { obtenerDetalleOferta } from "@job-radar/db";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { DetalleOferta } from "../../../components/detalle-oferta";
import styles from "../../../components/detalle-oferta.module.css";
import { NOMBRE_COOKIE, obtenerAcceso } from "../../../lib/auth/acceso";
import { obtenerDb } from "../../../lib/db";
import { mensajeErrorFormulario } from "../../../lib/ofertas/formulario";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Detalle de oferta | job-radar",
};

const PATRON_ID = /^\d+$/;
// Maximo de una columna integer de PostgreSQL.
const ID_MAXIMO = 2_147_483_647;

interface Props {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ error?: string | string[] }>;
}

export default async function DetalleOfertaPage({ params, searchParams }: Props) {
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

  const oferta = await obtenerDetalleOferta(obtenerDb(), numero);
  if (!oferta) {
    notFound();
  }

  const codigoError = searchParams ? (await searchParams).error : undefined;
  const error = mensajeErrorFormulario(codigoError);

  return (
    <>
      <p className={styles.volver}>
        <a className={styles.enlaceVolver} href="/ofertas">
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
          <span>Volver a ofertas</span>
        </a>
      </p>
      <DetalleOferta oferta={oferta} error={error} />
    </>
  );
}
