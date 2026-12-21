import { NextResponse } from "next/server";
import { TransicionIncidenciaInvalidaError } from "@job-radar/db";
import { z } from "zod";

// Esquemas y utilidades de las rutas de incidencias (ADR-0007). Todo objeto es estricto:
// un campo de mas responde 400.

export const MAXIMO_ENTERO = 2_147_483_647;
const MAXIMO_CUERPO_BYTES = 8192;
const PATRON_CONTROL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const PATRON_URL = /https?:\/\/|www\./i;

export const CLASIFICACIONES = ["codigo", "configuracion", "datos", "externo", "desconocido"] as const;

function textoDelAgente(maximo: number) {
  return z
    .string()
    .min(1)
    .max(maximo)
    .refine((texto) => !PATRON_CONTROL.test(texto), "contiene caracteres de control o invisibles")
    .refine((texto) => !PATRON_URL.test(texto), "contiene una URL");
}

const enteroPositivo = z.int().positive().max(MAXIMO_ENTERO);

export const esquemaInforme = z.discriminatedUnion("tipo", [
  z.strictObject({
    tipo: z.literal("diagnostico"),
    clasificacion: z.enum(CLASIFICACIONES),
    causaProbable: textoDelAgente(400),
    explicacion: textoDelAgente(800),
    accionPropietario: textoDelAgente(400).optional(),
  }),
  z.strictObject({ tipo: z.literal("arreglo_lanzado") }),
]);

export const esquemaEstado = z.union([
  z.strictObject({
    estado: z.enum(["nuevo", "diagnosticando", "explicado", "resuelta", "escalada"]),
  }),
  z.strictObject({ estado: z.literal("issue_creada"), issueNumero: enteroPositivo.optional() }),
  z.strictObject({ estado: z.literal("en_pr"), prNumero: enteroPositivo.optional() }),
  z.strictObject({
    estado: z.literal("observando"),
    shaArreglo: z.string().regex(/^[0-9a-f]{40}$/),
  }),
]);

export type InformeIncidencia = z.infer<typeof esquemaInforme>;
export type EstadoSolicitado = z.infer<typeof esquemaEstado>;

/** Convierte el id de la ruta; null si no es un entero positivo dentro del rango de la base. */
export function parsearIdIncidencia(valor: string): number | null {
  if (!/^\d+$/.test(valor)) {
    return null;
  }
  const id = Number(valor);
  return id > 0 && id <= MAXIMO_ENTERO ? id : null;
}

export function respuestaError(codigo: string, status: number): NextResponse {
  return NextResponse.json({ error: codigo }, { status });
}

/** Traduce los errores de transicion de la base a 404 o 409; el resto se relanza. */
export function respuestaDeErrorTransicion(error: unknown): NextResponse {
  if (error instanceof TransicionIncidenciaInvalidaError) {
    if (error.motivo === "inexistente") {
      return respuestaError("no_encontrada", 404);
    }
    return respuestaError("transicion_no_permitida", 409);
  }
  throw error;
}

// Lee el cuerpo sin superar el tope en bytes, sin cargarlo entero antes de comprobarlo.
async function leerTextoLimitado(request: Request): Promise<string | null> {
  if (!request.body) {
    return "";
  }
  const lector = request.body.getReader();
  const trozos: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await lector.read();
    if (done) {
      break;
    }
    total += value.byteLength;
    if (total > MAXIMO_CUERPO_BYTES) {
      await lector.cancel();
      return null;
    }
    trozos.push(value);
  }
  return Buffer.concat(trozos).toString("utf8");
}

export type ResultadoCuerpo<T> = { ok: true; datos: T } | { ok: false; respuesta: NextResponse };

/** Valida el cuerpo JSON contra el esquema: 413 si supera el tope, 400 si no encaja. */
export async function leerCuerpo<S extends z.ZodType>(
  request: Request,
  esquema: S,
): Promise<ResultadoCuerpo<z.output<S>>> {
  const texto = await leerTextoLimitado(request);
  if (texto === null) {
    return { ok: false, respuesta: respuestaError("cuerpo_demasiado_grande", 413) };
  }
  let valor: unknown;
  try {
    valor = JSON.parse(texto);
  } catch {
    return { ok: false, respuesta: respuestaError("cuerpo_invalido", 400) };
  }
  const resultado = esquema.safeParse(valor);
  if (!resultado.success) {
    return { ok: false, respuesta: respuestaError("cuerpo_invalido", 400) };
  }
  return { ok: true, datos: resultado.data as z.output<S> };
}
