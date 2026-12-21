export type TipoEjecucion = "pasada_completa" | "puntuar_pendientes";

export type ResultadoLanzamiento =
  | { resultado: "lanzada" }
  | { resultado: "en_curso" }
  | { resultado: "limite"; hechas: number; maximo: number }
  | { resultado: "no_disponible" }
  | { resultado: "error" };

const ERROR: ResultadoLanzamiento = { resultado: "error" };

function interpretar(cuerpo: unknown): ResultadoLanzamiento {
  if (typeof cuerpo !== "object" || cuerpo === null) {
    return ERROR;
  }
  const datos = cuerpo as Record<string, unknown>;
  switch (datos.resultado) {
    case "lanzada":
      return { resultado: "lanzada" };
    case "en_curso":
      return { resultado: "en_curso" };
    case "no_disponible":
      return { resultado: "no_disponible" };
    case "limite":
      if (typeof datos.hechas === "number" && typeof datos.maximo === "number") {
        return { resultado: "limite", hechas: datos.hechas, maximo: datos.maximo };
      }
      return ERROR;
    default:
      return ERROR;
  }
}

export async function lanzarEjecucion(
  tipo: TipoEjecucion,
  fetchFn: typeof fetch = (...args) => fetch(...args),
): Promise<ResultadoLanzamiento> {
  try {
    const respuesta = await fetchFn("/api/ejecuciones/lanzar", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ tipo }),
    });
    if (respuesta.status !== 200) {
      return ERROR;
    }
    return interpretar(await respuesta.json());
  } catch {
    return ERROR;
  }
}

export function textoResultado(resultado: ResultadoLanzamiento): string {
  switch (resultado.resultado) {
    case "lanzada":
      return "Ejecucion lanzada. Los resultados aparecen abajo al terminar.";
    case "en_curso":
      return "Ya hay una ejecucion en curso.";
    case "limite":
      return `Ya hay ${resultado.hechas} pasadas hoy (maximo ${resultado.maximo}).`;
    case "no_disponible":
      return "El servicio interno no esta disponible.";
    case "error":
      return "No se pudo lanzar la ejecucion.";
  }
}
