import { NextResponse, type NextRequest } from "next/server";
import {
  obtenerIncidencia,
  transicionarIncidencia,
  type EstadoIncidencia,
  type Incidencia,
  type IncidenciaEvento,
} from "@job-radar/db";
import { obtenerDb } from "../../../../../lib/db";
import { autorizar } from "../../../../../lib/incidencias/acceso";
import {
  esquemaEstado,
  leerCuerpo,
  parsearIdIncidencia,
  respuestaDeErrorTransicion,
  respuestaError,
  type EstadoSolicitado,
} from "../../../../../lib/incidencias/esquemas";

export const dynamic = "force-dynamic";

// El token no puede pasar a `resuelta` sin PR fusionado (ADR-0007): solo desde observando
// con PR y commit de merge. El resto de transiciones lo valida la base.
function resolucionPermitida(actual: Incidencia): boolean {
  return actual.estado === "observando" && actual.prNumero !== null && actual.shaArreglo !== null;
}

function tipoDeEvento(anterior: EstadoIncidencia, nuevo: EstadoIncidencia): IncidenciaEvento["tipo"] {
  switch (nuevo) {
    case "diagnosticando":
    case "explicado":
      return "diagnostico";
    case "issue_creada":
      return anterior === "explicado" ? "issue" : "fallo";
    case "nuevo":
      return "fallo";
    // `arreglo_lanzado` queda reservado al informe, que es el que cuenta el intento.
    case "en_pr":
      return "issue";
    case "observando":
    case "resuelta":
      return "merge";
    case "escalada":
      return "escalada";
    default:
      return "fallo";
  }
}

function camposDeTransicion(datos: EstadoSolicitado): {
  issueNumero?: number;
  prNumero?: number;
  shaArreglo?: string;
} {
  if (datos.estado === "issue_creada") {
    return datos.issueNumero === undefined ? {} : { issueNumero: datos.issueNumero };
  }
  if (datos.estado === "en_pr") {
    return datos.prNumero === undefined ? {} : { prNumero: datos.prNumero };
  }
  if (datos.estado === "observando") {
    return { shaArreglo: datos.shaArreglo };
  }
  return {};
}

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

  const cuerpo = await leerCuerpo(request, esquemaEstado);
  if (!cuerpo.ok) {
    return cuerpo.respuesta;
  }

  const db = obtenerDb();
  const actual = await obtenerIncidencia(db, id);
  if (!actual) {
    return respuestaError("no_encontrada", 404);
  }

  const datos = cuerpo.datos;
  if (datos.estado === "resuelta" && !resolucionPermitida(actual)) {
    return respuestaError("transicion_no_permitida", 409);
  }

  let fila: Incidencia;
  try {
    fila = await transicionarIncidencia(db, {
      id,
      a: datos.estado,
      de: actual.estado,
      evento: {
        tipo: tipoDeEvento(actual.estado, datos.estado),
        texto: `estado ${actual.estado} -> ${datos.estado} (api)`,
      },
      ...camposDeTransicion(datos),
    });
  } catch (error) {
    return respuestaDeErrorTransicion(error);
  }

  return NextResponse.json({ resultado: "ok", estado: fila.estado });
}
