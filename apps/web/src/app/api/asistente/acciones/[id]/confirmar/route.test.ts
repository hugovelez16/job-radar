import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";
import { resolverAccionAsistente } from "../../../../../../lib/asistente/accion-ruta";
import { POST } from "./route";

vi.mock("../../../../../../lib/asistente/accion-ruta", () => ({
  resolverAccionAsistente: vi.fn(),
}));

describe("POST /api/asistente/acciones/[id]/confirmar", () => {
  it("delega en resolverAccionAsistente con la accion confirmar y el id de ruta", async () => {
    const esperada = new Response(null, { status: 204 });
    vi.mocked(resolverAccionAsistente).mockResolvedValue(esperada);
    const request = new NextRequest("http://localhost/api/asistente/acciones/7/confirmar", {
      method: "POST",
    });

    const respuesta = await POST(request, { params: Promise.resolve({ id: "7" }) });

    expect(respuesta).toBe(esperada);
    expect(resolverAccionAsistente).toHaveBeenCalledWith("confirmar", request, "7");
  });
});
