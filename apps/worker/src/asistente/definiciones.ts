import { z, type ZodType } from "zod";
import { HERRAMIENTAS_ASISTENTE, type NombreHerramienta } from "./tipos.js";

// Definiciones de las herramientas de lectura del asistente (ADR-0006, punto 2). Este modulo lo
// carga tambien el servidor MCP (proceso hijo): no debe importar `@job-radar/db` ni nada que
// arrastre la base de datos.

// Debe coincidir con `estadoOfertaEnum` de la base de datos (lo comprueba un test).
export const ESTADOS_OFERTA = [
  "nueva",
  "interesa",
  "aplicada",
  "entrevista",
  "descartada",
  "rechazada_por_agente",
] as const;

const id = z.number().int().positive();
const fecha = z.union([z.iso.date(), z.iso.datetime({ offset: true })]);

export const buscarOfertasSchema = z.strictObject({
  texto: z.string().max(100).optional(),
  estado: z.enum(ESTADOS_OFERTA).optional(),
  puntuacion_min: z.number().int().min(0).max(100).optional(),
  puntuacion_max: z.number().int().min(0).max(100).optional(),
  modalidad: z.enum(["remoto", "hibrido", "presencial"]).optional(),
  desde: fecha.optional(),
  orden: z.enum(["puntuacion", "fecha"]).default("puntuacion"),
  limite: z.number().int().min(1).max(20).default(10),
});

export const verOfertaSchema = z.strictObject({ id });
export const verPuntuacionSchema = z.strictObject({ id });

export const contarOfertasSchema = z.strictObject({
  agrupar_por: z.enum(["estado", "modalidad", "rango_puntuacion"]),
  desde: fecha.optional(),
});

export const verPerfilSchema = z.strictObject({});

// Debe coincidir con `ESTADOS_ASISTENTE` de la base de datos (lo comprueba un test). `aplicada`,
// `entrevista` y `rechazada_por_agente` quedan fuera: reflejan acciones reales o del pipeline.
export const ESTADOS_PROPUESTA = ["nueva", "interesa", "descartada"] as const;

export const proponerCambioEstadoSchema = z.strictObject({
  oferta_id: id,
  estado: z.enum(ESTADOS_PROPUESTA),
  motivo: z.string().trim().min(1).max(300),
});

export const proponerRecalculoSchema = z.strictObject({
  oferta_id: id,
  motivo: z.string().trim().min(1).max(300),
});

export interface DefinicionHerramienta {
  nombre: NombreHerramienta;
  descripcion: string;
  esquema: ZodType;
  inputSchema: object;
}

function definir(
  nombre: NombreHerramienta,
  descripcion: string,
  esquema: ZodType,
): DefinicionHerramienta {
  return {
    nombre,
    descripcion,
    esquema,
    inputSchema: z.toJSONSchema(esquema, { io: "input" }),
  };
}

const POR_NOMBRE: Record<NombreHerramienta, DefinicionHerramienta> = {
  buscar_ofertas: definir(
    "buscar_ofertas",
    "Busca ofertas guardadas con filtros opcionales (texto, estado, puntuacion, modalidad, fecha). Devuelve como mucho 20 resultados.",
    buscarOfertasSchema,
  ),
  ver_oferta: definir(
    "ver_oferta",
    "Devuelve los datos de una oferta por su identificador, con su descripcion truncada.",
    verOfertaSchema,
  ),
  ver_puntuacion: definir(
    "ver_puntuacion",
    "Devuelve la puntuacion mas reciente de una oferta con su desglose por variables y penalizaciones.",
    verPuntuacionSchema,
  ),
  contar_ofertas: definir(
    "contar_ofertas",
    "Cuenta ofertas agrupadas por estado, modalidad o rango de puntuacion.",
    contarOfertasSchema,
  ),
  ver_perfil: definir(
    "ver_perfil",
    "Devuelve el perfil de busqueda del propietario (ubicacion, sueldo, prioridades, ambitos y baremo).",
    verPerfilSchema,
  ),
  proponer_cambio_estado: definir(
    "proponer_cambio_estado",
    "Propone cambiar el estado de una oferta a nueva, interesa o descartada, con un motivo breve. No cambia nada: el propietario debe confirmarlo en la web. Rechaza una oferta inexistente, un estado igual al actual y una propuesta duplicada.",
    proponerCambioEstadoSchema,
  ),
  proponer_recalculo: definir(
    "proponer_recalculo",
    "Propone volver a puntuar una oferta que ya tiene puntuacion, con un motivo breve. No cambia nada: el propietario debe confirmarlo en la web. Rechaza una oferta inexistente, una oferta sin puntuacion y una propuesta de recalculo duplicada.",
    proponerRecalculoSchema,
  ),
};

export const DEFINICIONES_HERRAMIENTAS: DefinicionHerramienta[] = HERRAMIENTAS_ASISTENTE.map(
  (nombre) => POR_NOMBRE[nombre],
);
