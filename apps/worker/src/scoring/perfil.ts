import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { z } from "zod";

// Niveles de ubicacion que el perfil puede aceptar (filtro duro).
export const NIVELES_ACEPTABLES = [
  "granada",
  "andalucia",
  "espana",
  "europa",
  "remoto_espana",
  "remoto_europa",
  "remoto_global",
] as const;

export const PRIORIDADES = ["aprender", "sueldo", "estabilidad", "flexibilidad"] as const;

// Variables del baremo, en el orden en que aparecen en el desglose.
export const VARIABLES_BAREMO = [
  "puesto",
  "aprendizaje",
  "ubicacion",
  "ambitos",
  "sueldo",
  "tipo_empresa",
  "contrato",
  "experiencia",
] as const;

export type NivelAceptable = (typeof NIVELES_ACEPTABLES)[number];
export type NivelUbicacion =
  | NivelAceptable
  | "fuera_de_europa"
  | "remoto_fuera_de_europa"
  | "desconocida";
export type VariableBaremo = (typeof VARIABLES_BAREMO)[number];

const palabrasDeZona = z.array(z.string().min(1)).min(1);
const factor = z.number().min(0).max(1);
const puntosPenalizacion = z.number().int().min(0).max(100);

// Juego de pesos de una prioridad: ocho variables enteras de 0 a 100 que suman 100.
const juegoPesos = z
  .strictObject({
    puesto: z.number().int().min(0).max(100),
    aprendizaje: z.number().int().min(0).max(100),
    ubicacion: z.number().int().min(0).max(100),
    ambitos: z.number().int().min(0).max(100),
    sueldo: z.number().int().min(0).max(100),
    tipo_empresa: z.number().int().min(0).max(100),
    contrato: z.number().int().min(0).max(100),
    experiencia: z.number().int().min(0).max(100),
  })
  .superRefine((juego, ctx) => {
    const suma = VARIABLES_BAREMO.reduce((total, variable) => total + juego[variable], 0);
    if (suma !== 100) {
      ctx.addIssue({
        code: "custom",
        message: `los pesos suman ${suma}, deben sumar 100`,
      });
    }
  });

// Esquema del perfil de busqueda (config/perfil.yaml). Los campos no validados
// aqui se conservan tal cual (looseObject) para que el perfil pueda crecer sin
// tocar el worker.
export const perfilSchema = z
  .looseObject({
    version: z.literal(1),
    ubicacion: z.looseObject({
      aceptadas: z.array(z.enum(NIVELES_ACEPTABLES)).min(1),
      zonas: z.looseObject({
        granada: palabrasDeZona,
        andalucia: palabrasDeZona,
        espana: palabrasDeZona,
        europa: palabrasDeZona,
        fuera_de_europa: palabrasDeZona,
      }),
      // Terminos que, en la misma parte, anulan fuera_de_europa ("Cordoba, Argentina" no, "Remote - US or Europe" si).
      europa_explicita: palabrasDeZona,
      // Ultimo tramo tras la coma que identifica un estado de EE. UU. o una provincia de Canada.
      sufijos_estado_fuera_de_europa: z.array(z.string()),
    }),
    sueldo: z.looseObject({
      moneda: z.string(),
      minimo_orientativo: z.number().positive(),
    }),
    descartes: z.array(z.string()),
    prioridad_principal: z.enum(PRIORIDADES),
    ambitos_que_suben_puntuacion: z.array(
      z.object({
        nombre: z.string().min(1),
        palabras_clave: z.array(z.string().min(1)).min(1),
      }),
    ),
    experiencia_pedida: z.looseObject({
      aviso_sobre_anos: z.number().int().positive(),
      descartar_desde_anos: z.number().int().positive(),
      niveles_descartados: z.array(z.enum(["junior", "medio", "senior", "direccion_tecnica"])),
    }),
    avisos: z
      .looseObject({
        errores: z.looseObject({ ventana_horas: z.number().positive() }).optional(),
      })
      .optional(),
    baremo: z.looseObject({
      pesos: z.partialRecord(z.enum(PRIORIDADES), juegoPesos),
      factores: z.object({
        ubicacion: z.object({
          granada: factor,
          remoto_espana: factor,
          remoto_europa: factor,
          andalucia: factor,
          remoto_global: factor,
          espana: factor,
          europa: factor,
          desconocida: factor,
        }),
        puesto: z.object({
          prioritario: factor,
          aceptable: factor,
          baja_prioridad: factor,
          fuera: factor,
        }),
        aprendizaje: z.object({ alto: factor, medio: factor, bajo: factor }),
        tipo_empresa: z.object({
          preferida: factor,
          posible: factor,
          otra: factor,
          desconocida: factor,
        }),
        contrato: z.object({
          indefinido: factor,
          temporal_con_opcion_a_indefinido: factor,
          temporal: factor,
          freelance: factor,
          desconocido: factor,
        }),
        ambitos: z.object({ ninguno: factor, uno: factor, dos_o_mas: factor }),
      }),
      sueldo: z.looseObject({
        objetivo: z.number().positive(),
        sin_dato: factor,
        tipos_de_cambio: z.record(z.string().regex(/^[A-Z]{3}$/), z.number().positive()),
      }),
      experiencia: z.looseObject({
        resta_por_ano: factor,
      }),
      penalizaciones: z.object({
        idioma_no_compatible: puntosPenalizacion,
        region_no_compatible: puntosPenalizacion,
        huso_no_compatible: puntosPenalizacion,
      }),
    }),
  })
  .superRefine((perfil, ctx) => {
    const prioridad = perfil.prioridad_principal;
    if (perfil.baremo.pesos[prioridad] === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["baremo", "pesos", prioridad],
        message: `falta el juego de pesos de la prioridad_principal (${prioridad})`,
      });
    }

    const objetivo = perfil.baremo.sueldo.objetivo;
    const minimo = perfil.sueldo.minimo_orientativo;
    if (objetivo <= minimo) {
      ctx.addIssue({
        code: "custom",
        path: ["baremo", "sueldo", "objetivo"],
        message: `debe ser mayor que sueldo.minimo_orientativo (${minimo})`,
      });
    }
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
