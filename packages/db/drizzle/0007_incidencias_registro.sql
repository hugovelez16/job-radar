CREATE TYPE "public"."clasificacion_incidencia" AS ENUM('codigo', 'configuracion', 'datos', 'externo', 'desconocido');--> statement-breakpoint
CREATE TYPE "public"."estado_incidencia" AS ENUM('nuevo', 'diagnosticando', 'explicado', 'issue_creada', 'en_pr', 'observando', 'resuelta', 'escalada', 'ignorada');--> statement-breakpoint
CREATE TYPE "public"."tipo_evento_incidencia" AS ENUM('diagnostico', 'issue', 'arreglo_lanzado', 'merge', 'fallo', 'aviso', 'escalada', 'apagado');--> statement-breakpoint
CREATE TABLE "ajustes" (
	"clave" text PRIMARY KEY NOT NULL,
	"valor" text NOT NULL,
	"actualizado_en" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "incidencias" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "incidencias_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"huella" text NOT NULL,
	"componente" text NOT NULL,
	"tipo" text NOT NULL,
	"codigo" text,
	"clasificacion" "clasificacion_incidencia",
	"causa_probable" text,
	"paquete" jsonb NOT NULL,
	"estado" "estado_incidencia" DEFAULT 'nuevo' NOT NULL,
	"apariciones" integer DEFAULT 1 NOT NULL,
	"primera_vez" timestamp with time zone DEFAULT now() NOT NULL,
	"ultima_vez" timestamp with time zone DEFAULT now() NOT NULL,
	"intentos" integer DEFAULT 0 NOT NULL,
	"issue_numero" integer,
	"pr_numero" integer,
	"sha_arreglo" text,
	"resultado" text,
	"aviso_pendiente" boolean DEFAULT false NOT NULL,
	"creada_en" timestamp with time zone DEFAULT now() NOT NULL,
	"actualizada_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "incidencias_huella_unique" UNIQUE("huella"),
	CONSTRAINT "incidencias_paquete_tamano" CHECK (octet_length("incidencias"."paquete"::text) <= 16384),
	CONSTRAINT "incidencias_apariciones_minimo" CHECK ("incidencias"."apariciones" >= 1),
	CONSTRAINT "incidencias_intentos_minimo" CHECK ("incidencias"."intentos" >= 0)
);
--> statement-breakpoint
CREATE TABLE "incidencias_eventos" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "incidencias_eventos_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"incidencia_id" integer NOT NULL,
	"tipo" "tipo_evento_incidencia" NOT NULL,
	"texto" text NOT NULL,
	"creado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "incidencias_eventos_texto_longitud" CHECK (char_length("incidencias_eventos"."texto") <= 500)
);
--> statement-breakpoint
ALTER TABLE "incidencias_eventos" ADD CONSTRAINT "incidencias_eventos_incidencia_id_incidencias_id_fk" FOREIGN KEY ("incidencia_id") REFERENCES "public"."incidencias"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "incidencias_estado_idx" ON "incidencias" USING btree ("estado");--> statement-breakpoint
CREATE INDEX "incidencias_componente_codigo_idx" ON "incidencias" USING btree ("componente","codigo");--> statement-breakpoint
CREATE INDEX "incidencias_primera_vez_idx" ON "incidencias" USING btree ("primera_vez");--> statement-breakpoint
CREATE INDEX "incidencias_eventos_incidencia_id_creado_en_idx" ON "incidencias_eventos" USING btree ("incidencia_id","creado_en");