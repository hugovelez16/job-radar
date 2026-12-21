import { type NextRequest, NextResponse } from "next/server";
import { llamarWorker } from "../../../../lib/asistente/cliente";
import { asistenteActivo } from "../../../../lib/asistente/config";
import { origenPermitido } from "../../../../lib/asistente/origen-peticion";
import { NOMBRE_COOKIE, obtenerAcceso } from "../../../../lib/auth/acceso";

export const dynamic = "force-dynamic";

const MAX_TEXTO = 2000;
const MAX_RESPUESTA = 4000;
const MAX_TARJETA = 500;
const MAX_MOTIVO = 300;
const MAX_PROPUESTAS = 5;
const ID_PROPUESTA = /^[0-9]{1,10}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RAZONES_TOPE = new Set(["tope_sesion", "tope_dia", "tope_global", "ocupado"]);

function error(estado: number, codigo: string): NextResponse {
  return NextResponse.json({ error: codigo }, { status: estado });
}

function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === "object" && valor !== null && !Array.isArray(valor);
}

function normalizarMensajeId(valor: unknown): string | null {
  if (typeof valor === "string" && valor.trim().length > 0) {
    return valor;
  }
  if (typeof valor === "number" && Number.isSafeInteger(valor) && valor > 0) {
    return String(valor);
  }
  return null;
}

interface PropuestaWeb {
  id: string;
  tipo: "cambiar_estado" | "recalcular_puntuacion";
  tarjeta: string;
  motivo: string;
  caducaEn: string;
}

// Reduce cada propuesta del worker a los campos que la web pinta; descarta las que no encajan.
function normalizarPropuestas(valor: unknown): PropuestaWeb[] {
  if (!Array.isArray(valor)) {
    return [];
  }
  const resultado: PropuestaWeb[] = [];
  for (const candidata of valor) {
    if (resultado.length >= MAX_PROPUESTAS) {
      break;
    }
    if (
      esObjeto(candidata) &&
      typeof candidata.id === "string" &&
      ID_PROPUESTA.test(candidata.id) &&
      (candidata.tipo === "cambiar_estado" || candidata.tipo === "recalcular_puntuacion") &&
      typeof candidata.tarjeta === "string" &&
      typeof candidata.motivoModelo === "string" &&
      typeof candidata.caducaEn === "string"
    ) {
      resultado.push({
        id: candidata.id,
        tipo: candidata.tipo,
        tarjeta: candidata.tarjeta.slice(0, MAX_TARJETA),
        motivo: candidata.motivoModelo.slice(0, MAX_MOTIVO),
        caducaEn: candidata.caducaEn,
      });
    }
  }
  return resultado;
}

function validarCuerpo(valor: unknown): { sesionId: string | null; texto: string } | null {
  if (!esObjeto(valor) || !("sesionId" in valor) || typeof valor.texto !== "string") {
    return null;
  }
  const { sesionId } = valor;
  if (sesionId !== null && (typeof sesionId !== "string" || !UUID.test(sesionId))) {
    return null;
  }
  const texto = valor.texto.trim();
  if (texto.length === 0 || texto.length > MAX_TEXTO) {
    return null;
  }
  return { sesionId, texto };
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
  const cuerpo = validarCuerpo(crudo);
  if (cuerpo === null) {
    return error(400, "peticion_invalida");
  }

  const resultado = await llamarWorker({ metodo: "POST", ruta: "mensajes", cuerpo });
  if ("error" in resultado) {
    return error(502, "error_asistente");
  }

  const { estado } = resultado;
  const datos = esObjeto(resultado.cuerpo) ? resultado.cuerpo : null;

  if (estado === 200) {
    const mensajeId = datos !== null ? normalizarMensajeId(datos.mensajeId) : null;
    if (
      datos !== null &&
      typeof datos.sesionId === "string" &&
      mensajeId !== null &&
      typeof datos.respuesta === "string"
    ) {
      return NextResponse.json({
        sesionId: datos.sesionId,
        mensajeId,
        respuesta: datos.respuesta.slice(0, MAX_RESPUESTA),
        propuestas: normalizarPropuestas(datos.propuestas),
      });
    }
    return error(502, "error_asistente");
  }
  if (estado === 429) {
    const razon = datos?.razon;
    if (typeof razon === "string" && RAZONES_TOPE.has(razon)) {
      return NextResponse.json({ razon }, { status: 429 });
    }
    return error(502, "error_asistente");
  }
  if (estado === 410) {
    return error(410, "sesion_caducada");
  }
  if (estado === 400 || estado === 404) {
    return error(400, "peticion_invalida");
  }
  if (estado === 504) {
    return error(504, "timeout");
  }
  return error(502, "error_asistente");
}
