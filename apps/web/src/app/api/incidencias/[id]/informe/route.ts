import { NextResponse, type NextRequest } from "next/server";
import { guardarInformeIncidencia, registrarArregloLanzado } from "@job-radar/db";
import { obtenerDb } from "../../../../../lib/db";
import { autorizar } from "../../../../../lib/incidencias/acceso";
import {
  esquemaInforme,
  leerCuerpo,
  parsearIdIncidencia,
  respuestaDeErrorTransicion,
  respuestaError,
} from "../../../../../lib/incidencias/esquemas";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  contexto: { params: Promise<{ id: string }> },
): Promise<Response> {
  const rechazo = autorizar(request);
  if (rechazo) {
    return rechazo;
  }

  const id = parsearIdIncidencia((await contexto.params).id);
  if (id === null) {
    return respuestaError("no_encontrada", 404);
  }

  const cuerpo = await leerCuerpo(request, esquemaInforme);
  if (!cuerpo.ok) {
    return cuerpo.respuesta;
  }

  const db = obtenerDb();
  const informe = cuerpo.datos;
  try {
    if (informe.tipo === "arreglo_lanzado") {
      await registrarArregloLanzado(db, { id });
    } else {
      await guardarInformeIncidencia(db, {
        id,
        clasificacion: informe.clasificacion,
        causaProbable: informe.causaProbable,
        explicacion: informe.explicacion,
        accionPropietario: informe.accionPropietario,
      });
    }
  } catch (error) {
    return respuestaDeErrorTransicion(error);
  }
  return NextResponse.json({ resultado: "ok" });
}
