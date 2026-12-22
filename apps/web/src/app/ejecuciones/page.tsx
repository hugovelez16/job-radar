import {
  contarEjecuciones,
  LIMITE_EJECUCIONES_POR_DEFECTO,
  listarEjecuciones,
  resumirConsumoDesde,
  type ResumenConsumo,
} from "@job-radar/db";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { BotonesEjecucion } from "../../components/botones-ejecucion";
import { ConsumoDia } from "../../components/consumo-dia";
import { ListaEjecuciones } from "../../components/lista-ejecuciones";
import { NOMBRE_COOKIE, obtenerAcceso } from "../../lib/auth/acceso";
import { obtenerDb } from "../../lib/db";
import { parsearFiltrosEjecuciones } from "../../lib/ejecuciones/listado";
import styles from "./page.module.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Ejecuciones | job-radar",
};

interface Props {
  searchParams: Promise<{
    pagina?: string | string[];
  }>;
}

export default async function EjecucionesPage({ searchParams }: Props) {
  // Defensa en profundidad: el proxy ya filtra, pero la pagina comprueba la sesion antes de la BD.
  const cookie = (await cookies()).get(NOMBRE_COOKIE)?.value;
  if (!obtenerAcceso().estaAutenticado(cookie)) {
    redirect("/login");
  }

  const filtros = parsearFiltrosEjecuciones(await searchParams);
  const db = obtenerDb();

  const total = await contarEjecuciones(db);
  const totalPaginas = Math.max(1, Math.ceil(total / LIMITE_EJECUCIONES_POR_DEFECTO));
  const paginaActual = Math.min(filtros.pagina, totalPaginas);
  const filas =
    total === 0
      ? []
      : await listarEjecuciones(db, {
          limite: LIMITE_EJECUCIONES_POR_DEFECTO,
          desplazamiento: (paginaActual - 1) * LIMITE_EJECUCIONES_POR_DEFECTO,
        });

  const enCurso = filas.some((fila) => fila.fin === null);

  // Si la consulta de consumo falla, la pagina se muestra sin el bloque.
  const ahora = new Date();
  const inicioDiaUtc = new Date(
    Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth(), ahora.getUTCDate()),
  );
  let consumo: ResumenConsumo | null = null;
  try {
    consumo = await resumirConsumoDesde(db, inicioDiaUtc);
  } catch {
    console.warn("[WARNING] No se pudo leer el consumo de Claude del dia; se omite el bloque.");
  }

  return (
    <div className={styles.pagina}>
      <BotonesEjecucion enCurso={enCurso} />
      {consumo ? <ConsumoDia resumen={consumo} /> : null}
      <ListaEjecuciones
        filas={filas}
        total={total}
        pagina={paginaActual}
        porPagina={LIMITE_EJECUCIONES_POR_DEFECTO}
      />
    </div>
  );
}
