/**
 * Reparte el tope diario de Claude entre empresas para que una con cientos de ofertas
 * no agote el cupo (issue 209, ADR-0008).
 * Round-robin: la ronda 1 toma la primera oferta de cada empresa, la ronda 2 la segunda, etc.
 * Las empresas van en el orden de su primera aparicion en la lista; dentro de cada empresa
 * se conserva el orden relativo. Funcion pura: no muta la entrada.
 */
export function repartirPorEmpresa<T extends { empresaId: number }>(lista: readonly T[]): T[] {
  // Un Map conserva el orden de insercion: la primera aparicion de cada empresa.
  const porEmpresa = new Map<number, T[]>();
  for (const elemento of lista) {
    const grupo = porEmpresa.get(elemento.empresaId);
    if (grupo === undefined) {
      porEmpresa.set(elemento.empresaId, [elemento]);
    } else {
      grupo.push(elemento);
    }
  }

  const grupos = [...porEmpresa.values()];
  const rondas = grupos.reduce((maximo, grupo) => Math.max(maximo, grupo.length), 0);
  const resultado: T[] = [];
  for (let ronda = 0; ronda < rondas; ronda++) {
    for (const grupo of grupos) {
      const elemento = grupo[ronda];
      if (elemento !== undefined) {
        resultado.push(elemento);
      }
    }
  }
  return resultado;
}
