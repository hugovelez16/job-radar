import { listarAccionesAsistente } from "@job-radar/db";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { ListaAccionesAsistente } from "../../../components/lista-acciones-asistente";
import { asistenteActivo } from "../../../lib/asistente/config";
import { NOMBRE_COOKIE, obtenerAcceso } from "../../../lib/auth/acceso";
import { obtenerDb } from "../../../lib/db";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Acciones del asistente | job-radar",
};

const POR_PAGINA = 50;
const PAGINA_VALIDA = /^[1-9][0-9]{0,5}$/;

interface Props {
  searchParams: Promise<{ pagina?: string | string[] }>;
}

function leerPagina(valor: string | string[] | undefined): number {
  const texto = Array.isArray(valor) ? valor[0] : valor;
  return texto !== undefined && PAGINA_VALIDA.test(texto) ? Number(texto) : 1;
}

export default async function AccionesAsistentePage({ searchParams }: Props) {
  // Defensa en profundidad: el proxy ya filtra, pero la pagina comprueba la sesion antes de la BD.
  const cookie = (await cookies()).get(NOMBRE_COOKIE)?.value;
  if (!obtenerAcceso().estaAutenticado(cookie)) {
    redirect("/login");
  }
  if (!asistenteActivo()) {
    notFound();
  }

  const pagina = leerPagina((await searchParams).pagina);
  const acciones = await listarAccionesAsistente(obtenerDb(), {
    limite: POR_PAGINA,
    desplazamiento: (pagina - 1) * POR_PAGINA,
  });

  return (
    <ListaAccionesAsistente
      acciones={acciones}
      pagina={pagina}
      haySiguiente={acciones.length === POR_PAGINA}
    />
  );
}
