import { type NextRequest, NextResponse } from "next/server";
import { llamarWorker } from "../../../../lib/asistente/cliente";
import { asistenteActivo } from "../../../../lib/asistente/config";
import { NOMBRE_COOKIE, obtenerAcceso } from "../../../../lib/auth/acceso";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function error(estado: number, codigo: string): NextResponse {
  return NextResponse.json({ error: codigo }, { status: estado });
}

export async function GET(request: NextRequest): Promise<Response> {
  if (!obtenerAcceso().estaAutenticado(request.cookies.get(NOMBRE_COOKIE)?.value)) {
    return new Response(null, { status: 401 });
  }
  if (!asistenteActivo()) {
    return error(503, "asistente_desactivado");
  }

  const sesion = request.nextUrl.searchParams.get("sesion");
  if (sesion !== null && !UUID.test(sesion)) {
    return error(400, "peticion_invalida");
  }

  const resultado = await llamarWorker({
    metodo: "GET",
    ruta: sesion === null ? "estado" : `estado?sesion=${sesion}`,
  });
  if ("error" in resultado || resultado.estado !== 200) {
    return error(502, "error_asistente");
  }
  const datos = resultado.cuerpo as Record<string, unknown> | null;
  if (
    typeof datos !== "object" ||
    datos === null ||
    typeof datos.mensajesRestantesSesion !== "number" ||
    typeof datos.mensajesRestantesDia !== "number"
  ) {
    return error(502, "error_asistente");
  }
  return NextResponse.json({
    mensajesRestantesSesion: datos.mensajesRestantesSesion,
    mensajesRestantesDia: datos.mensajesRestantesDia,
  });
}
