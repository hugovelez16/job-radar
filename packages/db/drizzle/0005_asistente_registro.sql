CREATE TYPE "public"."estado_accion_asistente" AS ENUM('propuesta', 'confirmada', 'ejecutada', 'fallida', 'cancelada', 'caducada', 'obsoleta');--> statement-breakpoint
CREATE TYPE "public"."resultado_mensaje_asistente" AS ENUM('en_curso', 'ok', 'tope', 'timeout', 'error');--> statement-breakpoint
CREATE TYPE "public"."rol_asistente" AS ENUM('usuario', 'asistente');--> statement-breakpoint
CREATE TYPE "public"."tipo_accion_asistente" AS ENUM('cambiar_estado', 'recalcular_puntuacion');--> statement-breakpoint
CREATE TABLE "asistente_acciones" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "asistente_acciones_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"sesion_id" uuid NOT NULL,
	"mensaje_id" integer,
	"tipo" "tipo_accion_asistente" NOT NULL,
	"oferta_id" integer,
	"oferta_titulo" text NOT NULL,
	"parametros" jsonb NOT NULL,
	"estado_actual" jsonb,
	"motivo_modelo" text NOT NULL,
	"estado" "estado_accion_asistente" DEFAULT 'propuesta' NOT NULL,
	"valores_anteriores" jsonb,
	"resultado" text,
	"creada_en" timestamp with time zone DEFAULT now() NOT NULL,
	"caduca_en" timestamp with time zone NOT NULL,
	"resuelta_en" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "asistente_mensajes" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "asistente_mensajes_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"sesion_id" uuid NOT NULL,
	"rol" "rol_asistente" NOT NULL,
	"texto" text NOT NULL,
	"resultado" "resultado_mensaje_asistente" NOT NULL,
	"turnos" integer DEFAULT 0 NOT NULL,
	"usage" jsonb,
	"total_cost_usd" numeric(12, 6),
	"herramientas" jsonb,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "asistente_mensajes_texto_longitud" CHECK (char_length("asistente_mensajes"."texto") <= 4000)
);
--> statement-breakpoint
ALTER TABLE "asistente_acciones" ADD CONSTRAINT "asistente_acciones_mensaje_id_asistente_mensajes_id_fk" FOREIGN KEY ("mensaje_id") REFERENCES "public"."asistente_mensajes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asistente_acciones" ADD CONSTRAINT "asistente_acciones_oferta_id_ofertas_id_fk" FOREIGN KEY ("oferta_id") REFERENCES "public"."ofertas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "asistente_acciones_creada_en_idx" ON "asistente_acciones" USING btree ("creada_en");--> statement-breakpoint
CREATE INDEX "asistente_acciones_oferta_id_idx" ON "asistente_acciones" USING btree ("oferta_id");--> statement-breakpoint
CREATE INDEX "asistente_acciones_estado_caduca_en_idx" ON "asistente_acciones" USING btree ("estado","caduca_en");--> statement-breakpoint
CREATE INDEX "asistente_mensajes_creado_en_idx" ON "asistente_mensajes" USING btree ("creado_en");--> statement-breakpoint
CREATE INDEX "asistente_mensajes_sesion_id_idx" ON "asistente_mensajes" USING btree ("sesion_id");