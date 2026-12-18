import { z } from "zod";

const perfilSchema = z.object({
  puestos: z.object({
    prioritarios: z.array(z.string()).default([]),
    aceptables: z.array(z.string()).default([]),
  }),
});

/** Terminos de busqueda: puestos prioritarios y luego aceptables, sin vacios ni duplicados. */
export function terminosDeBusqueda(perfil: unknown): string[] {
  const parsed = perfilSchema.safeParse(perfil);
  if (!parsed.success) {
    return [];
  }
  const { prioritarios, aceptables } = parsed.data.puestos;
  const vistos = new Set<string>();
  const terminos: string[] = [];
  for (const bruto of [...prioritarios, ...aceptables]) {
    const termino = bruto.trim();
    const clave = termino.toLowerCase();
    if (termino === "" || vistos.has(clave)) {
      continue;
    }
    vistos.add(clave);
    terminos.push(termino);
  }
  return terminos;
}
