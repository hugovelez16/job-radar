import { describe, expect, it, vi } from "vitest";
import { lanzarEjecucion, textoResultado, type ResultadoLanzamiento } from "./lanzar";

const RUTA = "/api/ejecuciones/lanzar";

function respuestaJson(estado: number, cuerpo: unknown): Response {
  return new Response(JSON.stringify(cuerpo), {
    status: estado,
    headers: { "content-type": "application/json" },
  });
}

function fetchQueDevuelve(respuesta: Response) {
  return vi.fn<typeof fetch>(async () => respuesta);
}

describe("lanzarEjecucion", () => {
  it("hace POST a /api/ejecuciones/lanzar con el tipo en JSON", async () => {
    const fetchFn = fetchQueDevuelve(respuestaJson(200, { resultado: "lanzada" }));

    await lanzarEjecucion("pasada_completa", fetchFn);

    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [entrada, init] = fetchFn.mock.calls[0] ?? [];
    expect(String(entrada)).toBe(RUTA);
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("content-type")).toBe("application/json");
    expect(JSON.parse(String(init?.body))).toEqual({ tipo: "pasada_completa" });
  });

  it("envia tipo puntuar_pendientes tal cual", async () => {
    const fetchFn = fetchQueDevuelve(respuestaJson(200, { resultado: "lanzada" }));

    await lanzarEjecucion("puntuar_pendientes", fetchFn);

    const [, init] = fetchFn.mock.calls[0] ?? [];
    expect(JSON.parse(String(init?.body))).toEqual({ tipo: "puntuar_pendientes" });
  });

  it.each<[ResultadoLanzamiento]>([
    [{ resultado: "lanzada" }],
    [{ resultado: "en_curso" }],
    [{ resultado: "limite", hechas: 2, maximo: 2 }],
    [{ resultado: "no_disponible" }],
  ])("con 200 y %j devuelve ese resultado", async (esperado) => {
    const fetchFn = fetchQueDevuelve(respuestaJson(200, esperado));

    expect(await lanzarEjecucion("pasada_completa", fetchFn)).toEqual(esperado);
  });

  it("con 200 y resultado desconocido devuelve error", async () => {
    const fetchFn = fetchQueDevuelve(respuestaJson(200, { resultado: "otra_cosa" }));

    expect(await lanzarEjecucion("pasada_completa", fetchFn)).toEqual({ resultado: "error" });
  });

  it("con 200 y limite sin hechas o maximo devuelve error", async () => {
    const fetchFn = fetchQueDevuelve(respuestaJson(200, { resultado: "limite" }));

    expect(await lanzarEjecucion("pasada_completa", fetchFn)).toEqual({ resultado: "error" });
  });

  it("con 200 y cuerpo que no es JSON devuelve error", async () => {
    const fetchFn = fetchQueDevuelve(new Response("<html>proxy</html>", { status: 200 }));

    expect(await lanzarEjecucion("puntuar_pendientes", fetchFn)).toEqual({ resultado: "error" });
  });

  it("con 200 y cuerpo null devuelve error", async () => {
    const fetchFn = fetchQueDevuelve(respuestaJson(200, null));

    expect(await lanzarEjecucion("puntuar_pendientes", fetchFn)).toEqual({ resultado: "error" });
  });

  it.each([401, 409, 500, 502])("con %i devuelve error", async (estado) => {
    const fetchFn = fetchQueDevuelve(respuestaJson(estado, { error: "algo" }));

    expect(await lanzarEjecucion("pasada_completa", fetchFn)).toEqual({ resultado: "error" });
  });

  it("con error de red (fetch rechaza) devuelve error y no lanza excepcion", async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => {
      throw new TypeError("fallo de red");
    });

    await expect(lanzarEjecucion("pasada_completa", fetchFn)).resolves.toEqual({
      resultado: "error",
    });
  });
});

describe("textoResultado", () => {
  it("lanzada indica que los resultados aparecen abajo al terminar", () => {
    expect(textoResultado({ resultado: "lanzada" })).toBe(
      "Ejecucion lanzada. Los resultados aparecen abajo al terminar.",
    );
  });

  it("en_curso indica que ya hay una ejecucion en curso", () => {
    expect(textoResultado({ resultado: "en_curso" })).toBe("Ya hay una ejecucion en curso.");
  });

  it("limite muestra las pasadas hechas y el maximo", () => {
    expect(textoResultado({ resultado: "limite", hechas: 2, maximo: 2 })).toBe(
      "Ya hay 2 pasadas hoy (maximo 2).",
    );
  });

  it("limite con 3 pasadas y maximo 5 muestra esos valores", () => {
    expect(textoResultado({ resultado: "limite", hechas: 3, maximo: 5 })).toBe(
      "Ya hay 3 pasadas hoy (maximo 5).",
    );
  });

  it("limite refleja los valores que llegan, no un texto fijo", () => {
    expect(textoResultado({ resultado: "limite", hechas: 1, maximo: 3 })).toBe(
      "Ya hay 1 pasadas hoy (maximo 3).",
    );
  });

  it("no_disponible indica que el servicio interno no esta disponible", () => {
    expect(textoResultado({ resultado: "no_disponible" })).toBe(
      "El servicio interno no esta disponible.",
    );
  });

  it("error indica que no se pudo lanzar la ejecucion", () => {
    expect(textoResultado({ resultado: "error" })).toBe("No se pudo lanzar la ejecucion.");
  });

  it("ningun texto contiene emojis ni la palabra undefined", () => {
    const todos: ResultadoLanzamiento[] = [
      { resultado: "lanzada" },
      { resultado: "en_curso" },
      { resultado: "limite", hechas: 2, maximo: 2 },
      { resultado: "no_disponible" },
      { resultado: "error" },
    ];
    for (const r of todos) {
      const texto = textoResultado(r);
      expect(texto).not.toContain("undefined");
      expect(/\p{Extended_Pictographic}/u.test(texto)).toBe(false);
    }
  });
});
