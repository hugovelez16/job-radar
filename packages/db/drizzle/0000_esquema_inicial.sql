CREATE TYPE "public"."estado_empresa" AS ENUM('candidata', 'aprobada', 'descartada');--> statement-breakpoint
CREATE TYPE "public"."estado_oferta" AS ENUM('nueva', 'interesa', 'aplicada', 'entrevista', 'descartada');--> statement-breakpoint
CREATE TYPE "public"."resultado_ejecucion" AS ENUM('ok', 'parcial', 'error');--> statement-breakpoint
CREATE TABLE "ejecuciones" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "ejecuciones_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"inicio" timestamp with time zone DEFAULT now() NOT NULL,
	"fin" timestamp with time zone,
	"resultado" "resultado_ejecucion",
	"errores" jsonb DEFAULT '[]'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "empresas" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "empresas_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"nombre" text NOT NULL,
	"estado" "estado_empresa" DEFAULT 'candidata' NOT NULL,
	"ats" text,
	"ats_slug" text,
	"url_empleo" text,
	"creada_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "empresas_ats_ats_slug_unico" UNIQUE("ats","ats_slug")
);
--> statement-breakpoint
CREATE TABLE "estados_oferta" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "estados_oferta_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"oferta_id" integer NOT NULL,
	"estado" "estado_oferta" DEFAULT 'nueva' NOT NULL,
	"notas" text,
	"actualizado_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "estados_oferta_oferta_id_unico" UNIQUE("oferta_id")
);
--> statement-breakpoint
CREATE TABLE "ofertas" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "ofertas_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"empresa_id" integer NOT NULL,
	"ats" text NOT NULL,
	"ats_slug" text NOT NULL,
	"id_externo" text NOT NULL,
	"titulo" text NOT NULL,
	"texto" text NOT NULL,
	"ubicacion" text,
	"sueldo" text,
	"url" text NOT NULL,
	"primera_vez" timestamp with time zone DEFAULT now() NOT NULL,
	"ultima_vez" timestamp with time zone DEFAULT now() NOT NULL,
	"desaparecida" boolean DEFAULT false NOT NULL,
	CONSTRAINT "ofertas_ats_ats_slug_id_externo_unico" UNIQUE("ats","ats_slug","id_externo")
);
--> statement-breakpoint
CREATE TABLE "puntuaciones" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "puntuaciones_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"oferta_id" integer NOT NULL,
	"puntuacion" integer NOT NULL,
	"motivo" text NOT NULL,
	"modelo" text,
	"creada_en" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "puntuaciones_puntuacion_rango" CHECK ("puntuaciones"."puntuacion" BETWEEN 0 AND 100)
);
--> statement-breakpoint
ALTER TABLE "estados_oferta" ADD CONSTRAINT "estados_oferta_oferta_id_ofertas_id_fk" FOREIGN KEY ("oferta_id") REFERENCES "public"."ofertas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ofertas" ADD CONSTRAINT "ofertas_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "puntuaciones" ADD CONSTRAINT "puntuaciones_oferta_id_ofertas_id_fk" FOREIGN KEY ("oferta_id") REFERENCES "public"."ofertas"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ofertas_empresa_id_idx" ON "ofertas" USING btree ("empresa_id");--> statement-breakpoint
CREATE INDEX "puntuaciones_oferta_id_idx" ON "puntuaciones" USING btree ("oferta_id");