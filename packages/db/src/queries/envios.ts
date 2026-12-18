import { and, eq, gte, isNotNull, or, sql } from "drizzle-orm";
import type { Db } from "../client.js";
import { envios, type Envio, type EstadoEnvio, type OrigenDestinatario } from "../schema.js";

// Bloqueo consultivo de transaccion para serializar las reservas de envio en PostgreSQL
// y garantizar el cumplimiento atomico del tope diario y la pausa minima entre envios.
const LOCK_KEY_ENVIOS = 42_423_053;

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
 * Notas operativas (decision consciente):
 * - Un envio en estado `fallido` cuenta como duplicado y no se reintenta automaticamente
 *   para conservar el registro del fallo y evitar reenvios sin revision previa.
 * - Si el proceso muere durante la llamada SMTP dejando una fila `pendiente` con
 *   `reservado_en IS NOT NULL`, la reserva queda huerfana y requiere limpieza manual:
 *     SELECT id, oferta_id, empresa_id, destinatario, reservado_en
 *       FROM envios WHERE estado = 'pendiente' AND reservado_en IS NOT NULL;
 *     UPDATE envios SET reservado_en = NULL
 *       WHERE id = <id> AND estado = 'pendiente' AND reservado_en IS NOT NULL;
 */
export async function reservarEnvio(
  db: Db,
  solicitud: SolicitudReservaEnvio,
): Promise<ResultadoReservaEnvio> {
  const destinatarioNormalizado = solicitud.destinatario.trim().toLowerCase();
  const inicioDia = inicioDiaUtc(solicitud.ahora);

  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${LOCK_KEY_ENVIOS})`);

    const [existente] = await tx
      .select()
      .from(envios)
      .where(and(condicionDestino(solicitud.destino), eq(envios.destinatario, destinatarioNormalizado)))
      .limit(1);

    if (existente) {
      if (existente.estado === "enviado" || existente.estado === "fallido") {
        return { estado: "duplicado", envioId: existente.id, estadoActual: existente.estado };
      }
      if (existente.reservadoEn !== null) {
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
            WHEN ${envios.estado} = 'pendiente' AND ${envios.reservadoEn} IS NOT NULL THEN ${envios.reservadoEn}
            ELSE NULL
          END
        )`,
      })
      .from(envios)
      .where(
        or(
          eq(envios.estado, "enviado"),
          and(eq(envios.estado, "pendiente"), isNotNull(envios.reservadoEn)),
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
