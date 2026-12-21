import type { Avisador } from "../bot/avisar-error.js";
import type { ResumenPasada } from "../run.js";
import type { AvisadorIncidencias, ContextoFallo } from "./emisor.js";

const PREFIJO_AVISO = "[WARNING]";

// Contexto de una pasada para sus incidencias: ejecucion, empresas con fallo y ofertas tratadas.
// Los mensajes "[WARNING]" son avisos de calidad, no fallos de la empresa.
export function contextoDeResumen(resumen: ResumenPasada): ContextoFallo {
  const empresasConFallo = new Set(
    resumen.errores
      .filter((error) => error.empresaId > 0 && !error.mensaje.startsWith(PREFIJO_AVISO))
      .map((error) => error.empresaId),
  );
  return {
    ejecucionId: resumen.ejecucionId,
    contadores: {
      empresasConError: empresasConFallo.size,
      ofertasProcesadas:
        resumen.ofertasExtraidas + resumen.ofertasDescartadas + resumen.ofertasSinPuntuar,
    },
  };
}

// Avisador que anade el contexto de la pasada a cada fallo. La recuperacion no lo necesita.
export function avisadorConContexto(
  avisador: AvisadorIncidencias,
  contexto: ContextoFallo,
): Avisador {
  return {
    fallo: (causa, detalle) => avisador.fallo(causa, detalle, contexto),
    recuperada: (causa) => avisador.recuperada(causa),
  };
}
