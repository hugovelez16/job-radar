import { createHash, createHmac, randomBytes } from "node:crypto";
import { urlInternaWorker } from "./config";

// Cliente firmado hacia el servidor interno del worker (ADR-0006). La logica de firma replica la de
// apps/worker/src/asistente/firma.ts: la web no puede importar del worker.

const PREFIJO_RUTA = "/interno/asistente/";
const TIEMPO_ESPERA_MS = 320_000;

export type PeticionWorker =
  | { metodo: "GET"; ruta: string }
  | { metodo: "POST"; ruta: string; cuerpo: unknown };

export type ResultadoWorker = { estado: number; cuerpo: unknown } | { error: "red" };

function calcularFirma(
  secreto: string,
  partes: { metodo: string; rutaConConsulta: string; marca: string; nonce: string; cuerpo: string },
): string {
  const hashCuerpo = createHash("sha256").update(partes.cuerpo).digest("hex");
  const mensaje = [
    partes.metodo.toUpperCase(),
    partes.rutaConConsulta,
    partes.marca,
    partes.nonce,
    hashCuerpo,
  ].join("\n");
  return createHmac("sha256", secreto).update(mensaje).digest("hex");
}

export async function llamarWorker(
  peticion: PeticionWorker,
  env: Record<string, string | undefined> = process.env,
): Promise<ResultadoWorker> {
  const secreto = env.ASISTENTE_SECRETO_INTERNO ?? "";
  const rutaConConsulta = `${PREFIJO_RUTA}${peticion.ruta}`;
  const cuerpo = peticion.metodo === "POST" ? JSON.stringify(peticion.cuerpo) : "";
  const marca = String(Date.now());
  const nonce = randomBytes(16).toString("hex");
  const firma = calcularFirma(secreto, {
    metodo: peticion.metodo,
    rutaConConsulta,
    marca,
    nonce,
    cuerpo,
  });

  const cabeceras: Record<string, string> = {
    "X-Asistente-Marca": marca,
    "X-Asistente-Nonce": nonce,
    "X-Asistente-Firma": firma,
  };
  if (peticion.metodo === "POST") {
    cabeceras["Content-Type"] = "application/json";
  }

  try {
    const respuesta = await fetch(`${urlInternaWorker(env)}${rutaConConsulta}`, {
      method: peticion.metodo,
      headers: cabeceras,
      body: peticion.metodo === "POST" ? cuerpo : undefined,
      // Una redireccion reenviaria la firma a otro host: se trata como fallo.
      redirect: "error",
      signal: AbortSignal.timeout(TIEMPO_ESPERA_MS),
    });
    let cuerpoJson: unknown = null;
    try {
      cuerpoJson = await respuesta.json();
    } catch {
      cuerpoJson = null;
    }
    return { estado: respuesta.status, cuerpo: cuerpoJson };
  } catch {
    return { error: "red" };
  }
}
