import { type NextRequest, NextResponse } from "next/server";
import { NOMBRE_COOKIE, obtenerAcceso } from "../auth/acceso";
import { llamarWorker } from "./cliente";
import { asistenteActivo } from "./config";
import { origenPermitido } from "./origen-peticion";

export type AccionAsistente = "confirmar" | "cancelar";

const ESTADO_FINAL: Record<AccionAsistente, string> = {
  confirmar: "ejecutada",
  cancelar: "cancelada",
};
const ID_RUTA = /^[1-9][0-9]{0,9}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_RESULTADO = 300;
const CODIGOS_409 = new Set(["no_pendiente", "obsoleta"]);

function error(estado: number, codigo: string): NextResponse {
  return NextResponse.json({ error: codigo }, { status: estado });
}

function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === "object" && valor !== null && !Array.isArray(valor);
}

function normalizarId(valor: unknown): string | null {
  if (typeof valor === "string" && ID_RUTA.test(valor)) {
    return valor;
  }
  if (typeof valor === "number" && Number.isSafeInteger(valor) && valor > 0) {
    return String(valor);
  }
  return null;
}

// Confirma o cancela una propuesta del asistente. La web solo reenvia el sesionId: el contenido de la
// accion lo decide el worker a partir de lo que guardo al proponerla (ADR-0006).
export async function resolverAccionAsistente(
  accion: AccionAsistente,
  request: NextRequest,
  id: string,
): Promise<Response> {
  if (!obtenerAcceso().estaAutenticado(request.cookies.get(NOMBRE_COOKIE)?.value)) {
    return new Response(null, { status: 401 });
  }
  if (!origenPermitido(request)) {
    return new Response(null, { status: 403 });
  }
  if (!asistenteActivo()) {
    return error(503, "asistente_desactivado");
  }
  if (!ID_RUTA.test(id)) {
    return error(400, "peticion_invalida");
  }

  let crudo: unknown;
  try {
    crudo = await request.json();
  } catch {
    return error(400, "peticion_invalida");
  }
  if (!esObjeto(crudo) || typeof crudo.sesionId !== "string" || !UUID.test(crudo.sesionId)) {
    return error(400, "peticion_invalida");
  }

  const resultado = await llamarWorker({
    metodo: "POST",
    ruta: `acciones/${id}/${accion}`,
    cuerpo: { sesionId: crudo.sesionId },
  });
  if ("error" in resultado) {
    return error(502, "error_asistente");
  }

  const { estado } = resultado;
  const datos = esObjeto(resultado.cuerpo) ? resultado.cuerpo : null;

  if (estado === 200) {
    const idDevuelto = datos !== null ? normalizarId(datos.id) : null;
    if (datos === null || idDevuelto === null || datos.estado !== ESTADO_FINAL[accion]) {
      return error(502, "error_asistente");
    }
    return NextResponse.json({
      id: idDevuelto,
      estado: datos.estado,
      ...(typeof datos.resultado === "string"
        ? { resultado: datos.resultado.slice(0, MAX_RESULTADO) }
        : {}),
    });
  }
  if (estado === 409) {
    const codigo = datos?.error;
    if (typeof codigo === "string" && CODIGOS_409.has(codigo)) {
      return error(409, codigo);
    }
    return error(502, "error_asistente");
  }
  if (estado === 410) {
    return error(410, "caducada");
  }
  if (estado === 404) {
    return error(404, "accion_no_encontrada");
  }
  if (estado === 400) {
    return error(400, "peticion_invalida");
  }
  if (estado === 429 && datos?.error === "tope_global") {
    return error(429, "tope_global");
  }
  if (estado === 502 && datos?.error === "fallida") {
    return error(502, "fallida");
  }
  return error(502, "error_asistente");
}
