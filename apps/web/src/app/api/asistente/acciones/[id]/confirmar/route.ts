import type { NextRequest } from "next/server";
import { resolverAccionAsistente } from "../../../../../../lib/asistente/accion-ruta";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  contexto: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await contexto.params;
  return resolverAccionAsistente("confirmar", request, id);
}
