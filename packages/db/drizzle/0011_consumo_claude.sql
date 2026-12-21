CREATE TYPE "public"."finalidad_consumo" AS ENUM('extraccion', 'cribado', 'asistente', 'limpieza');--> statement-breakpoint
CREATE TABLE "consumo_claude" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "consumo_claude_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"finalidad" "finalidad_consumo" NOT NULL,
	"tokens_entrada" integer NOT NULL,
	"tokens_salida" integer NOT NULL,
	"coste_usd" numeric(12, 6),
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "consumo_claude_tokens_entrada_no_negativos" CHECK ("consumo_claude"."tokens_entrada" >= 0),
	CONSTRAINT "consumo_claude_tokens_salida_no_negativos" CHECK ("consumo_claude"."tokens_salida" >= 0)
);
--> statement-breakpoint
CREATE INDEX "consumo_claude_creado_en_idx" ON "consumo_claude" USING btree ("creado_en");