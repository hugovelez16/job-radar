import { and, asc, desc, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import type { Db, Ejecutor } from "../client.js";
import {
  empresas,
  estadosOferta,
  ejecuciones,
  ofertas,
  resultadoEjecucionEnum,
  type DesglosePuntuacion,
  type ErrorEjecucion,
} from "../schema.js";
import {
  guardarExtraccion as guardarExtraccionOferta,
  marcarDescartadaPrevio,
  registrarFalloExtraccion as registrarFalloExtraccionOferta,
  type DatosExtraccion,
  type MetadatosExtraccion,
  type ResultadoFalloExtraccion,
} from "./extraccion.js";
import { upsertOferta, type EntradaOferta } from "./ofertas.js";
import { guardarPuntuacion as insertarPuntuacionSiFalta } from "./puntuaciones.js";

export type ResultadoEjecucion = (typeof resultadoEjecucionEnum.enumValues)[number];

export type OfertaPasada = Omit<EntradaOferta, "empresaId" | "visto">;

export interface EmpresaAprobada {
  id: number;
  nombre: string;
  ats: string | null;
  atsSlug: string | null;
  creadaEn: Date;
}

export interface ResultadoGuardarOferta {
  // Id interno de la oferta.
  id: number;
  // true si la oferta es nueva en esta pasada, false si ya existia.
  creada: boolean;
}

export interface PuntuacionPasada {
  puntuacion: number;
  motivo: string;
  modelo: string;
  desglose?: DesglosePuntuacion | null;
  // Resumen de la oferta redactado por el agente; sin valor se guarda null.
  resumen?: string | null;
  // true si el agente descarta la oferta: pasa su estado a 'rechazada_por_agente' (ver guardarPuntuacion).
  rechazada?: boolean;
}

// Oferta activa sin puntuacion, con los campos que necesita el worker para puntuarla.
export interface PendientePuntuar {
  id: number;
  empresaId: number;
  ats: string;
  atsSlug: string;
  idExterno: string;
  titulo: string;
  texto: string;
  ubicacion: string | null;
  sueldo: string | null;
  url: string;
  // true si ya supero el cribado previo en una pasada anterior. Lo rellena
  // listarPendientesPuntuar; las demas consultas que comparten este tipo no.
  cribada?: boolean;
}

// Valor de version_extraccion de una oferta pendiente: cribado superado, sin extraer.
// La extraccion lo sustituye por la version real.
export const VERSION_EXTRACCION_CRIBADA = 0;

// Marca (mensaje de un error con empresaId 0) de las ejecuciones lanzadas a mano solo para
// puntuar pendientes. No cuentan para el cupo diario de pasadas y no se muestran como error.
export const MARCA_PUNTUAR_PENDIENTES = "puntuar-pendientes";

// Mensaje del error que se anade a las ejecuciones que quedaron sin cerrar tras un reinicio.
export const ERROR_EJECUCION_INTERRUMPIDA = "Pasada interrumpida por un reinicio del worker";

export interface OpcionesContarEjecuciones {
  // Por defecto no cuentan las pasadas interrumpidas por un reinicio. Con true si cuentan.
  incluirInterrumpidas?: boolean;
}

/**
 * Numero de ejecuciones con inicio mayor o igual a la fecha indicada. Las ejecuciones de
 * puntuar pendientes (con la marca) nunca cuentan: no consultan portales. Las interrumpidas
 * por un reinicio no cuentan salvo con `incluirInterrumpidas: true` (el arranque lo usa para
 * no relanzar pasadas en bucle).
 */
export async function contarEjecucionesDesde(
  db: Db,
  desde: Date,
  opciones: OpcionesContarEjecuciones = {},
): Promise<number> {
  const condiciones = [
    gte(ejecuciones.inicio, desde),
    sql`not (${ejecuciones.errores} @> ${JSON.stringify([{ empresaId: 0, mensaje: MARCA_PUNTUAR_PENDIENTES }])}::jsonb)`,
  ];
  if (opciones.incluirInterrumpidas !== true) {
    condiciones.push(
      sql`not (${ejecuciones.errores} @> ${JSON.stringify([{ empresaId: 0, mensaje: ERROR_EJECUCION_INTERRUMPIDA }])}::jsonb)`,
    );
  }
  const [fila] = await db
    .select({ total: sql<number>`count(*)`.mapWith(Number) })
    .from(ejecuciones)
    .where(and(...condiciones));
  return fila?.total ?? 0;
}

/**
 * Cierra las ejecuciones sin fin (huerfanas de un proceso que se detuvo a mitad de pasada):
 * fija fin = ahora, resultado 'error' y añade el error fijo sin borrar los existentes, de modo
 * que la marca de puntuar pendientes se conserva. Devuelve las filas cerradas.
 */
export async function cerrarEjecucionesHuerfanas(db: Db, ahora: Date): Promise<number> {
  const error: ErrorEjecucion = { empresaId: 0, mensaje: ERROR_EJECUCION_INTERRUMPIDA };
  const cerradas = await db
    .update(ejecuciones)
    .set({
      fin: ahora,
      resultado: "error",
      errores: sql`${ejecuciones.errores} || ${JSON.stringify([error])}::jsonb`,
    })
    .where(isNull(ejecuciones.fin))
    .returning({ id: ejecuciones.id });
  return cerradas.length;
}

// Pasa el estado de la oferta a 'descartada' solo si estaba 'nueva' o sin fila.
// Un estado asignado por el usuario se respeta.
// Devuelve true si el descarte se aplico en esta llamada.
async function descartarEstadoNueva(db: Ejecutor, ofertaId: number): Promise<boolean> {
  const filas = await db
    .insert(estadosOferta)
    .values({ ofertaId, estado: "descartada", actualizadoEn: new Date() })
    .onConflictDoUpdate({
      target: estadosOferta.ofertaId,
      set: { estado: "descartada", actualizadoEn: new Date() },
      setWhere: sql`${estadosOferta.estado} = 'nueva'`,
    })
    .returning({ id: estadosOferta.ofertaId });
  return filas.length > 0;
}

// Descarta (si procede) y guarda el motivo solo si el descarte se aplico.
async function descartarConMotivo(db: Ejecutor, ofertaId: number, motivo: string): Promise<void> {
  if (await descartarEstadoNueva(db, ofertaId)) {
    await db.update(ofertas).set({ motivoDescarte: motivo }).where(eq(ofertas.id, ofertaId));
  }
}

// Repositorio de las consultas que usa una pasada del worker.
export function crearRepositorioPasada(db: Db) {
  return {
    // Empresas con estado 'aprobada', en orden de id.
    async listarEmpresasAprobadas(): Promise<EmpresaAprobada[]> {
      return db
        .select({
          id: empresas.id,
          nombre: empresas.nombre,
          ats: empresas.ats,
          atsSlug: empresas.atsSlug,
          creadaEn: empresas.creadaEn,
        })
        .from(empresas)
        .where(eq(empresas.estado, "aprobada"))
        .orderBy(asc(empresas.id));
    },

    // Inserta o actualiza la oferta y garantiza que tenga su estado inicial 'nueva'.
    // Un estado ya existente (p. ej. modificado a mano) no se toca. El alta nace con
    // estado_extraccion 'pendiente'; una re-visita no lo modifica.
    async guardarOferta(
      empresaId: number,
      oferta: OfertaPasada,
      visto: Date,
    ): Promise<ResultadoGuardarOferta> {
      const { id, creada } = await upsertOferta(db, {
        ...oferta,
        empresaId,
        visto,
        estadoExtraccionInicial: "pendiente",
      });

      // Se intenta siempre: si un fallo anterior dejo la oferta sin estado, la pasada
      // siguiente lo repara. Una fila existente no se modifica.
      await db
        .insert(estadosOferta)
        .values({ ofertaId: id, estado: "nueva" })
        .onConflictDoNothing();

      return { id, creada };
    },

    // Guarda la extraccion correcta de la oferta y la deja en estado 'extraida'.
    async guardarExtraccion(
      ofertaId: number,
      datos: DatosExtraccion,
      metadatos: MetadatosExtraccion,
    ): Promise<void> {
      return guardarExtraccionOferta(db, ofertaId, datos, metadatos);
    },

    // Guarda la extraccion y descarta la oferta en una sola transaccion.
    async guardarExtraccionYDescartar(
      ofertaId: number,
      datos: DatosExtraccion,
      metadatos: MetadatosExtraccion,
      motivo: string,
    ): Promise<void> {
      await db.transaction(async (tx) => {
        await guardarExtraccionOferta(tx, ofertaId, datos, metadatos);
        await descartarConMotivo(tx, ofertaId, motivo);
      });
    },

    // Guarda la extraccion y la puntuacion en una sola transaccion: una caida no deja
    // la oferta 'extraida' sin puntuacion.
    async guardarExtraccionYPuntuar(
      ofertaId: number,
      datos: DatosExtraccion,
      metadatos: MetadatosExtraccion,
      puntuacion: PuntuacionPasada,
    ): Promise<{ creada: boolean }> {
      return db.transaction(async (tx) => {
        await guardarExtraccionOferta(tx, ofertaId, datos, metadatos);
        return insertarPuntuacionSiFalta(tx, { ofertaId, ...puntuacion });
      });
    },

    // Suma un fallo de extraccion. Tras MAX_INTENTOS_EXTRACCION pasa a 'fallida'.
    async registrarFalloExtraccion(ofertaId: number): Promise<ResultadoFalloExtraccion> {
      return registrarFalloExtraccionOferta(db, ofertaId);
    },

    // Descarta una oferta de una pasada anterior sin extraerla. Idempotente.
    async descartarPrevio(ofertaId: number, motivo: string): Promise<void> {
      await descartarConMotivo(db, ofertaId, motivo);
      await marcarDescartadaPrevio(db, ofertaId);
    },

    // Descarta una oferta ya extraida (estado 'descartada'), sin tocar estado_extraccion.
    async descartarPostExtraccion(ofertaId: number, motivo: string): Promise<void> {
      await descartarConMotivo(db, ofertaId, motivo);
    },

    // Guarda la puntuacion de la oferta solo si aun no tiene ninguna.
    async guardarPuntuacion(
      ofertaId: number,
      puntuacion: PuntuacionPasada,
    ): Promise<{ creada: boolean }> {
      return insertarPuntuacionSiFalta(db, { ofertaId, ...puntuacion });
    },

    // Ofertas no desaparecidas, creadas desde el instante indicado (incluido) y pendientes
    // de extraer y puntuar (estado_extraccion 'pendiente').
    // Orden: primeraVez descendente y, con igual primeraVez, id descendente.
    async listarPendientesPuntuar(desde: Date): Promise<PendientePuntuar[]> {
      const filas = await db
        .select({
          id: ofertas.id,
          empresaId: ofertas.empresaId,
          versionExtraccion: ofertas.versionExtraccion,
          ats: ofertas.ats,
          atsSlug: ofertas.atsSlug,
          idExterno: ofertas.idExterno,
          titulo: ofertas.titulo,
          texto: ofertas.texto,
          ubicacion: ofertas.ubicacion,
          sueldo: ofertas.sueldo,
          url: ofertas.url,
        })
        .from(ofertas)
        .where(
          and(
            eq(ofertas.desaparecida, false),
            gte(ofertas.primeraVez, desde),
            eq(ofertas.estadoExtraccion, "pendiente"),
          ),
        )
        .orderBy(desc(ofertas.primeraVez), desc(ofertas.id));

      return filas.map(({ versionExtraccion, ...fila }) => ({
        ...fila,
        cribada: versionExtraccion === VERSION_EXTRACCION_CRIBADA,
      }));
    },

    // Anota que las ofertas superaron el cribado previo. Solo afecta a las pendientes.
    async marcarCribadas(ids: number[]): Promise<void> {
      if (ids.length === 0) {
        return;
      }
      await db
        .update(ofertas)
        .set({ versionExtraccion: VERSION_EXTRACCION_CRIBADA })
        .where(and(inArray(ofertas.id, ids), eq(ofertas.estadoExtraccion, "pendiente")));
    },

    // Marca como desaparecidas las ofertas de la empresa no vistas desde la pasada indicada.
    // Devuelve el numero de ofertas marcadas en esta llamada.
    async marcarDesaparecidas(empresaId: number, visto: Date): Promise<number> {
      const filas = await db
        .update(ofertas)
        .set({ desaparecida: true })
        .where(
          and(
            eq(ofertas.empresaId, empresaId),
            lt(ofertas.ultimaVez, visto),
            eq(ofertas.desaparecida, false),
          ),
        )
        .returning({ id: ofertas.id });

      return filas.length;
    },

    // Instante de la ultima vez que se vio alguna oferta de la empresa, o null si no tiene ofertas.
    async ultimaVistaOferta(empresaId: number): Promise<Date | null> {
      const [fila] = await db
        .select({
          ultima: sql<Date | null>`max(${ofertas.ultimaVez})`.mapWith((valor: unknown) =>
            valor === null || valor === undefined ? null : new Date(valor as string | Date),
          ),
        })
        .from(ofertas)
        .where(eq(ofertas.empresaId, empresaId));

      return fila?.ultima ?? null;
    },

    // Crea el registro de una ejecucion de pasada y devuelve su id.
    async iniciarEjecucion(inicio: Date): Promise<number> {
      const [fila] = await db
        .insert(ejecuciones)
        .values({ inicio })
        .returning({ id: ejecuciones.id });

      if (!fila) {
        throw new Error("[ERROR] iniciarEjecucion no devolvio ninguna fila");
      }
      return fila.id;
    },

    // Cierra una ejecucion con su instante de fin, resultado y errores por empresa.
    async finalizarEjecucion(
      id: number,
      fin: Date,
      resultado: ResultadoEjecucion,
      errores: ErrorEjecucion[],
    ): Promise<void> {
      await db.update(ejecuciones).set({ fin, resultado, errores }).where(eq(ejecuciones.id, id));
    },
  };
}

// Repositorio de la ejecucion "puntuar pendientes": sin empresas aprobadas (no se consulta
// ningun portal) y con la ejecucion marcada para no contar en el cupo de pasadas.
export function crearRepositorioPuntuarPendientes(db: Db) {
  const base = crearRepositorioPasada(db);
  const marca: ErrorEjecucion = { empresaId: 0, mensaje: MARCA_PUNTUAR_PENDIENTES };
  return {
    ...base,
    async listarEmpresasAprobadas(): Promise<EmpresaAprobada[]> {
      return [];
    },
    async iniciarEjecucion(inicio: Date): Promise<number> {
      const [fila] = await db
        .insert(ejecuciones)
        .values({ inicio, errores: [marca] })
        .returning({ id: ejecuciones.id });

      if (!fila) {
        throw new Error("[ERROR] iniciarEjecucion no devolvio ninguna fila");
      }
      return fila.id;
    },
    async finalizarEjecucion(
      id: number,
      fin: Date,
      resultado: ResultadoEjecucion,
      errores: ErrorEjecucion[],
    ): Promise<void> {
      await base.finalizarEjecucion(id, fin, resultado, [marca, ...errores]);
    },
  };
}
