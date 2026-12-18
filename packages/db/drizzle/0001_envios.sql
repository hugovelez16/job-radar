CREATE TYPE "public"."estado_envio" AS ENUM('pendiente', 'enviado', 'fallido');--> statement-breakpoint
CREATE TYPE "public"."origen_destinatario" AS ENUM('oferta', 'manual');--> statement-breakpoint
CREATE TABLE "envios" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "envios_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"oferta_id" integer,
	"empresa_id" integer,
	"destinatario" text NOT NULL,
	"origen_destinatario" "origen_destinatario" NOT NULL,
	"asunto" text NOT NULL,
	"estado" "estado_envio" DEFAULT 'pendiente' NOT NULL,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	"aprobado_en" timestamp with time zone,
	"reservado_en" timestamp with time zone,
	"enviado_en" timestamp with time zone,
	"error" text,
	CONSTRAINT "envios_destino_exclusivo" CHECK (("envios"."oferta_id" IS NOT NULL AND "envios"."empresa_id" IS NULL) OR ("envios"."oferta_id" IS NULL AND "envios"."empresa_id" IS NOT NULL)),
	CONSTRAINT "envios_destinatario_normalizado" CHECK ("envios"."destinatario" = lower(btrim("envios"."destinatario")) AND length("envios"."destinatario") > 0)
);
--> statement-breakpoint
ALTER TABLE "envios" ADD CONSTRAINT "envios_oferta_id_ofertas_id_fk" FOREIGN KEY ("oferta_id") REFERENCES "public"."ofertas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "envios" ADD CONSTRAINT "envios_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "envios_oferta_destinatario_unico" ON "envios" USING btree ("oferta_id","destinatario") WHERE "envios"."oferta_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "envios_empresa_destinatario_unico" ON "envios" USING btree ("empresa_id","destinatario") WHERE "envios"."empresa_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "envios_estado_enviado_en_idx" ON "envios" USING btree ("estado","enviado_en");--> statement-breakpoint
CREATE INDEX "envios_reservado_en_idx" ON "envios" USING btree ("reservado_en");