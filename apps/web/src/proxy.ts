import { NextResponse, type NextRequest } from "next/server";
import { NOMBRE_COOKIE } from "./lib/auth/acceso";
import { verificarSesion } from "./lib/auth/sesion";

const RUTAS_PUBLICAS = new Set(["/login", "/api/login"]);

export async function proxy(request: NextRequest): Promise<NextResponse> {
  const { pathname } = request.nextUrl;
  if (RUTAS_PUBLICAS.has(pathname)) {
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
  return NextResponse.redirect(new URL("/login", request.url), 307);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
