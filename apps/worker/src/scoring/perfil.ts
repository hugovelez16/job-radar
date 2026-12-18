import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { z } from "zod";

// Esquema del perfil de busqueda (config/perfil.yaml). Los campos no validados
// aqui se conservan tal cual (looseObject) para que el perfil pueda crecer sin
// tocar el worker.
export const perfilSchema = z.looseObject({
  version: z.literal(1),
  ubicacion: z.looseObject({
    aceptadas: z
      .array(
        z.enum([
          "granada_presencial_o_hibrido",
          "remoto_espana",
          "remoto_fuera_de_espana",
        ]),
      )
      .min(1),
  }),
  sueldo: z.looseObject({
    moneda: z.string(),
    minimo_orientativo: z.number().positive(),
  }),
  descartes: z.array(z.string()),
  experiencia_pedida: z.looseObject({
    aviso_sobre_anos: z.number().int().positive(),
  }),
  candidaturas: z
    .looseObject({
      max_envios_dia: z.number().int().positive(),
      pausa_minima_minutos: z.number().int().nonnegative(),
    })
    .optional(),
});

export type Perfil = z.infer<typeof perfilSchema>;

export class PerfilInvalidoError extends Error {
  constructor(detalle: string) {
    super(`Perfil invalido: ${detalle}`);
    this.name = "PerfilInvalidoError";
  }
}

function formatearRuta(ruta: ReadonlyArray<PropertyKey>): string {
  if (ruta.length === 0) {
    return "(raiz)";
  }
  return ruta.map((segmento) => String(segmento)).join(".");
}

export function parsearPerfil(texto: string): Perfil {
  let datos: unknown;
  try {
    datos = parse(texto);
  } catch (error) {
    const motivo = error instanceof Error ? error.message : String(error);
    throw new PerfilInvalidoError(`YAML no valido: ${motivo}`);
  }

  const resultado = perfilSchema.safeParse(datos);
  if (!resultado.success) {
    const incidencias = resultado.error.issues.map(
      (incidencia) => `${formatearRuta(incidencia.path)}: ${incidencia.message}`,
    );
    throw new PerfilInvalidoError(incidencias.join("; "));
  }
  return resultado.data;
}

export function cargarPerfil(ruta: string): Perfil {
  return parsearPerfil(readFileSync(ruta, "utf8"));
}
