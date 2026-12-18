import { listarCandidaturas } from "@job-radar/db";
import { NextResponse, type NextRequest } from "next/server";
import { NOMBRE_COOKIE, obtenerAcceso } from "../../../lib/auth/acceso";
import { obtenerDb } from "../../../lib/db";
import { construirFilaCsv, generarCsv } from "../../../lib/ofertas/csv";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  if (!obtenerAcceso().estaAutenticado(request.cookies.get(NOMBRE_COOKIE)?.value)) {
    return new NextResponse(null, { status: 401 });
  }

  const candidaturas = await listarCandidaturas(obtenerDb());
  const csv = generarCsv(candidaturas.map(construirFilaCsv));

  return new NextResponse(csv, {
    status: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": 'attachment; filename="candidaturas.csv"',
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
