CREATE TYPE "public"."estado_extraccion_oferta" AS ENUM('pendiente', 'extraida', 'descartada_previo', 'fallida');--> statement-breakpoint
ALTER TABLE "ofertas" ADD COLUMN "estado_extraccion" "estado_extraccion_oferta";--> statement-breakpoint
ALTER TABLE "ofertas" ADD COLUMN "extraida_en" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "ofertas" ADD COLUMN "modelo_extraccion" text;--> statement-breakpoint
ALTER TABLE "ofertas" ADD COLUMN "version_extraccion" integer;--> statement-breakpoint
ALTER TABLE "ofertas" ADD COLUMN "extraccion_intentos" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "ofertas" ADD COLUMN "zona_ubicacion" text;--> statement-breakpoint
ALTER TABLE "ofertas" ADD COLUMN "ubicacion_normalizada" text;--> statement-breakpoint
ALTER TABLE "ofertas" ADD COLUMN "modalidad" text;--> statement-breakpoint
ALTER TABLE "ofertas" ADD COLUMN "sueldo_min" integer;--> statement-breakpoint
ALTER TABLE "ofertas" ADD COLUMN "sueldo_max" integer;--> statement-breakpoint
ALTER TABLE "ofertas" ADD COLUMN "sueldo_moneda" text;--> statement-breakpoint
ALTER TABLE "ofertas" ADD COLUMN "sueldo_periodo" text;--> statement-breakpoint
ALTER TABLE "ofertas" ADD COLUMN "experiencia_anos_min" integer;--> statement-breakpoint
ALTER TABLE "ofertas" ADD COLUMN "experiencia_anos_max" integer;--> statement-breakpoint
ALTER TABLE "ofertas" ADD COLUMN "contrato" text;--> statement-breakpoint
ALTER TABLE "ofertas" ADD COLUMN "idiomas_exigidos" jsonb;--> statement-breakpoint
ALTER TABLE "ofertas" ADD COLUMN "requisitos_obligatorios" jsonb;--> statement-breakpoint
ALTER TABLE "ofertas" ADD COLUMN "requisitos_deseables" jsonb;--> statement-breakpoint
ALTER TABLE "ofertas" ADD COLUMN "evidencias_extraccion" jsonb;--> statement-breakpoint
CREATE INDEX "ofertas_estado_extraccion_idx" ON "ofertas" USING btree ("estado_extraccion");--> statement-breakpoint
CREATE INDEX "ofertas_zona_ubicacion_idx" ON "ofertas" USING btree ("zona_ubicacion");--> statement-breakpoint
CREATE INDEX "ofertas_modalidad_idx" ON "ofertas" USING btree ("modalidad");--> statement-breakpoint
CREATE INDEX "ofertas_sueldo_max_idx" ON "ofertas" USING btree ("sueldo_max");--> statement-breakpoint
ALTER TABLE "ofertas" ADD CONSTRAINT "ofertas_zona_ubicacion_valida" CHECK ("ofertas"."zona_ubicacion" IN ('granada', 'andalucia', 'espana', 'europa', 'remoto_espana', 'remoto_europa', 'remoto_global', 'fuera_de_europa', 'remoto_fuera_de_europa'));--> statement-breakpoint
ALTER TABLE "ofertas" ADD CONSTRAINT "ofertas_modalidad_valida" CHECK ("ofertas"."modalidad" IN ('presencial', 'hibrido', 'remoto'));--> statement-breakpoint
ALTER TABLE "ofertas" ADD CONSTRAINT "ofertas_sueldo_min_positivo" CHECK ("ofertas"."sueldo_min" > 0);--> statement-breakpoint
ALTER TABLE "ofertas" ADD CONSTRAINT "ofertas_sueldo_max_coherente" CHECK ("ofertas"."sueldo_max" >= "ofertas"."sueldo_min");--> statement-breakpoint
ALTER TABLE "ofertas" ADD CONSTRAINT "ofertas_sueldo_moneda_valida" CHECK ("ofertas"."sueldo_moneda" ~ '^[A-Z]{3}$');--> statement-breakpoint
ALTER TABLE "ofertas" ADD CONSTRAINT "ofertas_sueldo_periodo_valido" CHECK ("ofertas"."sueldo_periodo" IN ('ano', 'mes', 'dia', 'hora'));--> statement-breakpoint
ALTER TABLE "ofertas" ADD CONSTRAINT "ofertas_experiencia_min_rango" CHECK ("ofertas"."experiencia_anos_min" BETWEEN 0 AND 30);--> statement-breakpoint
ALTER TABLE "ofertas" ADD CONSTRAINT "ofertas_experiencia_max_coherente" CHECK ("ofertas"."experiencia_anos_max" BETWEEN 0 AND 30 AND "ofertas"."experiencia_anos_max" >= "ofertas"."experiencia_anos_min");--> statement-breakpoint
ALTER TABLE "ofertas" ADD CONSTRAINT "ofertas_contrato_valido" CHECK ("ofertas"."contrato" IN ('indefinido', 'temporal_con_opcion_a_indefinido', 'temporal', 'freelance'));