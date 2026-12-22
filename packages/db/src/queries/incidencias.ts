import { createHash } from "node:crypto";
import {
  and,
  asc,
  count,
  eq,
  getTableColumns,
  gte,
  inArray,
  isNull,
  like,
  lte,
  ne,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import type { Db } from "../client.js";
import {
  ajustes,
  incidencias,
  incidenciasEventos,
  type EstadoIncidencia,
  type Incidencia,
  type IncidenciaEvento,
} from "../schema.js";

/** Clave del ajuste que activa o apaga el agente de incidencias. */
export const AJUSTE_INCIDENCIAS_ACTIVO = "incidencias_activo";

/** `resultado` de las incidencias escaladas sin diagnosticar por el tope por hora. */
export const RESULTADO_TOPE_HORA = "agrupada por el tope de incidencias nuevas por hora";

/** Tamano maximo, en bytes, del paquete saneado de una incidencia. */
const TAMANO_MAXIMO_PAQUETE = 16384;

/** Texto del evento `fallo` que anota la primera reaparicion de una incidencia resuelta. */
export const TEXTO_REAPARICION = "reaparicion tras resuelta";

export const ESTADOS_INCIDENCIA: readonly EstadoIncidencia[] = [
  "nuevo",
  "diagnosticando",
  "explicado",
  "issue_creada",
  "en_pr",
  "observando",
  "resuelta",
  "escalada",
  "ignorada",
];

// Maquina de estados cerrada. `resuelta` desde `explicado` o `escalada` es el cierre de
// incidencias sin PR (externo, configuracion, catalogo fijo) que hace el propietario por
// Telegram (`/incidencia <id> resuelta`); la API de incidencias no lo ofrece y solo admite
// `resuelta` desde `observando` con PR fusionado (ADR-0007).
export const TRANSICIONES_INCIDENCIA: Readonly<
  Record<EstadoIncidencia, readonly EstadoIncidencia[]>
> = {
  nuevo: ["diagnosticando", "escalada", "ignorada"],
  diagnosticando: ["explicado", "nuevo", "escalada"],
  explicado: ["issue_creada", "resuelta", "escalada", "ignorada"],
  issue_creada: ["en_pr", "escalada", "ignorada"],
  en_pr: ["observando", "issue_creada", "escalada", "ignorada"],
  observando: ["resuelta", "issue_creada", "escalada", "ignorada"],
  resuelta: [],
  escalada: ["resuelta", "ignorada"],
  ignorada: [],
};

export interface EntradaHuella {
  componente: string;
  tipo: string;
  codigo?: string | null;
  mensaje: string;
}

/**
 * Normaliza un mensaje para que dos errores que solo difieren en rutas, ids,
 * fechas o numeros den el mismo texto.
 */
export function normalizarMensaje(mensaje: string): string {
  return mensaje
    .toLowerCase()
    .replace(/[a-z]:\\[^\s]*|(?:[\w.~@-]*\/)+[\w.~@-]+/g, "<ruta>")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g, "<id>")
    .replace(
      /\d{4}-\d{2}-\d{2}(?:[t ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:z|[+-]\d{2}:?\d{2})?)?/g,
      "<fecha>",
    )
    .replace(/\b[0-9a-f]{8,}\b/g, "<id>")
    .replace(/\d+/g, "<n>")
    .replace(/\s+/g, " ")
    .trim();
}

/** Huella sha256 (hex) de la incidencia a partir de componente, tipo, codigo y mensaje normalizado. */
export function calcularHuella(entrada: EntradaHuella): string {
  const base = [
    entrada.componente,
    entrada.tipo,
    entrada.codigo ?? "",
    normalizarMensaje(entrada.mensaje),
  ].join("\n");
  return createHash("sha256").update(base).digest("hex");
}

export interface DatosIncidencia {
  componente: string;
  tipo: string;
  codigo?: string | null;
  mensaje: string;
  paquete: unknown;
  ahora?: Date;
}

/**
 * Registra una incidencia deduplicada por huella: si ya existe suma una aparicion y actualiza
 * ultima_vez sin tocar estado, paquete ni intentos. Si la huella esta `resuelta` devuelve
 * `reaparecida` y anota un unico evento `fallo` con TEXTO_REAPARICION; no cambia el estado.
 * El upsert bloquea la fila dentro de la transaccion, asi que los registros concurrentes
 * no duplican el evento.
 */
export async function registrarIncidencia(
  db: Db,
  datos: DatosIncidencia,
): Promise<{ incidencia: Incidencia; nueva: boolean; reaparecida: boolean }> {
  const serializado = JSON.stringify(datos.paquete);
  if (serializado === undefined) {
    throw new Error("[ERROR] el paquete de la incidencia no es serializable");
  }
  if (Buffer.byteLength(serializado, "utf8") > TAMANO_MAXIMO_PAQUETE) {
    throw new Error(
      `[ERROR] el paquete de la incidencia supera el maximo de ${TAMANO_MAXIMO_PAQUETE} bytes`,
    );
  }

  const ahora = datos.ahora ?? new Date();
  const huella = calcularHuella(datos);
  return db.transaction(async (tx) => {
    const [fila] = await tx
      .insert(incidencias)
      .values({
        huella,
        componente: datos.componente,
        tipo: datos.tipo,
        codigo: datos.codigo ?? null,
        paquete: datos.paquete,
        primeraVez: ahora,
        ultimaVez: ahora,
        creadaEn: ahora,
        actualizadaEn: ahora,
      })
      .onConflictDoUpdate({
        target: incidencias.huella,
        set: {
          apariciones: sql`${incidencias.apariciones} + 1`,
          ultimaVez: ahora,
          actualizadaEn: ahora,
        },
      })
      .returning({ ...getTableColumns(incidencias), esNueva: sql<boolean>`(xmax = 0)` });
    if (!fila) {
      throw new Error("[ERROR] registrarIncidencia no devolvio ninguna fila");
    }
    const { esNueva, ...incidencia } = fila;
    const reaparecida = !esNueva && incidencia.estado === "resuelta";
    if (reaparecida) {
      const [previo] = await tx
        .select({ id: incidenciasEventos.id })
        .from(incidenciasEventos)
        .where(
          and(
            eq(incidenciasEventos.incidenciaId, incidencia.id),
            eq(incidenciasEventos.tipo, "fallo"),
            eq(incidenciasEventos.texto, TEXTO_REAPARICION),
          ),
        )
        .limit(1);
      if (!previo) {
        await tx.insert(incidenciasEventos).values({
          incidenciaId: incidencia.id,
          tipo: "fallo",
          texto: TEXTO_REAPARICION,
          creadoEn: ahora,
        });
      }
    }
    return { incidencia, nueva: esNueva, reaparecida };
  });
}

export async function obtenerIncidencia(db: Db, id: number): Promise<Incidencia | null> {
  const [fila] = await db.select().from(incidencias).where(eq(incidencias.id, id)).limit(1);
  return fila ?? null;
}

export async function listarIncidenciasPorEstado(
  db: Db,
  estado: EstadoIncidencia,
  limite = 50,
): Promise<Incidencia[]> {
  return db
    .select()
    .from(incidencias)
    .where(eq(incidencias.estado, estado))
    .orderBy(asc(incidencias.ultimaVez), asc(incidencias.id))
    .limit(limite);
}

/** Cuenta las incidencias creadas entre `desde` y `hasta` (ambos incluidos; sin `hasta`, sin limite). */
export async function contarIncidenciasNuevasDesde(
  db: Db,
  desde: Date,
  hasta?: Date,
): Promise<number> {
  const [fila] = await db
    .select({ total: count() })
    .from(incidencias)
    .where(
      and(
        gte(incidencias.primeraVez, desde),
        hasta === undefined ? undefined : lte(incidencias.primeraVez, hasta),
      ),
    );
  return fila?.total ?? 0;
}

/**
 * Indica si otra incidencia del componente tiene un arreglo fusionado entre `desde` y `hasta`
 * (ambos incluidos; evento `merge` de la transicion desde `en_pr` a `observando`). No mira el
 * estado actual: un arreglo sigue contando aunque la incidencia ya este en otro estado.
 */
export async function hayArregloEnObservacion(
  db: Db,
  datos: { componente: string; desde: Date; hasta: Date; excluirId: number },
): Promise<boolean> {
  const filas = await db
    .select({ id: incidencias.id })
    .from(incidencias)
    .innerJoin(incidenciasEventos, eq(incidenciasEventos.incidenciaId, incidencias.id))
    .where(
      and(
        eq(incidencias.componente, datos.componente),
        ne(incidencias.id, datos.excluirId),
        eq(incidenciasEventos.tipo, "merge"),
        like(incidenciasEventos.texto, "estado en\\_pr -> observando%"),
        gte(incidenciasEventos.creadoEn, datos.desde),
        lte(incidenciasEventos.creadoEn, datos.hasta),
      ),
    )
    .limit(1);
  return filas.length > 0;
}

/**
 * Apaga el agente de incidencias si esta activo y anota el evento `apagado` en la misma
 * transaccion; true solo para quien lo apaga.
 */
export async function apagarAgentePorRegresion(
  db: Db,
  datos: { incidenciaId: number; texto: string; ahora?: Date },
): Promise<boolean> {
  const ahora = datos.ahora ?? new Date();
  return db.transaction(async (tx) => {
    const apagados = await tx
      .update(ajustes)
      .set({ valor: "0", actualizadoEn: ahora })
      .where(and(eq(ajustes.clave, AJUSTE_INCIDENCIAS_ACTIVO), eq(ajustes.valor, "1")))
      .returning({ clave: ajustes.clave });
    if (apagados.length === 0) {
      return false;
    }
    await tx.insert(incidenciasEventos).values({
      incidenciaId: datos.incidenciaId,
      tipo: "apagado",
      texto: datos.texto,
      creadoEn: ahora,
    });
    return true;
  });
}

/**
 * Pasa a `escalada` por el tope de incidencias nuevas por hora una incidencia en `nuevo` o
 * `diagnosticando`, con el evento `escalada` en la misma transaccion. Bloquea la fila antes de
 * leer el estado, asi que una transicion concurrente espera y no deja la incidencia sin agrupar.
 * Devuelve false si no estaba en esos estados o no existe.
 */
export async function agruparPorTope(
  db: Db,
  datos: { id: number; ahora: Date },
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [actual] = await tx
      .select({ estado: incidencias.estado })
      .from(incidencias)
      .where(eq(incidencias.id, datos.id))
      .limit(1)
      .for("update");
    if (!actual || (actual.estado !== "nuevo" && actual.estado !== "diagnosticando")) {
      return false;
    }
    const previo = actual.estado;
    const filas = await tx
      .update(incidencias)
      .set({
        estado: "escalada",
        resultado: RESULTADO_TOPE_HORA,
        actualizadaEn: datos.ahora,
      })
      .where(and(eq(incidencias.id, datos.id), eq(incidencias.estado, previo)))
      .returning({ id: incidencias.id });
    if (filas.length === 0) {
      return false;
    }
    await tx.insert(incidenciasEventos).values({
      incidenciaId: datos.id,
      tipo: "escalada",
      texto: `estado ${previo} -> escalada (tope por hora)`,
      creadoEn: datos.ahora,
    });
    return true;
  });
}

/** Suma los intentos de todas las incidencias con el mismo componente y codigo. */
export async function contarIntentosCausa(
  db: Db,
  causa: { componente: string; codigo: string | null },
): Promise<number> {
  const [fila] = await db
    .select({ total: sql<number>`coalesce(sum(${incidencias.intentos}), 0)::int` })
    .from(incidencias)
    .where(
      and(
        eq(incidencias.componente, causa.componente),
        causa.codigo === null ? isNull(incidencias.codigo) : eq(incidencias.codigo, causa.codigo),
      ),
    );
  return fila?.total ?? 0;
}

/** Unica via para subir `intentos`: incremento atomico. */
export async function registrarIntento(
  db: Db,
  id: number,
  ahora: Date = new Date(),
): Promise<Incidencia> {
  const [fila] = await db
    .update(incidencias)
    .set({ intentos: sql`${incidencias.intentos} + 1`, actualizadaEn: ahora })
    .where(eq(incidencias.id, id))
    .returning();
  if (!fila) {
    throw new Error(`[ERROR] la incidencia ${id} no existe`);
  }
  return fila;
}

export interface TransicionIncidencia {
  id: number;
  a: EstadoIncidencia;
  issueNumero?: number;
  prNumero?: number;
  shaArreglo?: string;
  resultado?: string;
  causaProbable?: string;
  clasificacion?: Incidencia["clasificacion"];
  ahora?: Date;
  /** Estado que leyo quien pide la transicion; si ya no coincide se rechaza. */
  de?: EstadoIncidencia;
  /** Evento que se inserta en la misma transaccion que el cambio de estado. */
  evento?: { tipo: IncidenciaEvento["tipo"]; texto: string };
}

export class TransicionIncidenciaInvalidaError extends Error {
  constructor(
    mensaje: string,
    readonly motivo: "inexistente" | "transicion" | "requisito" | "concurrencia",
  ) {
    super(mensaje);
    this.name = "TransicionIncidenciaInvalidaError";
  }
}

/**
 * Cambia el estado de una incidencia validando la tabla de transiciones y los
 * requisitos de cada estado. Usa compare-and-set sobre el estado previo y nunca
 * modifica `intentos` ni `apariciones`.
 */
export async function transicionarIncidencia(
  db: Db,
  t: TransicionIncidencia,
): Promise<Incidencia> {
  return db.transaction(async (tx) => {
    const [actual] = await tx.select().from(incidencias).where(eq(incidencias.id, t.id)).limit(1);
    if (!actual) {
      throw new TransicionIncidenciaInvalidaError(
        `[ERROR] la incidencia ${t.id} no existe`,
        "inexistente",
      );
    }
    if (t.de !== undefined && actual.estado !== t.de) {
      throw new TransicionIncidenciaInvalidaError(
        `[ERROR] la incidencia ${t.id} ya no esta en ${t.de}`,
        "concurrencia",
      );
    }
    if (!TRANSICIONES_INCIDENCIA[actual.estado].includes(t.a)) {
      throw new TransicionIncidenciaInvalidaError(
        `[ERROR] transicion no permitida: ${actual.estado} -> ${t.a}`,
        "transicion",
      );
    }
    const issueNumero = t.issueNumero ?? actual.issueNumero;
    const prNumero = t.prNumero ?? actual.prNumero;
    if (t.a === "issue_creada" && issueNumero === null) {
      throw new TransicionIncidenciaInvalidaError(
        "[ERROR] issue_creada exige issue_numero",
        "requisito",
      );
    }
    if ((t.a === "en_pr" || t.a === "observando") && prNumero === null) {
      throw new TransicionIncidenciaInvalidaError(`[ERROR] ${t.a} exige pr_numero`, "requisito");
    }

    const [fila] = await tx
      .update(incidencias)
      .set({
        estado: t.a,
        actualizadaEn: t.ahora ?? new Date(),
        ...(t.issueNumero !== undefined && { issueNumero: t.issueNumero }),
        ...(t.prNumero !== undefined && { prNumero: t.prNumero }),
        ...(t.shaArreglo !== undefined && { shaArreglo: t.shaArreglo }),
        ...(t.resultado !== undefined && { resultado: t.resultado }),
        ...(t.causaProbable !== undefined && { causaProbable: t.causaProbable }),
        ...(t.clasificacion !== undefined && { clasificacion: t.clasificacion }),
      })
      .where(and(eq(incidencias.id, t.id), eq(incidencias.estado, actual.estado)))
      .returning();
    if (!fila) {
      throw new TransicionIncidenciaInvalidaError(
        `[ERROR] la incidencia ${t.id} cambio de estado durante la transicion`,
        "concurrencia",
      );
    }
    if (t.evento) {
      await tx.insert(incidenciasEventos).values({
        incidenciaId: t.id,
        tipo: t.evento.tipo,
        texto: t.evento.texto,
        ...(t.ahora !== undefined && { creadoEn: t.ahora }),
      });
    }
    return fila;
  });
}

export async function registrarEventoIncidencia(
  db: Db,
  e: { incidenciaId: number; tipo: IncidenciaEvento["tipo"]; texto: string; ahora?: Date },
): Promise<IncidenciaEvento> {
  const [fila] = await db
    .insert(incidenciasEventos)
    .values({
      incidenciaId: e.incidenciaId,
      tipo: e.tipo,
      texto: e.texto,
      ...(e.ahora !== undefined && { creadoEn: e.ahora }),
    })
    .returning();
  if (!fila) {
    throw new Error("[ERROR] registrarEventoIncidencia no devolvio ninguna fila");
  }
  return fila;
}

export async function listarEventosIncidencia(
  db: Db,
  incidenciaId: number,
): Promise<IncidenciaEvento[]> {
  return db
    .select()
    .from(incidenciasEventos)
    .where(eq(incidenciasEventos.incidenciaId, incidenciaId))
    .orderBy(asc(incidenciasEventos.creadoEn), asc(incidenciasEventos.id));
}

export async function obtenerAjuste(db: Db, clave: string): Promise<string | null> {
  const [fila] = await db.select().from(ajustes).where(eq(ajustes.clave, clave)).limit(1);
  return fila?.valor ?? null;
}

export async function guardarAjuste(
  db: Db,
  clave: string,
  valor: string,
  ahora: Date = new Date(),
): Promise<void> {
  await db
    .insert(ajustes)
    .values({ clave, valor, actualizadoEn: ahora })
    .onConflictDoUpdate({ target: ajustes.clave, set: { valor, actualizadoEn: ahora } });
}

export interface InformeIncidencia {
  id: number;
  clasificacion: NonNullable<Incidencia["clasificacion"]>;
  causaProbable: string;
  explicacion: string;
  accionPropietario?: string;
  ahora?: Date;
}

/**
 * Guarda el diagnostico del agente de incidencias. Solo admite `nuevo` y `diagnosticando`
 * y no cambia el estado. Usa compare-and-set sobre el estado leido.
 */
export async function guardarInformeIncidencia(db: Db, informe: InformeIncidencia): Promise<void> {
  const ahora = informe.ahora ?? new Date();
  await db.transaction(async (tx) => {
    const [actual] = await tx
      .select()
      .from(incidencias)
      .where(eq(incidencias.id, informe.id))
      .limit(1);
    if (!actual) {
      throw new TransicionIncidenciaInvalidaError(
        `[ERROR] la incidencia ${informe.id} no existe`,
        "inexistente",
      );
    }
    if (actual.estado !== "nuevo" && actual.estado !== "diagnosticando") {
      throw new TransicionIncidenciaInvalidaError(
        `[ERROR] el informe no se admite en el estado ${actual.estado}`,
        "transicion",
      );
    }

    const resultado = JSON.stringify({
      explicacion: informe.explicacion,
      accionPropietario: informe.accionPropietario ?? null,
    });
    const [fila] = await tx
      .update(incidencias)
      .set({
        clasificacion: informe.clasificacion,
        causaProbable: informe.causaProbable,
        resultado,
        avisoPendiente: true,
        actualizadaEn: ahora,
      })
      .where(and(eq(incidencias.id, informe.id), eq(incidencias.estado, actual.estado)))
      .returning({ id: incidencias.id });
    if (!fila) {
      throw new TransicionIncidenciaInvalidaError(
        `[ERROR] la incidencia ${informe.id} cambio de estado durante el informe`,
        "concurrencia",
      );
    }

    await tx.insert(incidenciasEventos).values({
      incidenciaId: informe.id,
      tipo: "diagnostico",
      texto: informe.causaProbable,
      creadoEn: ahora,
    });
  });
}

/**
 * Registra que el agente lanzo un arreglo para una incidencia en `issue_creada`:
 * incremento atomico de `intentos` y evento `arreglo_lanzado`. No cambia el estado.
 */
export async function registrarArregloLanzado(
  db: Db,
  datos: { id: number; ahora?: Date },
): Promise<void> {
  const ahora = datos.ahora ?? new Date();
  await db.transaction(async (tx) => {
    const [actual] = await tx
      .select({ estado: incidencias.estado })
      .from(incidencias)
      .where(eq(incidencias.id, datos.id))
      .limit(1);
    if (!actual) {
      throw new TransicionIncidenciaInvalidaError(
        `[ERROR] la incidencia ${datos.id} no existe`,
        "inexistente",
      );
    }
    if (actual.estado !== "issue_creada") {
      throw new TransicionIncidenciaInvalidaError(
        `[ERROR] el arreglo no se admite en el estado ${actual.estado}`,
        "transicion",
      );
    }

    const [fila] = await tx
      .update(incidencias)
      .set({ intentos: sql`${incidencias.intentos} + 1`, actualizadaEn: ahora })
      .where(and(eq(incidencias.id, datos.id), eq(incidencias.estado, "issue_creada")))
      .returning({ id: incidencias.id });
    if (!fila) {
      throw new TransicionIncidenciaInvalidaError(
        `[ERROR] la incidencia ${datos.id} cambio de estado durante el arreglo`,
        "concurrencia",
      );
    }

    await tx.insert(incidenciasEventos).values({
      incidenciaId: datos.id,
      tipo: "arreglo_lanzado",
      texto: "arreglo lanzado por el agente",
      creadoEn: ahora,
    });
  });
}

/**
 * Incidencias que pueden generar un aviso: las abiertas, las actualizadas desde `desde`
 * y las que tienen un informe pendiente de enviar, cada una con sus eventos.
 */
export async function listarIncidenciasVigiladas(
  db: Db,
  desde: Date,
): Promise<Array<{ incidencia: Incidencia; eventos: IncidenciaEvento[] }>> {
  const filas = await db
    .select()
    .from(incidencias)
    .where(
      or(
        notInArray(incidencias.estado, ["resuelta", "ignorada"]),
        gte(incidencias.actualizadaEn, desde),
        eq(incidencias.avisoPendiente, true),
      ),
    )
    .orderBy(asc(incidencias.id));
  if (filas.length === 0) {
    return [];
  }
  const eventos = await db
    .select()
    .from(incidenciasEventos)
    .where(
      inArray(
        incidenciasEventos.incidenciaId,
        filas.map((fila) => fila.id),
      ),
    )
    .orderBy(asc(incidenciasEventos.creadoEn), asc(incidenciasEventos.id));
  const porIncidencia = new Map<number, IncidenciaEvento[]>(filas.map((fila) => [fila.id, []]));
  for (const evento of eventos) {
    porIncidencia.get(evento.incidenciaId)?.push(evento);
  }
  return filas.map((incidencia) => ({
    incidencia,
    eventos: porIncidencia.get(incidencia.id) ?? [],
  }));
}

/**
 * Marca un aviso como enviado con un evento `aviso` cuyo texto es la clave. Bloquea la
 * incidencia para que dos reclamaciones simultaneas no dupliquen el envio.
 */
export async function reclamarAviso(
  db: Db,
  datos: { incidenciaId: number; clave: string; ahora?: Date },
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [incidencia] = await tx
      .select({ id: incidencias.id })
      .from(incidencias)
      .where(eq(incidencias.id, datos.incidenciaId))
      .for("update");
    if (!incidencia) {
      return false;
    }
    const [previo] = await tx
      .select({ id: incidenciasEventos.id })
      .from(incidenciasEventos)
      .where(
        and(
          eq(incidenciasEventos.incidenciaId, datos.incidenciaId),
          eq(incidenciasEventos.tipo, "aviso"),
          eq(incidenciasEventos.texto, datos.clave),
        ),
      )
      .limit(1);
    if (previo) {
      return false;
    }
    await tx.insert(incidenciasEventos).values({
      incidenciaId: datos.incidenciaId,
      tipo: "aviso",
      texto: datos.clave,
      ...(datos.ahora !== undefined && { creadoEn: datos.ahora }),
    });
    return true;
  });
}

/** Deshace `reclamarAviso` cuando el envio falla. */
export async function liberarAviso(
  db: Db,
  datos: { incidenciaId: number; clave: string },
): Promise<void> {
  await db
    .delete(incidenciasEventos)
    .where(
      and(
        eq(incidenciasEventos.incidenciaId, datos.incidenciaId),
        eq(incidenciasEventos.tipo, "aviso"),
        eq(incidenciasEventos.texto, datos.clave),
      ),
    );
}

/** Reclama el informe pendiente de una incidencia; true solo para quien lo apaga. */
export async function reclamarInforme(db: Db, id: number): Promise<boolean> {
  const filas = await db
    .update(incidencias)
    .set({ avisoPendiente: false })
    .where(and(eq(incidencias.id, id), eq(incidencias.avisoPendiente, true)))
    .returning({ id: incidencias.id });
  return filas.length > 0;
}

/** Deja de nuevo pendiente el informe cuando el envio falla. */
export async function restaurarInforme(db: Db, id: number): Promise<void> {
  await db.update(incidencias).set({ avisoPendiente: true }).where(eq(incidencias.id, id));
}

/** Numero de incidencias de cada estado presente. */
export async function contarIncidenciasPorEstado(
  db: Db,
): Promise<Partial<Record<EstadoIncidencia, number>>> {
  const filas = await db
    .select({ estado: incidencias.estado, total: count() })
    .from(incidencias)
    .groupBy(incidencias.estado);
  return Object.fromEntries(filas.map((fila) => [fila.estado, fila.total]));
}
