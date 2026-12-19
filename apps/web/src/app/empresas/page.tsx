import {
  contarEmpresas,
  LIMITE_EMPRESAS_POR_DEFECTO,
  listarEmpresas,
} from "@job-radar/db";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ListaEmpresas } from "../../components/lista-empresas";
import { NOMBRE_COOKIE, obtenerAcceso } from "../../lib/auth/acceso";
import { obtenerDb } from "../../lib/db";
import { parsearFiltrosEmpresas } from "../../lib/empresas/listado";
import { decidirEmpresa } from "./acciones";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Empresas | job-radar",
};

interface Props {
  searchParams: Promise<{
    estado?: string | string[];
    pagina?: string | string[];
  }>;
}

export default async function EmpresasPage({ searchParams }: Props) {
  // Defensa en profundidad: el proxy ya filtra, pero la pagina comprueba la sesion antes de la BD.
  const cookie = (await cookies()).get(NOMBRE_COOKIE)?.value;
  if (!obtenerAcceso().estaAutenticado(cookie)) {
    redirect("/login");
  }

  const filtros = parsearFiltrosEmpresas(await searchParams);
  const db = obtenerDb();
  const filtroConsulta = { estado: filtros.estado };

  const total = await contarEmpresas(db, filtroConsulta);
  const totalPaginas = Math.max(1, Math.ceil(total / LIMITE_EMPRESAS_POR_DEFECTO));
  const paginaActual = Math.min(filtros.pagina, totalPaginas);
  const filas =
    total === 0
      ? []
      : await listarEmpresas(db, {
          ...filtroConsulta,
          limite: LIMITE_EMPRESAS_POR_DEFECTO,
          desplazamiento: (paginaActual - 1) * LIMITE_EMPRESAS_POR_DEFECTO,
        });

  return (
    <ListaEmpresas
      filas={filas}
      total={total}
      pagina={paginaActual}
      porPagina={LIMITE_EMPRESAS_POR_DEFECTO}
      estado={filtros.estado}
      accionDecidir={decidirEmpresa}
    />
  );
}
