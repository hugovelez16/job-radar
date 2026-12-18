import { obtenerDetalleOferta } from "@job-radar/db";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { DetalleOferta } from "../../../components/detalle-oferta";
import { NOMBRE_COOKIE, obtenerAcceso } from "../../../lib/auth/acceso";
import { obtenerDb } from "../../../lib/db";

export const dynamic = "force-dynamic";

const PATRON_ID = /^\d+$/;
// Maximo de una columna integer de PostgreSQL.
const ID_MAXIMO = 2_147_483_647;

interface Props {
  params: Promise<{ id: string }>;
}

export default async function DetalleOfertaPage({ params }: Props) {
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

  return (
    <main>
      <p>
        <a href="/ofertas">Volver a ofertas</a>
      </p>
      <DetalleOferta oferta={oferta} />
    </main>
  );
}
