// Parada ordenada del worker: senal de cancelacion para las pasadas y espera acotada a que
// cierren su ejecucion antes de que se cierre la base de datos.

const ESPERA_POR_DEFECTO_MS = 5000;

export interface OpcionesApagado {
  // Espera maxima a las ejecuciones en curso antes de cerrarlas desde fuera.
  esperaMs?: number;
}

export interface Apagado {
  // Se aborta al empezar el apagado.
  senal: AbortSignal;
  // Anota una ejecucion en curso y devuelve la misma promesa.
  rastrear<T>(ejecucion: Promise<T>): Promise<T>;
  // Aborta la senal y espera a las ejecuciones anotadas. Si no terminan a tiempo llama a
  // `cerrarPendientes`. Nunca rechaza.
  interrumpir(cerrarPendientes: () => Promise<unknown>): Promise<void>;
}

export function crearApagado(opciones: OpcionesApagado = {}): Apagado {
  const esperaMs = opciones.esperaMs ?? ESPERA_POR_DEFECTO_MS;
  const controlador = new AbortController();
  const enCurso = new Set<Promise<void>>();

  return {
    senal: controlador.signal,
    rastrear<T>(ejecucion: Promise<T>): Promise<T> {
      const retirar = (): void => {
        enCurso.delete(seguimiento);
      };
      const seguimiento: Promise<void> = ejecucion.then(retirar, retirar);
      enCurso.add(seguimiento);
      return ejecucion;
    },
    async interrumpir(cerrarPendientes) {
      controlador.abort();
      if (enCurso.size === 0) {
        return;
      }
      let temporizador: NodeJS.Timeout | undefined;
      const agotado = new Promise<boolean>((resolver) => {
        temporizador = setTimeout(() => resolver(true), esperaMs);
      });
      const sinTiempo = await Promise.race([
        Promise.all(enCurso).then(() => false),
        agotado,
      ]);
      clearTimeout(temporizador);
      if (!sinTiempo) {
        return;
      }
      try {
        await cerrarPendientes();
      } catch {
        // El arranque siguiente cierra las ejecuciones que queden sin fin.
      }
    },
  };
}
