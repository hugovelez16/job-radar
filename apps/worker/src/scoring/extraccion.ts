import { z } from "zod";
import type { OfertaNormalizada } from "../connectors/types.js";
import { normalizarTexto } from "./texto.js";

// Extraccion estructurada y valoracion en una sola llamada (ADR-0008).

// Version del esquema y del prompt de extraccion; subirla al cambiar cualquiera de los dos.
export const VERSION_EXTRACCION = 2;

export const ZONAS = [
  "granada",
  "andalucia",
  "espana",
  "europa",
  "remoto_espana",
  "remoto_europa",
  "remoto_global",
  "fuera_de_europa",
  "remoto_fuera_de_europa",
] as const;
export const MODALIDADES = ["presencial", "hibrido", "remoto"] as const;
export const PERIODOS_SUELDO = ["ano", "mes", "dia", "hora"] as const;
export const CONTRATOS = [
  "indefinido",
  "temporal_con_opcion_a_indefinido",
  "temporal",
  "freelance",
] as const;
export const NIVELES_IDIOMA = ["basico", "intermedio", "avanzado", "nativo"] as const;
export const NIVELES_PUESTO = [
  "junior",
  "medio",
  "senior",
  "direccion_tecnica",
  "desconocido",
] as const;
export const CLAVES_EVIDENCIA = [
  "ubicacion",
  "modalidad",
  "sueldo",
  "experiencia",
  "nivel_puesto",
  "idiomas",
  "contrato",
  "requisitos",
] as const;

// Valores cerrados de la valoracion (docs/producto/baremo-de-puntuacion.md).
export const PUESTOS = ["prioritario", "aceptable", "baja_prioridad", "fuera"] as const;
export const APRENDIZAJES = ["alto", "medio", "bajo"] as const;
export const TIPOS_EMPRESA = ["preferida", "posible", "otra", "desconocida"] as const;
export const REGIONES = ["compatible", "no_compatible", "desconocida"] as const;
export const HUSOS = ["compatible", "no_compatible", "desconocida"] as const;

export const LONGITUD_MAXIMA_CITA = 160;

const sueldoSchema = z.number().int().min(1).max(10_000_000);
const experienciaSchema = z.number().int().min(0).max(30);
const citaSchema = z.string().min(1).max(LONGITUD_MAXIMA_CITA);

const idiomaExigidoSchema = z.strictObject({
  idioma: z.string().regex(/^[a-z]{2}$/),
  nivel: z.enum(NIVELES_IDIOMA).nullable(),
  obligatorio: z.boolean(),
});

const evidenciasSchema = z.strictObject({
  ubicacion: citaSchema.nullable(),
  modalidad: citaSchema.nullable(),
  sueldo: citaSchema.nullable(),
  experiencia: citaSchema.nullable(),
  nivel_puesto: citaSchema.nullable(),
  idiomas: citaSchema.nullable(),
  contrato: citaSchema.nullable(),
  requisitos: citaSchema.nullable(),
});

export const datosExtraidosSchema = z
  .strictObject({
    zona_ubicacion: z.enum(ZONAS).nullable(),
    ubicacion_normalizada: z.string().min(1).max(120).nullable(),
    modalidad: z.enum(MODALIDADES).nullable(),
    sueldo_min: sueldoSchema.nullable(),
    sueldo_max: sueldoSchema.nullable(),
    sueldo_moneda: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .nullable(),
    sueldo_periodo: z.enum(PERIODOS_SUELDO).nullable(),
    experiencia_anos_min: experienciaSchema.nullable(),
    experiencia_anos_max: experienciaSchema.nullable(),
    nivel_puesto: z.enum(NIVELES_PUESTO),
    idiomas_exigidos: z.array(idiomaExigidoSchema).max(10),
    contrato: z.enum(CONTRATOS).nullable(),
    requisitos_obligatorios: z.array(citaSchema).max(15),
    requisitos_deseables: z.array(citaSchema).max(15),
    evidencias: evidenciasSchema,
  })
  .superRefine((datos, ctx) => {
    const { sueldo_min: min, sueldo_max: max } = datos;
    if (min !== null && max !== null && min > max) {
      ctx.addIssue({ code: "custom", path: ["sueldo_min"], message: "sueldo_min mayor que sueldo_max" });
    }
    if ((min !== null || max !== null) && datos.sueldo_moneda === null) {
      ctx.addIssue({ code: "custom", path: ["sueldo_moneda"], message: "sueldo sin moneda" });
    }
    if ((min !== null || max !== null) && datos.sueldo_periodo === null) {
      ctx.addIssue({ code: "custom", path: ["sueldo_periodo"], message: "sueldo sin periodo" });
    }
    const { experiencia_anos_min: expMin, experiencia_anos_max: expMax } = datos;
    if (expMin !== null && expMax !== null && expMin > expMax) {
      ctx.addIssue({
        code: "custom",
        path: ["experiencia_anos_min"],
        message: "experiencia_anos_min mayor que experiencia_anos_max",
      });
    }
  });

export const valoracionSchema = z.strictObject({
  puesto: z.enum(PUESTOS),
  aprendizaje: z.enum(APRENDIZAJES),
  tipo_empresa: z.enum(TIPOS_EMPRESA),
  region_contratacion: z.enum(REGIONES),
  huso_horario: z.enum(HUSOS),
  motivos: z.array(z.string().max(300)).min(1).max(5),
});

// Veredicto, motivo_veredicto y resumen se retiran de valoracion antes de validar (claude.ts).
export const salidaExtraccionSchema = z.strictObject({
  datos_extraidos: datosExtraidosSchema,
  valoracion: valoracionSchema,
});

export type DatosExtraidos = z.infer<typeof datosExtraidosSchema>;
export type Valoracion = z.infer<typeof valoracionSchema>;

function colapsar(texto: string): string {
  return normalizarTexto(texto).replace(/\s+/g, " ").trim();
}

// Avisos de las citas que no aparecen en la oferta. Nunca lanza ni descarta datos, y el aviso
// no repite la cita (puede ser texto adversario).
export function verificarEvidencias(datos: DatosExtraidos, oferta: OfertaNormalizada): string[] {
  const partes = [oferta.titulo, oferta.ubicacion];
  if (oferta.sueldo) {
    partes.push(oferta.sueldo);
  }
  partes.push(oferta.texto);
  const pajar = colapsar(partes.join(" "));

  const avisos: string[] = [];
  for (const clave of CLAVES_EVIDENCIA) {
    const cita = datos.evidencias[clave];
    if (cita === null) {
      continue;
    }
    if (!pajar.includes(colapsar(cita))) {
      avisos.push(`evidencia de ${clave} no aparece en la oferta`);
    }
  }
  return avisos;
}
