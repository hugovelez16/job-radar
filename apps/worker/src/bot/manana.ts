// Decide si una pasada es la de la manana (la primera hora configurada) en la zona indicada.

const formateadores = new Map<string, Intl.DateTimeFormat>();

function formateadorHora(zona: string): Intl.DateTimeFormat {
  let formato = formateadores.get(zona);
  if (!formato) {
    formato = new Intl.DateTimeFormat("en-US", {
      timeZone: zona,
      hour: "2-digit",
      hourCycle: "h23",
    });
    formateadores.set(zona, formato);
  }
  return formato;
}

function horaLocal(instante: Date, zona: string): number {
  const parte = formateadorHora(zona)
    .formatToParts(instante)
    .find((p) => p.type === "hour");
  return parte ? Number(parte.value) : Number.NaN;
}

/**
 * True si la hora local de `inicio` en `zona` coincide con la HH de horas[0].
 * Solo se compara la hora: 08:30 cuenta como la pasada de las 08:00.
 */
export function esPasadaDeManana(
  inicio: Date,
  horas: readonly string[],
  zona: string,
): boolean {
  const primera = horas[0];
  if (primera === undefined) {
    return false;
  }
  const hh = Number(primera.slice(0, 2));
  return horaLocal(inicio, zona) === hh;
}
