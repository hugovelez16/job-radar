import { and, count, desc, eq, gte, sql } from "drizzle-orm";
import type { Db, Ejecutor } from "../client.js";
import {
  asistenteAcciones,
  empresas,
  estadosOferta,
  ofertas,
  puntuaciones,
  type DesglosePuntuacion,
} from "../schema.js";

export interface NuevaPuntuacionOferta {
  ofertaId: number;
  puntuacion: number;
  motivo: string;
  modelo: string | null;
  // Opcional: las puntuaciones sin baremo (o anteriores) se guardan con desglose null.
  desglose?: DesglosePuntuacion | null;
  // Opcional: resumen de la oferta redactado por el agente. Sin valor se guarda null.
  resumen?: string | null;
  // Opcional: el agente descarta la oferta. Solo cambia el estado si la puntuacion se inserta
  // y la oferta esta en 'nueva' o sin fila de estado; un estado asignado por el usuario se respeta.
  rechazada?: boolean;
}

// Datos de la oferta necesarios para recalcular su puntuacion.
export interface OfertaParaRecalculo {
  id: number;
  ats: string;
  atsSlug: string;
  idExterno: string;
  titulo: string;
  texto: string;
  ubicacion: string | null;
  sueldo: string | null;
  url: string;
  empresa: string;
}

// Valores de una puntuacion vigente, tal y como se guardan en la tabla.
export interface ValoresPuntuacion {
  puntuacion: number;
  motivo: string;
  modelo: string | null;
  desglose: DesglosePuntuacion | null;
  resumen: string | null;
}

export interface DatosReemplazoPuntuacion {
  ofertaId: number;
  // Fila de asistente_acciones en estado 'confirmada' que ejecuta el recalculo.
  accionId: number;
  nueva: ValoresPuntuacion;
  // Texto para asistente_acciones.resultado, calculado con los valores anteriores.
  resultado: (anterior: ValoresPuntuacion) => string;
  ahora?: Date;
}

// Numero de puntuaciones con creada_en igual o posterior a `desde`.
export async function contarPuntuacionesDesde(db: Db, desde: Date): Promise<number> {
  const [fila] = await db
    .select({ total: count() })
    .from(puntuaciones)
    .where(gte(puntuaciones.creadaEn, desde));

  return fila?.total ?? 0;
}

// Inserta la puntuacion solo si la oferta no tiene ninguna. En una sola sentencia,
// para que dos escrituras simultaneas no dupliquen la fila. creada=false si ya existia.
// Con rechazada=true y solo si la puntuacion se inserta, marca el estado en la misma transaccion.
export async function guardarPuntuacion(
  db: Ejecutor,
  entrada: NuevaPuntuacionOferta,
): Promise<{ creada: boolean }> {
  const desglose =
    entrada.desglose === null || entrada.desglose === undefined
      ? null
      : JSON.stringify(entrada.desglose);
  const resumen = entrada.resumen ?? null;

  return db.transaction(async (tx) => {
    const resultado = await tx.execute<{ id: number }>(sql`
      INSERT INTO puntuaciones (oferta_id, puntuacion, motivo, modelo, desglose, resumen)
      SELECT ${entrada.ofertaId}::integer, ${entrada.puntuacion}::integer,
             ${entrada.motivo}::text, ${entrada.modelo}::text, ${desglose}::jsonb,
             ${resumen}::text
      WHERE NOT EXISTS (
        SELECT 1 FROM puntuaciones WHERE oferta_id = ${entrada.ofertaId}::integer
      )
      RETURNING id
    `);

    const creada = resultado.rows.length > 0;

    if (creada && entrada.rechazada === true) {
      // Crea la fila si falta; si existe, solo cambia un estado 'nueva'.
      await tx
        .insert(estadosOferta)
        .values({ ofertaId: entrada.ofertaId, estado: "rechazada_por_agente" })
        .onConflictDoUpdate({
          target: estadosOferta.ofertaId,
          set: { estado: "rechazada_por_agente", actualizadoEn: new Date() },
          setWhere: sql`${estadosOferta.estado} = 'nueva'`,
        });
    }

    return { creada };
  });
}

// Datos de la oferta y su puntuacion vigente (la fila mas reciente). null si la oferta no existe.
export async function obtenerOfertaParaRecalculo(
  db: Db,
  ofertaId: number,
): Promise<(OfertaParaRecalculo & { puntuacion: number | null }) | null> {
  const [oferta] = await db
    .select({
      id: ofertas.id,
      ats: ofertas.ats,
      atsSlug: ofertas.atsSlug,
      idExterno: ofertas.idExterno,
      titulo: ofertas.titulo,
      texto: ofertas.texto,
      ubicacion: ofertas.ubicacion,
      sueldo: ofertas.sueldo,
      url: ofertas.url,
      empresa: empresas.nombre,
    })
    .from(ofertas)
    .innerJoin(empresas, eq(empresas.id, ofertas.empresaId))
    .where(eq(ofertas.id, ofertaId))
    .limit(1);
  if (!oferta) {
    return null;
  }

  const [vigente] = await db
    .select({ puntuacion: puntuaciones.puntuacion })
    .from(puntuaciones)
    .where(eq(puntuaciones.ofertaId, ofertaId))
    .orderBy(desc(puntuaciones.creadaEn), desc(puntuaciones.id))
    .limit(1);

  return { ...oferta, puntuacion: vigente?.puntuacion ?? null };
}

// Sustituye la puntuacion vigente de la oferta y marca la accion confirmada como ejecutada,
// en una transaccion. No toca creada_en ni id, ni estados_oferta ni la oferta. Devuelve null
// si no hay puntuacion o la accion no esta confirmada; en ese caso no cambia nada.
export async function reemplazarPuntuacion(
  db: Db,
  datos: DatosReemplazoPuntuacion,
): Promise<{ anterior: ValoresPuntuacion; resultado: string } | null> {
  const ahora = datos.ahora ?? new Date();

  return db.transaction(async (tx) => {
    const [vigente] = await tx
      .select()
      .from(puntuaciones)
      .where(eq(puntuaciones.ofertaId, datos.ofertaId))
      .orderBy(desc(puntuaciones.creadaEn), desc(puntuaciones.id))
      .limit(1)
      .for("update");
    if (!vigente) {
      return null;
    }

    const anterior: ValoresPuntuacion = {
      puntuacion: vigente.puntuacion,
      motivo: vigente.motivo,
      modelo: vigente.modelo,
      desglose: vigente.desglose,
      resumen: vigente.resumen,
    };
    const resultado = datos.resultado(anterior);

    // Primero la accion: solo si sigue confirmada. Si no lo esta, no se toca la puntuacion.
    const [accion] = await tx
      .update(asistenteAcciones)
      .set({
        estado: "ejecutada",
        resultado,
        resueltaEn: ahora,
        valoresAnteriores: anterior,
      })
      .where(
        and(
          eq(asistenteAcciones.id, datos.accionId),
          eq(asistenteAcciones.ofertaId, datos.ofertaId),
          eq(asistenteAcciones.estado, "confirmada"),
        ),
      )
      .returning({ id: asistenteAcciones.id });
    if (!accion) {
      return null;
    }

    const nueva = datos.nueva;
    await tx
      .update(puntuaciones)
      .set({
        puntuacion: nueva.puntuacion,
        motivo: nueva.motivo,
        modelo: nueva.modelo,
        desglose: nueva.desglose,
        resumen: nueva.resumen ?? anterior.resumen,
      })
      .where(eq(puntuaciones.id, vigente.id));

    return { anterior, resultado };
  });
}
