import { esPasadaDeManana } from "../bot/manana.js";

export const DIA_DESCUBRIMIENTO = 1; // lunes (0 domingo .. 6 sabado)

const DIAS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function diaSemanaLocal(fecha: Date, zona: string): number {
  const corto = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: zona }).format(fecha);
  return DIAS[corto] ?? -1;
}

/** True en la pasada de la manana del dia de descubrimiento: una vez por semana. */
export function esPasadaDeDescubrimiento(
  inicio: Date,
  horas: readonly string[],
  zona: string,
  dia: number = DIA_DESCUBRIMIENTO,
): boolean {
  return esPasadaDeManana(inicio, horas, zona) && diaSemanaLocal(inicio, zona) === dia;
}
