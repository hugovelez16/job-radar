import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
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

export const resultadoEjecucionEnum = pgEnum("resultado_ejecucion", ["ok", "parcial", "error"]);

export const estadoEnvioEnum = pgEnum("estado_envio", ["pendiente", "enviado", "fallido"]);

export const origenDestinatarioEnum = pgEnum("origen_destinatario", ["oferta", "manual"]);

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
  },
  (t) => [
    unique("ofertas_ats_ats_slug_id_externo_unico").on(t.ats, t.atsSlug, t.idExterno),
    index("ofertas_empresa_id_idx").on(t.empresaId),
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
