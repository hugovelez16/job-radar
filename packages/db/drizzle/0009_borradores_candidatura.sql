CREATE TYPE "public"."estado_borrador_candidatura" AS ENUM('pendiente', 'enviado', 'descartado');--> statement-breakpoint
CREATE TABLE "borradores_candidatura" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "borradores_candidatura_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"oferta_id" integer NOT NULL,
	"destinatario" text NOT NULL,
	"asunto" text NOT NULL,
	"cuerpo" text NOT NULL,
	"estado" "estado_borrador_candidatura" DEFAULT 'pendiente' NOT NULL,
	"mensaje_id" integer,
	"esperando_edicion" boolean DEFAULT false NOT NULL,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	"actualizado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "borradores_candidatura_oferta_id_unique" UNIQUE("oferta_id"),
	CONSTRAINT "borradores_candidatura_destinatario_normalizado" CHECK ("borradores_candidatura"."destinatario" = lower(btrim("borradores_candidatura"."destinatario")) AND length("borradores_candidatura"."destinatario") > 0)
);
--> statement-breakpoint
ALTER TABLE "borradores_candidatura" ADD CONSTRAINT "borradores_candidatura_oferta_id_ofertas_id_fk" FOREIGN KEY ("oferta_id") REFERENCES "public"."ofertas"("id") ON DELETE cascade ON UPDATE no action;