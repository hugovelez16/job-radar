import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { z } from "zod";
import { describirError } from "../incidencias/paquete.js";
import { secretosDeEntorno } from "../incidencias/sanear.js";
import { PerfilInvalidoError } from "../scoring/perfil.js";

export interface LimitesCandidaturas {
  maxEnviosDia: number;
  pausaMinimaMinutos: number;
}

const limitesCandidaturasSchema = z.looseObject({
  candidaturas: z.looseObject({
    max_envios_dia: z.number().int().positive().max(10),
    pausa_minima_minutos: z.number().int().nonnegative(),
  }),
});

/** Extrae y valida la seccion `candidaturas` de un objeto de perfil ya parseado. */
export function leerLimitesCandidaturas(datos: unknown): LimitesCandidaturas {
  const resultado = limitesCandidaturasSchema.safeParse(datos);
  if (!resultado.success) {
    const detalle = resultado.error.issues
      .map((i) => `${i.path.map(String).join(".") || "(raiz)"}: ${i.message}`)
      .join("; ");
    throw new PerfilInvalidoError(detalle);
  }
  return {
    maxEnviosDia: resultado.data.candidaturas.max_envios_dia,
    pausaMinimaMinutos: resultado.data.candidaturas.pausa_minima_minutos,
  };
}

/** Carga `config/perfil.yaml` (o la ruta indicada) y valida los limites de `candidaturas`. */
export function cargarLimitesCandidaturas(ruta = "config/perfil.yaml"): LimitesCandidaturas {
  let datos: unknown;
  try {
    datos = parse(readFileSync(ruta, "utf8"));
  } catch (error) {
    const motivo = describirError(error, secretosDeEntorno(process.env));
    throw new PerfilInvalidoError(`YAML no valido: ${motivo}`);
  }
  return leerLimitesCandidaturas(datos);
}
