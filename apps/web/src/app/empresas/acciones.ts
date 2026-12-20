"use server";

import { actualizarEstadoEmpresa, type EstadoDecisionEmpresa } from "@job-radar/db";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { NOMBRE_COOKIE, obtenerAcceso } from "../../lib/auth/acceso";
import { obtenerDb } from "../../lib/db";

const PATRON_ID = /^[1-9]\d*$/;
// Maximo de una columna integer de PostgreSQL.
const ID_MAXIMO = 2_147_483_647;
const MENSAJE_NO_AUTORIZADO = "Sesion no valida. Vuelve a iniciar sesion.";
const MENSAJE_DATOS_INVALIDOS = "La solicitud no es valida.";
const MENSAJE_NO_DISPONIBLE = "La empresa ya no esta disponible para cambiar de estado.";

export type ResultadoDecisionEmpresa =
  | { ok: true; empresaId: number; estado: EstadoDecisionEmpresa }
  | { ok: false; error: string };

function parsearEmpresaId(valor: FormDataEntryValue | null): number | null {
  if (typeof valor !== "string" || !PATRON_ID.test(valor)) {
    return null;
  }
  const numero = Number(valor);
  if (!Number.isSafeInteger(numero) || numero <= 0 || numero > ID_MAXIMO) {
    return null;
  }
  return numero;
}

function parsearDecision(valor: FormDataEntryValue | null): EstadoDecisionEmpresa | null {
  if (valor === "aprobada" || valor === "descartada") {
    return valor;
  }
  return null;
}

function sesionEsValida(cookie: string | undefined): boolean {
  try {
    return obtenerAcceso().estaAutenticado(cookie);
  } catch {
    return false;
  }
}

/**
 * Aprueba o descarta una empresa candidata desde la web, exigiendo sesion valida y
 * aplicando la misma regla de transicion que el bot de Telegram (solo desde candidata).
 */
export async function decidirEmpresa(
  _estadoAnterior: ResultadoDecisionEmpresa | null,
  formData: FormData,
): Promise<ResultadoDecisionEmpresa> {
  const cookie = (await cookies()).get(NOMBRE_COOKIE)?.value;
  if (!sesionEsValida(cookie)) {
    return { ok: false, error: MENSAJE_NO_AUTORIZADO };
  }

  const empresaId = parsearEmpresaId(formData.get("empresaId"));
  const decision = parsearDecision(formData.get("decision"));
  if (empresaId === null || decision === null) {
    return { ok: false, error: MENSAJE_DATOS_INVALIDOS };
  }

  const actualizada = await actualizarEstadoEmpresa(obtenerDb(), empresaId, decision);
  revalidatePath("/empresas");
  revalidatePath(`/empresas/${empresaId}`);

  if (!actualizada) {
    return { ok: false, error: MENSAJE_NO_DISPONIBLE };
  }

  console.info(`[INFO] Empresa ${empresaId} marcada como ${decision} desde la web`);
  return { ok: true, empresaId, estado: decision };
}
