import { type NextRequest, NextResponse } from "next/server";
import { llamarWorker } from "../../../../lib/asistente/cliente";
import { asistenteActivo } from "../../../../lib/asistente/config";
import { origenPermitido } from "../../../../lib/asistente/origen-peticion";
import { NOMBRE_COOKIE, obtenerAcceso } from "../../../../lib/auth/acceso";

export const dynamic = "force-dynamic";

// Lista cerrada de tipos: cada uno apunta a una ruta fija del worker; el cliente nunca elige la ruta.
const RUTAS_POR_TIPO: ReadonlyMap<string, string> = new Map([
  ["pasada_completa", "ejecuciones/pasada-completa"],
  ["puntuar_pendientes", "ejecuciones/puntuar-pendientes"],
]);

function error(estado: number, codigo: string): NextResponse {
  return NextResponse.json({ error: codigo }, { status: estado });
}

function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === "object" && valor !== null && !Array.isArray(valor);
}

export async function POST(request: NextRequest): Promise<Response> {
  if (!obtenerAcceso().estaAutenticado(request.cookies.get(NOMBRE_COOKIE)?.value)) {
    return new Response(null, { status: 401 });
  }
  if (!origenPermitido(request)) {
    return new Response(null, { status: 403 });
  }
  if (!asistenteActivo()) {
    return error(503, "asistente_desactivado");
  }

  let crudo: unknown;
  try {
    crudo = await request.json();
  } catch {
    return error(400, "peticion_invalida");
  }
  const tipo = esObjeto(crudo) ? crudo.tipo : undefined;
  const ruta = typeof tipo === "string" ? RUTAS_POR_TIPO.get(tipo) : undefined;
  if (ruta === undefined) {
    return error(400, "peticion_invalida");
  }

  const resultado = await llamarWorker({ metodo: "POST", ruta, cuerpo: {} });
  if ("error" in resultado) {
    return error(502, "error_worker");
  }

  const { estado } = resultado;
  const datos = esObjeto(resultado.cuerpo) ? resultado.cuerpo : null;

  if (estado === 202) {
    return NextResponse.json({ resultado: "lanzada" });
  }
  if (estado === 409) {
    return NextResponse.json({ resultado: "en_curso" });
  }
  if (estado === 429) {
    if (
      datos !== null &&
      datos.resultado === "limite" &&
      typeof datos.hechas === "number" &&
      typeof datos.maximo === "number"
    ) {
      return NextResponse.json({
        resultado: "limite",
        hechas: datos.hechas,
        maximo: datos.maximo,
      });
    }
    return error(502, "error_worker");
  }
  if (estado === 503 && datos?.resultado === "no_disponible") {
    return NextResponse.json({ resultado: "no_disponible" });
  }
  return error(502, "error_worker");
}
