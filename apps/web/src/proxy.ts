import { NextResponse, type NextRequest } from "next/server";
import { NOMBRE_COOKIE } from "./lib/auth/acceso";
import { verificarSesion } from "./lib/auth/sesion";
import { urlDeRedireccion } from "./lib/redireccion";

const RUTAS_PUBLICAS = new Set(["/login", "/api/login", "/icon.svg"]);

// Rutas del agente de incidencias: autentican con token Bearer en su propio handler (ADR-0007).
const RUTAS_API_INCIDENCIAS =
  /^\/api\/incidencias\/(?:pendientes|\d+\/(?:informe|estado))$/;

export async function proxy(request: NextRequest): Promise<NextResponse> {
  const { pathname } = request.nextUrl;
  if (RUTAS_PUBLICAS.has(pathname) || RUTAS_API_INCIDENCIAS.test(pathname)) {
    return NextResponse.next();
  }

  // Sin COOKIE_SECRET nada se considera autenticado.
  const secreto = process.env.COOKIE_SECRET;
  const cookie = request.cookies.get(NOMBRE_COOKIE)?.value;
  if (secreto && verificarSesion(secreto, cookie, Date.now())) {
    return NextResponse.next();
  }

  if (pathname === "/api" || pathname.startsWith("/api/")) {
    return new NextResponse(null, { status: 401 });
  }
  return NextResponse.redirect(urlDeRedireccion(request, "/login"), 307);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon\\.ico$|icon\\.svg$).*)"],
};
