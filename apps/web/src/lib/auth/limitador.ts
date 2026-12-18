export interface Limitador {
  // Registra un intento de la clave y devuelve false si supera el maximo en la ventana.
  // Los intentos bloqueados no se registran.
  permitir(clave: string, ahoraMs: number): boolean;
  // Indica si la clave ya alcanzo el maximo en la ventana, sin registrar nada.
  bloqueado(clave: string, ahoraMs: number): boolean;
  // Registra un intento de la clave sin comprobar el maximo.
  registrar(clave: string, ahoraMs: number): void;
  // Reinicia el contador de la clave.
  exito(clave: string): void;
  // Numero de claves en memoria (para pruebas y diagnostico).
  tamano(): number;
}

const MAX_CLAVES_POR_DEFECTO = 10_000;

export function crearLimitador(opciones: {
  max: number;
  ventanaMs: number;
  maxClaves?: number;
}): Limitador {
  const intentos = new Map<string, number[]>();
  const maxClaves = opciones.maxClaves ?? MAX_CLAVES_POR_DEFECTO;

  function vigentesDe(clave: string, ahoraMs: number): number[] {
    return (intentos.get(clave) ?? []).filter(
      (instante) => instante > ahoraMs - opciones.ventanaMs,
    );
  }

  // Elimina las claves sin intentos dentro de la ventana.
  function purgar(ahoraMs: number): void {
    for (const [clave, instantes] of intentos) {
      if (!instantes.some((instante) => instante > ahoraMs - opciones.ventanaMs)) {
        intentos.delete(clave);
      }
    }
  }

  // Si se supera el tope, purga y descarta las claves mas antiguas (orden de insercion).
  function limitarTamano(ahoraMs: number): void {
    if (intentos.size <= maxClaves) {
      return;
    }
    purgar(ahoraMs);
    for (const clave of intentos.keys()) {
      if (intentos.size <= maxClaves) {
        break;
      }
      intentos.delete(clave);
    }
  }

  function guardar(clave: string, instantes: number[], ahoraMs: number): void {
    // Reinsertar mueve la clave al final: las mas antiguas quedan primero.
    intentos.delete(clave);
    intentos.set(clave, instantes);
    limitarTamano(ahoraMs);
  }

  return {
    permitir(clave, ahoraMs) {
      purgar(ahoraMs);
      const vigentes = vigentesDe(clave, ahoraMs);
      if (vigentes.length >= opciones.max) {
        guardar(clave, vigentes, ahoraMs);
        return false;
      }
      vigentes.push(ahoraMs);
      guardar(clave, vigentes, ahoraMs);
      return true;
    },
    bloqueado(clave, ahoraMs) {
      return vigentesDe(clave, ahoraMs).length >= opciones.max;
    },
    registrar(clave, ahoraMs) {
      const vigentes = vigentesDe(clave, ahoraMs);
      vigentes.push(ahoraMs);
      guardar(clave, vigentes, ahoraMs);
    },
    exito(clave) {
      intentos.delete(clave);
    },
    tamano() {
      return intentos.size;
    },
  };
}
