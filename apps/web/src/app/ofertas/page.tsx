import {
  contarOfertas,
  contarOfertasOcultas,
  LIMITE_OFERTAS_POR_DEFECTO,
  listarOfertas,
} from "@job-radar/db";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ListaOfertas } from "../../components/lista-ofertas";
import { NOMBRE_COOKIE, obtenerAcceso } from "../../lib/auth/acceso";
import { obtenerDb } from "../../lib/db";
import {
  construirFiltroConsultaOfertas,
  parsearFiltrosOfertas,
} from "../../lib/ofertas/listado";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Ofertas | job-radar",
};

interface Props {
  searchParams: Promise<{
    estado?: string | string[];
    q?: string | string[];
    modalidad?: string | string[];
    zona?: string | string[];
    sueldo?: string | string[];
    orden?: string | string[];
    pagina?: string | string[];
  }>;
}

export default async function OfertasPage({ searchParams }: Props) {
  // Defensa en profundidad: el proxy ya filtra, pero la pagina comprueba la sesion antes de la BD.
  const cookie = (await cookies()).get(NOMBRE_COOKIE)?.value;
  if (!obtenerAcceso().estaAutenticado(cookie)) {
    redirect("/login");
  }

  const filtros = parsearFiltrosOfertas(await searchParams);
  const db = obtenerDb();
  const filtroConsulta = construirFiltroConsultaOfertas(filtros);

  const total = await contarOfertas(db, filtroConsulta);
  const ofertasOcultas =
    total === 0 && !filtros.estado
      ? await contarOfertasOcultas(db, {
          busqueda: filtros.q || undefined,
          modalidad: filtros.modalidad,
          zona: filtros.zona,
          sueldoMinimo: filtros.sueldoMinimo,
        })
      : 0;
  const totalPaginas = Math.max(1, Math.ceil(total / LIMITE_OFERTAS_POR_DEFECTO));
  const paginaActual = Math.min(filtros.pagina, totalPaginas);
  const filas =
    total === 0
      ? []
      : await listarOfertas(db, {
          ...filtroConsulta,
          limite: LIMITE_OFERTAS_POR_DEFECTO,
          desplazamiento: (paginaActual - 1) * LIMITE_OFERTAS_POR_DEFECTO,
        });

  return (
    <ListaOfertas
      filas={filas}
      total={total}
      pagina={paginaActual}
      porPagina={LIMITE_OFERTAS_POR_DEFECTO}
      estado={filtros.estado}
      q={filtros.q}
      modalidad={filtros.modalidad}
      zona={filtros.zona}
      sueldoMinimo={filtros.sueldoMinimo}
      orden={filtros.orden}
      ofertasOcultas={ofertasOcultas}
    />
  );
}
