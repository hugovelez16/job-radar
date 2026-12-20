import { guardarEstadoYNotas } from "@job-radar/db";
import { NextResponse, type NextRequest } from "next/server";
import { NOMBRE_COOKIE, obtenerAcceso } from "../../../../lib/auth/acceso";
import { obtenerDb } from "../../../../lib/db";
import { parsearFormulario } from "../../../../lib/ofertas/formulario";
import { urlDeRedireccion } from "../../../../lib/redireccion";

export const dynamic = "force-dynamic";

const PATRON_ID = /^\d+$/;
// Maximo de una columna integer de PostgreSQL.
const ID_MAXIMO = 2_147_483_647;

interface Contexto {
  params: Promise<{ id: string }>;
}

export async function POST(request: NextRequest, { params }: Contexto): Promise<NextResponse> {
  if (!obtenerAcceso().estaAutenticado(request.cookies.get(NOMBRE_COOKIE)?.value)) {
    return new NextResponse(null, { status: 401 });
  }

  const { id } = await params;
  const numero = Number(id);
  if (!PATRON_ID.test(id) || numero <= 0 || numero > ID_MAXIMO) {
    return new NextResponse(null, { status: 404 });
  }

  let campos: FormData;
  try {
    campos = await request.formData();
  } catch {
    return NextResponse.redirect(
      urlDeRedireccion(request, `/ofertas/${numero}?error=formulario_invalido`),
      303,
    );
  }

  const resultado = parsearFormulario(campos);
  if (!resultado.ok) {
    return NextResponse.redirect(
      urlDeRedireccion(request, `/ofertas/${numero}?error=${resultado.codigo}`),
      303,
    );
  }

  const guardada = await guardarEstadoYNotas(obtenerDb(), numero, {
    estado: resultado.estado,
    notas: resultado.notas,
  });
  if (!guardada) {
    return new NextResponse(null, { status: 404 });
  }

  return NextResponse.redirect(urlDeRedireccion(request, `/ofertas/${numero}`), 303);
}
