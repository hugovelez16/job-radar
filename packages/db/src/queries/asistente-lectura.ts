import { and, asc, desc, eq, gt, gte, max, sql, type SQL } from "drizzle-orm";
import type { Db } from "../client.js";
import {
  detectarModalidad,
  type ModalidadFiltrable,
  type ModalidadOferta,
} from "../modalidad.js";
import {
  asistenteAcciones,
  asistenteMensajes,
  empresas,
  estadosOferta,
  ofertas,
  puntuaciones,
  type AsistenteAccion,
  type AsistenteMensaje,
  type DesglosePuntuacion,
} from "../schema.js";
import type { EstadoListaOferta } from "./lista-ofertas.js";

// Consultas de lectura fijas para el servidor interno del asistente (ADR-0006).
// Ninguna recibe SQL del modelo: solo parametros tipados.

export const LIMITE_BUSQUEDA_ASISTENTE = 20;
export const LONGITUD_MAXIMA_TEXTO_MENSAJE = 4000;

export interface FiltroBusquedaAsistente {
  texto?: string;
  estado?: EstadoListaOferta;
  puntuacionMin?: number;
  puntuacionMax?: number;
  modalidad?: ModalidadFiltrable;
  desde?: Date;
  orden: "puntuacion" | "fecha";
  limite: number;
}

export interface OfertaBuscadaAsistente {
  id: number;
  titulo: string;
  empresa: string;
  ubicacion: string | null;
  modalidad: ModalidadOferta;
  estado: EstadoListaOferta;
  puntuacion: number | null;
  vistaPrimeraVez: Date;
}

export type AgrupacionAsistente = "estado" | "modalidad" | "rango_puntuacion";

export interface GrupoConteoAsistente {
  grupo: string;
  total: number;
}

export interface PuntuacionAsistente {
  puntuacion: number;
  motivo: string | null;
  modelo: string | null;
  creadaEn: Date;
  desglose: DesglosePuntuacion | null;
  resumen: string | null;
}

export interface DatosFinalMensajeAsistente {
  texto: string;
  resultado: "ok" | "tope" | "timeout" | "error";
  turnos: number;
  usage?: unknown;
  totalCostUsd?: string | null;
  herramientas?: unknown[];
}

// Puntuacion mas reciente de la oferta, o null si no tiene.
const puntuacionReciente = sql<number | null>`(
  select p.puntuacion from puntuaciones p
  where p.oferta_id = ${ofertas.id}
  order by p.creada_en desc, p.id desc
  limit 1
)`;

// Una oferta sin fila en estados_oferta cuenta como 'nueva'.
const estadoEfectivo = sql<EstadoListaOferta>`coalesce(${estadosOferta.estado}, 'nueva')`;

function escaparPatronLike(texto: string): string {
  return texto.replace(/[\\%_]/g, (caracter) => `\\${caracter}`);
}

function normalizarLimite(limite: number): number {
  if (!Number.isFinite(limite)) {
    return 1;
  }
  return Math.min(Math.max(Math.trunc(limite), 1), LIMITE_BUSQUEDA_ASISTENTE);
}

function condicionesUniverso(filtro: {
  texto?: string;
  estado?: EstadoListaOferta;
  puntuacionMin?: number;
  puntuacionMax?: number;
  desde?: Date;
}): SQL | undefined {
  // Mismo criterio que listarOfertas: las ofertas desaparecidas no cuentan.
  const condiciones: SQL[] = [eq(ofertas.desaparecida, false)];
  if (filtro.estado) {
    condiciones.push(sql`${estadoEfectivo} = ${filtro.estado}`);
  }
  const textoLimpio = filtro.texto?.trim() ?? "";
  if (textoLimpio !== "") {
    const patron = `%${escaparPatronLike(textoLimpio)}%`;
    condiciones.push(
      sql`(${ofertas.titulo} ilike ${patron} escape '\\' or ${empresas.nombre} ilike ${patron} escape '\\')`,
    );
  }
  if (filtro.puntuacionMin !== undefined) {
    condiciones.push(sql`${puntuacionReciente} >= ${filtro.puntuacionMin}`);
  }
  if (filtro.puntuacionMax !== undefined) {
    condiciones.push(sql`${puntuacionReciente} <= ${filtro.puntuacionMax}`);
  }
  if (filtro.desde) {
    condiciones.push(gte(ofertas.primeraVez, filtro.desde));
  }
  return and(...condiciones);
}

/** Busca ofertas para el asistente con filtros fijos; el limite se recorta a 1..20. */
export async function buscarOfertasAsistente(
  db: Db,
  filtro: FiltroBusquedaAsistente,
): Promise<OfertaBuscadaAsistente[]> {
  const limite = normalizarLimite(filtro.limite);

  const consulta = db
    .select({
      id: ofertas.id,
      titulo: ofertas.titulo,
      empresa: empresas.nombre,
      ubicacion: ofertas.ubicacion,
      estado: estadoEfectivo,
      puntuacion: puntuacionReciente,
      vistaPrimeraVez: ofertas.primeraVez,
      // Solo para calcular la modalidad; no se devuelve.
      texto: ofertas.texto,
    })
    .from(ofertas)
    .innerJoin(empresas, eq(empresas.id, ofertas.empresaId))
    .leftJoin(estadosOferta, eq(estadosOferta.ofertaId, ofertas.id))
    .where(condicionesUniverso(filtro))
    .orderBy(
      ...(filtro.orden === "puntuacion"
        ? [sql`${puntuacionReciente} desc nulls last`, desc(ofertas.primeraVez), desc(ofertas.id)]
        : [desc(ofertas.primeraVez), desc(ofertas.id)]),
    );

  // La modalidad no es columna: con filtro se consulta sin LIMIT y se corta en memoria.
  const filas = filtro.modalidad ? await consulta : await consulta.limit(limite);

  const resultado = filas.map(({ texto, ...fila }) => ({
    ...fila,
    modalidad: detectarModalidad({ ubicacion: fila.ubicacion, titulo: fila.titulo, texto }),
  }));

  if (!filtro.modalidad) {
    return resultado;
  }
  return resultado.filter((fila) => fila.modalidad === filtro.modalidad).slice(0, limite);
}

function grupoRangoPuntuacion(puntuacion: number | null): string {
  if (puntuacion === null) {
    return "sin_puntuacion";
  }
  if (puntuacion < 40) {
    return "0-39";
  }
  if (puntuacion < 60) {
    return "40-59";
  }
  if (puntuacion < 80) {
    return "60-79";
  }
  return "80-100";
}

/** Cuenta ofertas por estado, modalidad o rango de puntuacion; solo grupos con total mayor que 0. */
export async function contarOfertasAsistente(
  db: Db,
  { agruparPor, desde }: { agruparPor: AgrupacionAsistente; desde?: Date },
): Promise<GrupoConteoAsistente[]> {
  const filas = await db
    .select({
      titulo: ofertas.titulo,
      ubicacion: ofertas.ubicacion,
      texto: agruparPor === "modalidad" ? ofertas.texto : sql<null>`null`,
      estado: estadoEfectivo,
      puntuacion: puntuacionReciente,
    })
    .from(ofertas)
    .innerJoin(empresas, eq(empresas.id, ofertas.empresaId))
    .leftJoin(estadosOferta, eq(estadosOferta.ofertaId, ofertas.id))
    .where(condicionesUniverso(desde ? { desde } : {}));

  const conteo = new Map<string, number>();
  for (const fila of filas) {
    let grupo: string;
    if (agruparPor === "estado") {
      grupo = fila.estado;
    } else if (agruparPor === "modalidad") {
      grupo = detectarModalidad({
        ubicacion: fila.ubicacion,
        titulo: fila.titulo,
        texto: fila.texto,
      });
    } else {
      grupo = grupoRangoPuntuacion(fila.puntuacion);
    }
    conteo.set(grupo, (conteo.get(grupo) ?? 0) + 1);
  }

  return [...conteo.entries()]
    .filter(([, total]) => total > 0)
    .map(([grupo, total]) => ({ grupo, total }))
    .sort((a, b) => (a.grupo < b.grupo ? -1 : a.grupo > b.grupo ? 1 : 0));
}

/** Puntuacion mas reciente de una oferta, con su desglose tal cual esta guardado. */
export async function obtenerPuntuacionAsistente(
  db: Db,
  ofertaId: number,
): Promise<{ existeOferta: boolean; puntuacion: PuntuacionAsistente | null }> {
  const [oferta] = await db
    .select({ id: ofertas.id })
    .from(ofertas)
    .where(eq(ofertas.id, ofertaId))
    .limit(1);
  if (!oferta) {
    return { existeOferta: false, puntuacion: null };
  }

  const [fila] = await db
    .select({
      puntuacion: puntuaciones.puntuacion,
      motivo: puntuaciones.motivo,
      modelo: puntuaciones.modelo,
      creadaEn: puntuaciones.creadaEn,
      desglose: puntuaciones.desglose,
      resumen: puntuaciones.resumen,
    })
    .from(puntuaciones)
    .where(eq(puntuaciones.ofertaId, ofertaId))
    .orderBy(desc(puntuaciones.creadaEn), desc(puntuaciones.id))
    .limit(1);

  return { existeOferta: true, puntuacion: fila ?? null };
}

/** Mensajes de la sesion en orden cronologico; con limite, los ultimos N (tambien ascendentes). */
export async function listarMensajesSesionAsistente(
  db: Db,
  sesionId: string,
  limite?: number,
): Promise<AsistenteMensaje[]> {
  if (limite === undefined) {
    return db
      .select()
      .from(asistenteMensajes)
      .where(eq(asistenteMensajes.sesionId, sesionId))
      .orderBy(asc(asistenteMensajes.creadoEn), asc(asistenteMensajes.id));
  }
  const ultimos = await db
    .select()
    .from(asistenteMensajes)
    .where(eq(asistenteMensajes.sesionId, sesionId))
    .orderBy(desc(asistenteMensajes.creadoEn), desc(asistenteMensajes.id))
    .limit(Math.max(0, Math.trunc(limite)));
  return ultimos.reverse();
}

/** Mensajes del usuario y ultima actividad de la sesion. */
export async function resumirSesionAsistente(
  db: Db,
  sesionId: string,
): Promise<{ mensajesUsuario: number; ultimaActividad: Date | null }> {
  const [fila] = await db
    .select({
      mensajesUsuario: sql<number>`count(*) filter (where ${asistenteMensajes.rol} = 'usuario')::int`,
      ultimaActividad: max(asistenteMensajes.creadoEn),
    })
    .from(asistenteMensajes)
    .where(eq(asistenteMensajes.sesionId, sesionId));
  return {
    mensajesUsuario: fila?.mensajesUsuario ?? 0,
    ultimaActividad: fila?.ultimaActividad ?? null,
  };
}

/**
 * Cierra un mensaje del asistente que estaba en curso. Devuelve la fila actualizada o null
 * si no existe o ya no estaba en curso. El texto se recorta a 4000 caracteres.
 */
export async function finalizarMensajeAsistente(
  db: Db,
  id: number,
  datos: DatosFinalMensajeAsistente,
): Promise<AsistenteMensaje | null> {
  const [fila] = await db
    .update(asistenteMensajes)
    .set({
      texto: Array.from(datos.texto).slice(0, LONGITUD_MAXIMA_TEXTO_MENSAJE).join(""),
      resultado: datos.resultado,
      turnos: datos.turnos,
      usage: datos.usage ?? null,
      totalCostUsd: datos.totalCostUsd ?? null,
      herramientas: datos.herramientas ?? null,
    })
    .where(and(eq(asistenteMensajes.id, id), eq(asistenteMensajes.resultado, "en_curso")))
    .returning();
  return fila ?? null;
}

/** Propuestas de la sesion todavia confirmables (estado propuesta y sin caducar). */
export async function listarPropuestasPendientesSesion(
  db: Db,
  sesionId: string,
  ahora: Date = new Date(),
): Promise<AsistenteAccion[]> {
  return db
    .select()
    .from(asistenteAcciones)
    .where(
      and(
        eq(asistenteAcciones.sesionId, sesionId),
        eq(asistenteAcciones.estado, "propuesta"),
        gt(asistenteAcciones.caducaEn, ahora),
      ),
    )
    .orderBy(asc(asistenteAcciones.creadaEn), asc(asistenteAcciones.id));
}
