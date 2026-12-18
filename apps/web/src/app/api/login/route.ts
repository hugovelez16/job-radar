import { NextResponse, type NextRequest } from "next/server";
import { origenDe } from "../../../lib/auth/origen";
import { NOMBRE_COOKIE, obtenerAcceso } from "../../../lib/auth/acceso";
import { urlDeRedireccion } from "../../../lib/redireccion";

export const dynamic = "force-dynamic";

const MENSAJE_FALLO = "Codigo no valido";
const HOSTS_LOCALES = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

function requiereCookieSegura(destino: URL, nodeEnv: string | undefined): boolean {
  if (nodeEnv !== "development") {
    return true;
  }
  return !(destino.protocol === "http:" && HOSTS_LOCALES.has(destino.hostname));
}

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

  const destino = urlDeRedireccion(request, "/ofertas");
  const respuesta = NextResponse.redirect(destino, 303);
  respuesta.cookies.set(NOMBRE_COOKIE, resultado.cookie, {
    httpOnly: true,
    secure: requiereCookieSegura(destino, process.env.NODE_ENV),
    sameSite: "lax",
    path: "/",
    maxAge: resultado.maxAgeSeg,
  });
  return respuesta;
}
