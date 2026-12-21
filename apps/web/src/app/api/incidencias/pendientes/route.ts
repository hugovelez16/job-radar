import { NextResponse, type NextRequest } from "next/server";
import {
  AJUSTE_INCIDENCIAS_ACTIVO,
  listarIncidenciasPorEstado,
  obtenerAjuste,
  type EstadoIncidencia,
  type Incidencia,
} from "@job-radar/db";
import { obtenerDb } from "../../../../lib/db";
import { autorizar } from "../../../../lib/incidencias/acceso";

export const dynamic = "force-dynamic";

const ESTADOS_PENDIENTES: readonly EstadoIncidencia[] = [
  "nuevo",
  "diagnosticando",
  "explicado",
  "issue_creada",
  "en_pr",
  "observando",
];

// Solo los campos que el agente necesita; sin resultado interno ni marcas de aviso.
function proyectar(incidencia: Incidencia) {
  return {
    id: incidencia.id,
    huella: incidencia.huella,
    componente: incidencia.componente,
    tipo: incidencia.tipo,
    codigo: incidencia.codigo,
    clasificacion: incidencia.clasificacion,
    causaProbable: incidencia.causaProbable,
    paquete: incidencia.paquete,
    estado: incidencia.estado,
    apariciones: incidencia.apariciones,
    primeraVez: incidencia.primeraVez,
    ultimaVez: incidencia.ultimaVez,
    intentos: incidencia.intentos,
    issueNumero: incidencia.issueNumero,
    prNumero: incidencia.prNumero,
    shaArreglo: incidencia.shaArreglo,
  };
}

export async function GET(request: NextRequest): Promise<Response> {
  const rechazo = autorizar(request);
  if (rechazo) {
    return rechazo;
  }

  const db = obtenerDb();
  const activo = (await obtenerAjuste(db, AJUSTE_INCIDENCIAS_ACTIVO)) === "1";
  const listas = await Promise.all(
    ESTADOS_PENDIENTES.map((estado) => listarIncidenciasPorEstado(db, estado)),
  );
  return NextResponse.json({
    activo,
    incidencias: listas.flat().map(proyectar),
  });
}
