import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const estadoEmpresaEnum = pgEnum("estado_empresa", [
  "candidata",
  "aprobada",
  "descartada",
]);

export const estadoOfertaEnum = pgEnum("estado_oferta", [
  "nueva",
  "interesa",
  "aplicada",
  "entrevista",
  "descartada",
  "rechazada_por_agente",
]);

export const estadoExtraccionOfertaEnum = pgEnum("estado_extraccion_oferta", [
  "pendiente",
  "extraida",
  "descartada_previo",
  "fallida",
]);

export const resultadoEjecucionEnum = pgEnum("resultado_ejecucion", ["ok", "parcial", "error"]);

export const estadoEnvioEnum = pgEnum("estado_envio", ["pendiente", "enviado", "fallido"]);

export const origenDestinatarioEnum = pgEnum("origen_destinatario", ["oferta", "manual"]);

export const rolAsistenteEnum = pgEnum("rol_asistente", ["usuario", "asistente"]);

export const resultadoMensajeAsistenteEnum = pgEnum("resultado_mensaje_asistente", [
  "en_curso",
  "ok",
  "tope",
  "timeout",
  "error",
]);

export const tipoAccionAsistenteEnum = pgEnum("tipo_accion_asistente", [
  "cambiar_estado",
  "recalcular_puntuacion",
]);

export const estadoAccionAsistenteEnum = pgEnum("estado_accion_asistente", [
  "propuesta",
  "confirmada",
  "ejecutada",
  "fallida",
  "cancelada",
  "caducada",
  "obsoleta",
]);

// Error registrado durante una pasada del worker, asociado a una empresa.
export interface ErrorEjecucion {
  empresaId: number;
  mensaje: string;
}

// Desglose de una puntuacion: cada variable del baremo con su peso, factor y puntos,
// y las penalizaciones aplicadas. Se guarda en puntuaciones.desglose (jsonb).
export interface VariableDesglose {
  variable: string;
  peso: number;
  factor: number;
  puntos: number;
  detalle: string;
}

export interface PenalizacionDesglose {
  variable: string;
  puntos: number;
  detalle: string;
}

export interface DesglosePuntuacion {
  version: 1;
  prioridad: string;
  variables: VariableDesglose[];
  penalizaciones: PenalizacionDesglose[];
  total: number;
}

export const empresas = pgTable(
  "empresas",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    nombre: text("nombre").notNull(),
    estado: estadoEmpresaEnum("estado").notNull().default("candidata"),
    ats: text("ats"),
    atsSlug: text("ats_slug"),
    urlEmpleo: text("url_empleo"),
    creadaEn: timestamp("creada_en", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("empresas_ats_ats_slug_unico").on(t.ats, t.atsSlug)],
);

export const ofertas = pgTable(
  "ofertas",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    empresaId: integer("empresa_id")
      .notNull()
      .references(() => empresas.id, { onDelete: "cascade" }),
    ats: text("ats").notNull(),
    atsSlug: text("ats_slug").notNull(),
    idExterno: text("id_externo").notNull(),
    titulo: text("titulo").notNull(),
    texto: text("texto").notNull(),
    ubicacion: text("ubicacion"),
    sueldo: text("sueldo"),
    url: text("url").notNull(),
    primeraVez: timestamp("primera_vez", { withTimezone: true }).notNull().defaultNow(),
    ultimaVez: timestamp("ultima_vez", { withTimezone: true }).notNull().defaultNow(),
    desaparecida: boolean("desaparecida").notNull().default(false),
    // Datos extraidos por el agente de extraccion (ADR-0008). Todos nullable salvo
    // extraccionIntentos. Los CHECK admiten null: una columna sin extraer no falla.
    estadoExtraccion: estadoExtraccionOfertaEnum("estado_extraccion"),
    extraidaEn: timestamp("extraida_en", { withTimezone: true }),
    modeloExtraccion: text("modelo_extraccion"),
    versionExtraccion: integer("version_extraccion"),
    extraccionIntentos: integer("extraccion_intentos").notNull().default(0),
    zonaUbicacion: text("zona_ubicacion"),
    ubicacionNormalizada: text("ubicacion_normalizada"),
    modalidad: text("modalidad"),
    sueldoMin: integer("sueldo_min"),
    sueldoMax: integer("sueldo_max"),
    sueldoMoneda: text("sueldo_moneda"),
    sueldoPeriodo: text("sueldo_periodo"),
    experienciaAnosMin: integer("experiencia_anos_min"),
    experienciaAnosMax: integer("experiencia_anos_max"),
    contrato: text("contrato"),
    idiomasExigidos: jsonb("idiomas_exigidos"),
    requisitosObligatorios: jsonb("requisitos_obligatorios"),
    requisitosDeseables: jsonb("requisitos_deseables"),
    evidenciasExtraccion: jsonb("evidencias_extraccion"),
  },
  (t) => [
    unique("ofertas_ats_ats_slug_id_externo_unico").on(t.ats, t.atsSlug, t.idExterno),
    index("ofertas_empresa_id_idx").on(t.empresaId),
    check(
      "ofertas_zona_ubicacion_valida",
      sql`${t.zonaUbicacion} IN ('granada', 'andalucia', 'espana', 'europa', 'remoto_espana', 'remoto_europa', 'remoto_global', 'fuera_de_europa', 'remoto_fuera_de_europa')`,
    ),
    check(
      "ofertas_modalidad_valida",
      sql`${t.modalidad} IN ('presencial', 'hibrido', 'remoto')`,
    ),
    check("ofertas_sueldo_min_positivo", sql`${t.sueldoMin} > 0`),
    check("ofertas_sueldo_max_coherente", sql`${t.sueldoMax} >= ${t.sueldoMin}`),
    check("ofertas_sueldo_moneda_valida", sql`${t.sueldoMoneda} ~ '^[A-Z]{3}$'`),
    check(
      "ofertas_sueldo_periodo_valido",
      sql`${t.sueldoPeriodo} IN ('ano', 'mes', 'dia', 'hora')`,
    ),
    check(
      "ofertas_experiencia_min_rango",
      sql`${t.experienciaAnosMin} BETWEEN 0 AND 30`,
    ),
    check(
      "ofertas_experiencia_max_coherente",
      sql`${t.experienciaAnosMax} BETWEEN 0 AND 30 AND ${t.experienciaAnosMax} >= ${t.experienciaAnosMin}`,
    ),
    check(
      "ofertas_contrato_valido",
      sql`${t.contrato} IN ('indefinido', 'temporal_con_opcion_a_indefinido', 'temporal', 'freelance')`,
    ),
    index("ofertas_estado_extraccion_idx").on(t.estadoExtraccion),
    index("ofertas_zona_ubicacion_idx").on(t.zonaUbicacion),
    index("ofertas_modalidad_idx").on(t.modalidad),
    index("ofertas_sueldo_max_idx").on(t.sueldoMax),
  ],
);

export const puntuaciones = pgTable(
  "puntuaciones",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    ofertaId: integer("oferta_id")
      .notNull()
      .references(() => ofertas.id, { onDelete: "cascade" }),
    puntuacion: integer("puntuacion").notNull(),
    motivo: text("motivo").notNull(),
    modelo: text("modelo"),
    desglose: jsonb("desglose").$type<DesglosePuntuacion>(),
    resumen: text("resumen"),
    creadaEn: timestamp("creada_en", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("puntuaciones_puntuacion_rango", sql`${t.puntuacion} BETWEEN 0 AND 100`),
    index("puntuaciones_oferta_id_idx").on(t.ofertaId),
  ],
);

export const estadosOferta = pgTable("estados_oferta", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  ofertaId: integer("oferta_id")
    .notNull()
    .unique("estados_oferta_oferta_id_unico")
    .references(() => ofertas.id, { onDelete: "cascade" }),
  estado: estadoOfertaEnum("estado").notNull().default("nueva"),
  notas: text("notas"),
  actualizadoEn: timestamp("actualizado_en", { withTimezone: true }).notNull().defaultNow(),
});

export const ejecuciones = pgTable("ejecuciones", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  inicio: timestamp("inicio", { withTimezone: true }).notNull().defaultNow(),
  fin: timestamp("fin", { withTimezone: true }),
  resultado: resultadoEjecucionEnum("resultado"),
  errores: jsonb("errores").$type<ErrorEjecucion[]>().notNull().default([]),
});

export const envios = pgTable(
  "envios",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    ofertaId: integer("oferta_id").references(() => ofertas.id, { onDelete: "cascade" }),
    empresaId: integer("empresa_id").references(() => empresas.id, { onDelete: "cascade" }),
    destinatario: text("destinatario").notNull(),
    origenDestinatario: origenDestinatarioEnum("origen_destinatario").notNull(),
    asunto: text("asunto").notNull(),
    estado: estadoEnvioEnum("estado").notNull().default("pendiente"),
    creadoEn: timestamp("creado_en", { withTimezone: true }).notNull().defaultNow(),
    aprobadoEn: timestamp("aprobado_en", { withTimezone: true }),
    reservadoEn: timestamp("reservado_en", { withTimezone: true }),
    enviadoEn: timestamp("enviado_en", { withTimezone: true }),
    error: text("error"),
  },
  (t) => [
    check(
      "envios_destino_exclusivo",
      sql`(${t.ofertaId} IS NOT NULL AND ${t.empresaId} IS NULL) OR (${t.ofertaId} IS NULL AND ${t.empresaId} IS NOT NULL)`,
    ),
    check(
      "envios_destinatario_normalizado",
      sql`${t.destinatario} = lower(btrim(${t.destinatario})) AND length(${t.destinatario}) > 0`,
    ),
    uniqueIndex("envios_oferta_destinatario_unico")
      .on(t.ofertaId, t.destinatario)
      .where(sql`${t.ofertaId} IS NOT NULL`),
    uniqueIndex("envios_empresa_destinatario_unico")
      .on(t.empresaId, t.destinatario)
      .where(sql`${t.empresaId} IS NOT NULL`),
    index("envios_estado_enviado_en_idx").on(t.estado, t.enviadoEn),
    index("envios_reservado_en_idx").on(t.reservadoEn),
  ],
);

// Registro de los mensajes del asistente. El texto se limita a 4000 caracteres.
export const asistenteMensajes = pgTable(
  "asistente_mensajes",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    sesionId: uuid("sesion_id").notNull(),
    rol: rolAsistenteEnum("rol").notNull(),
    texto: text("texto").notNull(),
    resultado: resultadoMensajeAsistenteEnum("resultado").notNull(),
    turnos: integer("turnos").notNull().default(0),
    usage: jsonb("usage"),
    totalCostUsd: numeric("total_cost_usd", { precision: 12, scale: 6 }),
    herramientas: jsonb("herramientas").$type<unknown[]>(),
    creadoEn: timestamp("creado_en", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("asistente_mensajes_texto_longitud", sql`char_length(${t.texto}) <= 4000`),
    index("asistente_mensajes_creado_en_idx").on(t.creadoEn),
    index("asistente_mensajes_sesion_id_idx").on(t.sesionId),
  ],
);

// Propuestas de accion del asistente y su resolucion. Al borrar el mensaje o la oferta
// la accion se conserva con la referencia a null.
export const asistenteAcciones = pgTable(
  "asistente_acciones",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    sesionId: uuid("sesion_id").notNull(),
    mensajeId: integer("mensaje_id").references(() => asistenteMensajes.id, {
      onDelete: "set null",
    }),
    tipo: tipoAccionAsistenteEnum("tipo").notNull(),
    ofertaId: integer("oferta_id").references(() => ofertas.id, { onDelete: "set null" }),
    ofertaTitulo: text("oferta_titulo").notNull(),
    parametros: jsonb("parametros").notNull(),
    estadoActual: jsonb("estado_actual"),
    motivoModelo: text("motivo_modelo").notNull(),
    estado: estadoAccionAsistenteEnum("estado").notNull().default("propuesta"),
    valoresAnteriores: jsonb("valores_anteriores"),
    resultado: text("resultado"),
    creadaEn: timestamp("creada_en", { withTimezone: true }).notNull().defaultNow(),
    caducaEn: timestamp("caduca_en", { withTimezone: true }).notNull(),
    resueltaEn: timestamp("resuelta_en", { withTimezone: true }),
  },
  (t) => [
    index("asistente_acciones_creada_en_idx").on(t.creadaEn),
    index("asistente_acciones_oferta_id_idx").on(t.ofertaId),
    index("asistente_acciones_estado_caduca_en_idx").on(t.estado, t.caducaEn),
  ],
);

export type Empresa = typeof empresas.$inferSelect;
export type NuevaEmpresa = typeof empresas.$inferInsert;
export type Oferta = typeof ofertas.$inferSelect;
export type NuevaOferta = typeof ofertas.$inferInsert;
export type Puntuacion = typeof puntuaciones.$inferSelect;
export type NuevaPuntuacion = typeof puntuaciones.$inferInsert;
export type EstadoOferta = typeof estadosOferta.$inferSelect;
export type NuevoEstadoOferta = typeof estadosOferta.$inferInsert;
export type Ejecucion = typeof ejecuciones.$inferSelect;
export type NuevaEjecucion = typeof ejecuciones.$inferInsert;
export type Envio = typeof envios.$inferSelect;
export type NuevoEnvio = typeof envios.$inferInsert;
export type EstadoEnvio = Envio["estado"];
export type OrigenDestinatario = Envio["origenDestinatario"];
export type AsistenteMensaje = typeof asistenteMensajes.$inferSelect;
export type NuevoAsistenteMensaje = typeof asistenteMensajes.$inferInsert;
export type AsistenteAccion = typeof asistenteAcciones.$inferSelect;
export type NuevaAsistenteAccion = typeof asistenteAcciones.$inferInsert;
