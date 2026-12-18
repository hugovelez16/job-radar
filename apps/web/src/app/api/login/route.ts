import { NextResponse, type NextRequest } from "next/server";
import { origenDe } from "../../../lib/auth/origen";
import { NOMBRE_COOKIE, obtenerAcceso } from "../../../lib/auth/acceso";
import { urlDeRedireccion } from "../../../lib/redireccion";

export const dynamic = "force-dynamic";

const MENSAJE_FALLO = "Codigo no valido";

async function leerCodigo(request: NextRequest, esJson: boolean): Promise<string> {
  try {
    if (esJson) {
      const cuerpo: unknown = await request.json();
      const codigo = (cuerpo as { codigo?: unknown } | null)?.codigo;
      return typeof codigo === "string" ? codigo : "";
    }
    const codigo = (await request.formData()).get("codigo");
    return typeof codigo === "string" ? codigo : "";
  } catch {
    return "";
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const esJson = (request.headers.get("content-type") ?? "").includes("application/json");
  const codigo = await leerCodigo(request, esJson);
  const resultado = obtenerAcceso().iniciarSesion(codigo, origenDe(request));

  if (!resultado.ok) {
    if (esJson) {
      return NextResponse.json({ error: MENSAJE_FALLO }, { status: 401 });
    }
    return NextResponse.redirect(urlDeRedireccion(request, "/login?error=1"), 303);
  }

  const respuesta = NextResponse.redirect(urlDeRedireccion(request, "/ofertas"), 303);
  respuesta.cookies.set(NOMBRE_COOKIE, resultado.cookie, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: resultado.maxAgeSeg,
  });
  return respuesta;
}
