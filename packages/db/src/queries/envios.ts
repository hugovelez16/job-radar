import { and, eq, gte, isNotNull, or, sql } from "drizzle-orm";
import type { Db } from "../client.js";
import { envios, type Envio, type EstadoEnvio, type OrigenDestinatario } from "../schema.js";

// Bloqueo consultivo de transaccion para serializar las reservas de envio en PostgreSQL
// y garantizar el cumplimiento atomico del tope diario y la pausa minima entre envios.
const LOCK_KEY_ENVIOS = 42_423_053;

/** Minutos tras los que una reserva `pendiente` sin resolver se considera huerfana. */
export const RESERVA_CADUCA_MINUTOS = 30;

export type DestinoCandidatura =
  | { tipo: "oferta"; ofertaId: number }
  | { tipo: "empresa"; empresaId: number };

export interface SolicitudReservaEnvio {
  destino: DestinoCandidatura;
  destinatario: string;
  origenDestinatario: OrigenDestinatario;
  asunto: string;
  aprobadoEn: Date;
  ahora: Date;
  maxEnviosDia: number;
  pausaMinimaMinutos: number;
}

export type ResultadoReservaEnvio =
  | { estado: "reservado"; envioId: number }
  | { estado: "duplicado"; envioId: number; estadoActual: EstadoEnvio }
  | { estado: "en_curso"; envioId: number }
  | { estado: "tope_diario"; envioId: number; enviadosHoy: number; maximo: number }
  | {
      estado: "pausa_minima";
      envioId: number;
      ultimaActividad: Date;
      pausaMinimaMinutos: number;
    };

export interface RepositorioEnvios {
  reservarEnvio(solicitud: SolicitudReservaEnvio): Promise<ResultadoReservaEnvio>;
  marcarEnviado(envioId: number, enviadoEn: Date): Promise<void>;
  marcarFallido(envioId: number, mensajeError: string): Promise<void>;
}

/** Devuelve las 00:00:00.000 UTC del dia UTC de `fecha`. No modifica la fecha recibida. */
export function inicioDiaUtc(fecha: Date): Date {
  return new Date(
    Date.UTC(fecha.getUTCFullYear(), fecha.getUTCMonth(), fecha.getUTCDate(), 0, 0, 0, 0),
  );
}

type TxDb = Parameters<Parameters<Db["transaction"]>[0]>[0];

function condicionDestino(destino: DestinoCandidatura) {
  return destino.tipo === "oferta"
    ? eq(envios.ofertaId, destino.ofertaId)
    : eq(envios.empresaId, destino.empresaId);
}

async function asegurarPendienteSinReserva(
  tx: TxDb,
  existente: Envio | undefined,
  solicitud: SolicitudReservaEnvio,
  destinatarioNormalizado: string,
): Promise<number> {
  if (existente) {
    return existente.id;
  }

  const [creado] = await tx
    .insert(envios)
    .values({
      ofertaId: solicitud.destino.tipo === "oferta" ? solicitud.destino.ofertaId : null,
      empresaId: solicitud.destino.tipo === "empresa" ? solicitud.destino.empresaId : null,
      destinatario: destinatarioNormalizado,
      origenDestinatario: solicitud.origenDestinatario,
      asunto: solicitud.asunto,
      estado: "pendiente",
      aprobadoEn: solicitud.aprobadoEn,
      reservadoEn: null,
    })
    .returning({ id: envios.id });

  if (!creado) {
    throw new Error("[ERROR] No se pudo registrar el envio pendiente");
  }
  return creado.id;
}

/**
 * Reserva de forma atomica un envio si no existe duplicado ni envio en curso y se cumplen
 * el tope diario (dia UTC) y la pausa minima entre envios. Si se supera el tope o la pausa,
 * persiste o mantiene la fila en estado `pendiente` para que no se pierda.
 *
 * Notas operativas (decision consciente; detalle en `docs/operaciones/envio-candidaturas.md`):
 * - Un envio `fallido` solo se reintenta si la fila tiene `aprobado_en` y la nueva aprobacion
 *   es estrictamente posterior; en ese caso se aplican igualmente el tope diario y la pausa
 *   minima y, si se concede, la fila vuelve a `pendiente` con la reserva y sin error. Con
 *   aprobacion igual, anterior o sin `aprobado_en` sigue siendo `duplicado`. `enviado`
 *   siempre es `duplicado`.
 * - Una fila `pendiente` con `reservado_en` anterior a `ahora - RESERVA_CADUCA_MINUTOS` es una
 *   reserva huerfana (el proceso murio durante el envio): no es `en_curso`, no cuenta para el
 *   tope diario ni para la pausa minima y puede reservarse de nuevo sin limpieza manual.
 * - Riesgo aceptado: reintentar una reserva caducada puede duplicar el correo si el proceso
 *   murio despues de que el servidor SMTP aceptara el mensaje.
 */
export async function reservarEnvio(
  db: Db,
  solicitud: SolicitudReservaEnvio,
): Promise<ResultadoReservaEnvio> {
  const destinatarioNormalizado = solicitud.destinatario.trim().toLowerCase();
  const inicioDia = inicioDiaUtc(solicitud.ahora);
  const limiteCaducidad = new Date(solicitud.ahora.getTime() - RESERVA_CADUCA_MINUTOS * 60_000);

  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${LOCK_KEY_ENVIOS})`);

    const [existente] = await tx
      .select()
      .from(envios)
      .where(and(condicionDestino(solicitud.destino), eq(envios.destinatario, destinatarioNormalizado)))
      .limit(1);

    if (existente) {
      if (existente.estado === "enviado") {
        return { estado: "duplicado", envioId: existente.id, estadoActual: existente.estado };
      }
      if (existente.estado === "fallido") {
        const reintentable =
          existente.aprobadoEn !== null &&
          solicitud.aprobadoEn.getTime() > existente.aprobadoEn.getTime();
        if (!reintentable) {
          return { estado: "duplicado", envioId: existente.id, estadoActual: existente.estado };
        }
      } else if (
        existente.reservadoEn !== null &&
        existente.reservadoEn.getTime() >= limiteCaducidad.getTime()
      ) {
        return { estado: "en_curso", envioId: existente.id };
      }
    }

    const [conteo] = await tx
      .select({ total: sql<number>`count(*)::int` })
      .from(envios)
      .where(
        or(
          and(eq(envios.estado, "enviado"), gte(envios.enviadoEn, inicioDia)),
          and(
            eq(envios.estado, "pendiente"),
            isNotNull(envios.reservadoEn),
            gte(envios.reservadoEn, inicioDia),
            gte(envios.reservadoEn, limiteCaducidad),
          ),
        ),
      );
    const enviadosHoy = conteo?.total ?? 0;

    if (solicitud.maxEnviosDia <= 0 || enviadosHoy >= solicitud.maxEnviosDia) {
      const envioId = await asegurarPendienteSinReserva(
        tx,
        existente,
        solicitud,
        destinatarioNormalizado,
      );
      return {
        estado: "tope_diario",
        envioId,
        enviadosHoy,
        maximo: solicitud.maxEnviosDia,
      };
    }

    const [actividad] = await tx
      .select({
        ultima: sql<Date | string | null>`max(
          CASE
            WHEN ${envios.estado} = 'enviado' THEN ${envios.enviadoEn}
            WHEN ${envios.estado} = 'pendiente' AND ${envios.reservadoEn} IS NOT NULL
              AND ${envios.reservadoEn} >= ${limiteCaducidad} THEN ${envios.reservadoEn}
            ELSE NULL
          END
        )`,
      })
      .from(envios)
      .where(
        or(
          eq(envios.estado, "enviado"),
          and(
            eq(envios.estado, "pendiente"),
            isNotNull(envios.reservadoEn),
            gte(envios.reservadoEn, limiteCaducidad),
          ),
        ),
      );

    const ultimaActividad =
      actividad?.ultima === null || actividad?.ultima === undefined
        ? null
        : actividad.ultima instanceof Date
          ? actividad.ultima
          : new Date(actividad.ultima);

    if (solicitud.pausaMinimaMinutos > 0 && ultimaActividad !== null) {
      const transcurridoMs = solicitud.ahora.getTime() - ultimaActividad.getTime();
      const requeridoMs = solicitud.pausaMinimaMinutos * 60_000;
      if (transcurridoMs < requeridoMs) {
        const envioId = await asegurarPendienteSinReserva(
          tx,
          existente,
          solicitud,
          destinatarioNormalizado,
        );
        return {
          estado: "pausa_minima",
          envioId,
          ultimaActividad,
          pausaMinimaMinutos: solicitud.pausaMinimaMinutos,
        };
      }
    }

    if (existente) {
      await tx
        .update(envios)
        .set({
          estado: "pendiente",
          origenDestinatario: solicitud.origenDestinatario,
          asunto: solicitud.asunto,
          aprobadoEn: solicitud.aprobadoEn,
          reservadoEn: solicitud.ahora,
          error: null,
        })
        .where(eq(envios.id, existente.id));
      return { estado: "reservado", envioId: existente.id };
    }

    const [creado] = await tx
      .insert(envios)
      .values({
        ofertaId: solicitud.destino.tipo === "oferta" ? solicitud.destino.ofertaId : null,
        empresaId: solicitud.destino.tipo === "empresa" ? solicitud.destino.empresaId : null,
        destinatario: destinatarioNormalizado,
        origenDestinatario: solicitud.origenDestinatario,
        asunto: solicitud.asunto,
        estado: "pendiente",
        aprobadoEn: solicitud.aprobadoEn,
        reservadoEn: solicitud.ahora,
      })
      .returning({ id: envios.id });

    if (!creado) {
      throw new Error("[ERROR] No se pudo crear la reserva de envio");
    }

    return { estado: "reservado", envioId: creado.id };
  });
}

/** Marca un envio reservado como `enviado`, registra la fecha y libera la reserva. */
export async function marcarEnvioEnviado(db: Db, envioId: number, enviadoEn: Date): Promise<void> {
  await db
    .update(envios)
    .set({
      estado: "enviado",
      enviadoEn,
      reservadoEn: null,
      error: null,
    })
    .where(eq(envios.id, envioId));
}

/** Marca un envio reservado como `fallido` con su mensaje saneado y libera la reserva. */
export async function marcarEnvioFallido(
  db: Db,
  envioId: number,
  mensajeError: string,
): Promise<void> {
  await db
    .update(envios)
    .set({
      estado: "fallido",
      reservadoEn: null,
      error: mensajeError,
    })
    .where(eq(envios.id, envioId));
}

/** Obtiene un envio por su id o null si no existe. */
export async function obtenerEnvio(db: Db, envioId: number): Promise<Envio | null> {
  const [fila] = await db.select().from(envios).where(eq(envios.id, envioId)).limit(1);
  return fila ?? null;
}

/** Crea el repositorio de envios sobre una conexion Drizzle. */
export function crearRepositorioEnvios(db: Db): RepositorioEnvios {
  return {
    reservarEnvio: (solicitud) => reservarEnvio(db, solicitud),
    marcarEnviado: (envioId, enviadoEn) => marcarEnvioEnviado(db, envioId, enviadoEn),
    marcarFallido: (envioId, mensajeError) => marcarEnvioFallido(db, envioId, mensajeError),
  };
}
