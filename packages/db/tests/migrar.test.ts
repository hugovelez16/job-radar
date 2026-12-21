import { readdirSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { readMigrationFiles } from "drizzle-orm/migrator";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CARPETA_MIGRACIONES,
  ErrorMigracion,
  aplicarMigraciones,
  ejecutarCli,
  ocultarSecretos,
  registrarComoAplicadas,
} from "../src/migrar";
import { openTestDb, type TestDb } from "./helpers";

const TABLAS_ESPERADAS = [
  "ajustes",
  "asistente_acciones",
  "asistente_mensajes",
  "borradores_candidatura",
  "consumo_claude",
  "ejecuciones",
  "empresas",
  "envios",
  "estados_oferta",
  "incidencias",
  "incidencias_eventos",
  "ofertas",
  "puntuaciones",
];

// Etiquetas de todas las migraciones en orden, leidas de la carpeta para no fijar la lista.
const ETIQUETAS = readdirSync(CARPETA_MIGRACIONES)
  .filter((nombre) => nombre.endsWith(".sql"))
  .map((nombre) => nombre.slice(0, -".sql".length))
  .sort();

interface Salida {
  log: (mensaje: string) => void;
  error: (mensaje: string) => void;
  lineas: string[];
  errores: string[];
}

function crearSalida(): Salida {
  const lineas: string[] = [];
  const errores: string[] = [];
  return {
    lineas,
    errores,
    log: (mensaje) => lineas.push(mensaje),
    error: (mensaje) => errores.push(mensaje),
  };
}

describe("ocultarSecretos", () => {
  it("sustituye la URL completa y la contrasena por ***", () => {
    const clave = `c${Math.random().toString(36).slice(2)}`;
    const url = `postgresql://radar:${clave}@postgres:5432/radar`;
    const texto = `fallo con ${url} y con la clave ${clave} suelta`;

    const resultado = ocultarSecretos(texto, url);

    expect(resultado).not.toContain(url);
    expect(resultado).not.toContain(clave);
    expect(resultado).toContain("***");
  });

  it("no altera el texto si la URL no es valida", () => {
    expect(ocultarSecretos("mensaje", "no-es-una-url")).toBe("mensaje");
  });
});

describe("ejecutarCli sin base de datos", () => {
  it("termina con codigo distinto de cero si falta DATABASE_URL", async () => {
    const salida = crearSalida();

    const codigo = await ejecutarCli([], {}, salida);

    expect(codigo).not.toBe(0);
    expect(salida.errores.join("\n")).toContain("[ERROR] DATABASE_URL no esta definida");
  });

  it("rechaza argumentos desconocidos", async () => {
    const salida = crearSalida();

    const codigo = await ejecutarCli(["--otra-cosa"], { DATABASE_URL: "postgresql://x@y/z" }, salida);

    expect(codigo).not.toBe(0);
    expect(salida.errores.join("\n")).toContain("[ERROR]");
  });

  // Puerto 1 en loopback: la conexion se rechaza al instante, sin tocar ninguna base.
  const URL_INALCANZABLE = "postgresql://usuario:clave@127.0.0.1:1/radar";

  it("invoca avisar una sola vez despues de escribir el [ERROR] cuando la migracion falla", async () => {
    const salida = crearSalida();
    let erroresAlAvisar: string[] = [];
    const avisar = vi.fn(async () => {
      erroresAlAvisar = [...salida.errores];
    });

    const codigo = await ejecutarCli(
      [],
      { DATABASE_URL: URL_INALCANZABLE },
      salida,
      { avisar },
    );

    expect(codigo).toBe(1);
    expect(avisar).toHaveBeenCalledTimes(1);
    expect(erroresAlAvisar.some((linea) => linea.startsWith("[ERROR]"))).toBe(true);
  });

  it("no oculta el codigo de salida 1 ni propaga la excepcion si avisar rechaza", async () => {
    const salida = crearSalida();
    const avisar = vi.fn(async () => {
      throw new Error("telegram no responde");
    });

    await expect(
      ejecutarCli([], { DATABASE_URL: URL_INALCANZABLE }, salida, { avisar }),
    ).resolves.toBe(1);

    expect(avisar).toHaveBeenCalledTimes(1);
    expect(salida.errores.join("\n")).toContain("[ERROR]");
  });

  it("pasa a avisar el error que causo el fallo de la migracion", async () => {
    const salida = crearSalida();
    const avisar = vi.fn<(error: unknown) => Promise<void>>(async () => undefined);

    const codigo = await ejecutarCli([], { DATABASE_URL: URL_INALCANZABLE }, salida, { avisar });

    expect(codigo).toBe(1);
    expect(avisar).toHaveBeenCalledTimes(1);
    expect(avisar.mock.calls[0]).toHaveLength(1);
    expect(avisar.mock.calls[0][0]).toBeInstanceOf(Error);
  });

  it("mantiene el codigo de salida 1 si avisar recibe el error y rechaza", async () => {
    const salida = crearSalida();
    const avisar = vi.fn<(error: unknown) => Promise<void>>(async () => {
      throw new Error("telegram no responde");
    });

    const codigo = await ejecutarCli([], { DATABASE_URL: URL_INALCANZABLE }, salida, { avisar });

    expect(codigo).toBe(1);
    expect(avisar.mock.calls[0][0]).toBeInstanceOf(Error);
  });

  it("no invoca avisar si falta DATABASE_URL", async () => {
    const salida = crearSalida();
    const avisar = vi.fn(async () => undefined);

    const codigo = await ejecutarCli([], {}, salida, { avisar });

    expect(codigo).toBe(1);
    expect(avisar).not.toHaveBeenCalled();
  });

  it("no invoca avisar si los argumentos no son validos", async () => {
    const salida = crearSalida();
    const avisar = vi.fn(async () => undefined);

    const codigo = await ejecutarCli(
      ["--otra-cosa"],
      { DATABASE_URL: URL_INALCANZABLE },
      salida,
      { avisar },
    );

    expect(codigo).toBe(1);
    expect(avisar).not.toHaveBeenCalled();
  });

  it("no invoca avisar en modo --registrar-hasta aunque falle", async () => {
    const salida = crearSalida();
    const avisar = vi.fn(async () => undefined);

    const codigo = await ejecutarCli(
      ["--registrar-hasta", ETIQUETAS[0] ?? "0000"],
      { DATABASE_URL: URL_INALCANZABLE },
      salida,
      { avisar },
    );

    expect(codigo).toBe(1);
    expect(avisar).not.toHaveBeenCalled();
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("migrador de produccion", () => {
  const url = process.env.TEST_DATABASE_URL ?? "";
  let base: TestDb;

  async function vaciarBase(): Promise<void> {
    await base.db.execute(sql`DROP SCHEMA IF EXISTS drizzle CASCADE`);
    await base.db.execute(sql`DROP SCHEMA IF EXISTS public CASCADE`);
    await base.db.execute(sql`CREATE SCHEMA public`);
  }

  async function tablasPublicas(): Promise<string[]> {
    const { rows } = await base.db.execute<{ table_name: string }>(sql`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' ORDER BY table_name
    `);
    return rows.map((fila) => fila.table_name);
  }

  async function registro(): Promise<{ hash: string; created_at: string }[]> {
    const { rows } = await base.db.execute<{ hash: string; created_at: string }>(sql`
      SELECT hash, created_at::text AS created_at
      FROM drizzle.__drizzle_migrations ORDER BY created_at
    `);
    return rows;
  }

  // Simula al propietario aplicando el SQL de una migracion a mano con psql.
  async function aplicarAMano(etiqueta: string): Promise<void> {
    const contenido = await readFile(join(CARPETA_MIGRACIONES, `${etiqueta}.sql`), "utf8");
    for (const sentencia of contenido.split("--> statement-breakpoint")) {
      await base.db.execute(sql.raw(sentencia));
    }
  }

  beforeAll(async () => {
    base = await openTestDb();
  }, 60_000);

  afterAll(async () => {
    await base.close();
  });

  beforeEach(async () => {
    await vaciarBase();
  });

  it("aplica todas las migraciones en orden sobre una base vacia", async () => {
    const resultado = await aplicarMigraciones(url);

    expect(resultado.aplicadas).toEqual(ETIQUETAS);
    expect(await tablasPublicas()).toEqual(TABLAS_ESPERADAS);

    const esperadas = readMigrationFiles({ migrationsFolder: CARPETA_MIGRACIONES });
    const filas = await registro();
    expect(filas.map((fila) => fila.hash)).toEqual(esperadas.map((m) => m.hash));
    expect(filas.map((fila) => Number(fila.created_at))).toEqual(
      esperadas.map((m) => m.folderMillis),
    );
  });

  it("el enum estado_oferta de la base migrada termina en rechazada_por_agente", async () => {
    await aplicarMigraciones(url);

    const { rows } = await base.db.execute<{ valor: string }>(sql`
      SELECT unnest(enum_range(NULL::estado_oferta))::text AS valor
    `);

    expect(rows.map((fila) => fila.valor)).toEqual([
      "nueva",
      "interesa",
      "aplicada",
      "entrevista",
      "descartada",
      "rechazada_por_agente",
    ]);
  });

  it("es idempotente: la segunda ejecucion no aplica nada ni cambia el registro", async () => {
    await aplicarMigraciones(url);
    const registroAntes = await registro();

    const segunda = await aplicarMigraciones(url);

    expect(segunda.aplicadas).toEqual([]);
    expect(await registro()).toEqual(registroAntes);
    expect(await tablasPublicas()).toEqual(TABLAS_ESPERADAS);
  });

  it("dos ejecuciones simultaneas no repiten migraciones", async () => {
    const [a, b] = await Promise.all([aplicarMigraciones(url), aplicarMigraciones(url)]);

    expect([...a.aplicadas, ...b.aplicadas]).toEqual(ETIQUETAS);
    expect(await registro()).toHaveLength(ETIQUETAS.length);
  });

  it("la CLI informa y termina con 0 en ambas ejecuciones", async () => {
    const primera = crearSalida();
    expect(await ejecutarCli([], { DATABASE_URL: url }, primera)).toBe(0);
    expect(primera.lineas.join("\n")).toContain("0001_envios");

    const segunda = crearSalida();
    expect(await ejecutarCli([], { DATABASE_URL: url }, segunda)).toBe(0);
    expect(segunda.lineas.join("\n")).toContain("[INFO] no hay migraciones pendientes");
    expect(segunda.errores).toEqual([]);
  });

  it("detecta un esquema aplicado a mano sin registro de Drizzle y no lo toca", async () => {
    await aplicarAMano("0000_esquema_inicial");

    const error = await aplicarMigraciones(url).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ErrorMigracion);
    const mensaje = (error as Error).message;
    expect(mensaje).toContain("__drizzle_migrations");
    expect(mensaje).toContain("--registrar-hasta");
    expect(mensaje).not.toContain(url);
    expect(await tablasPublicas()).not.toContain("envios");

    const salida = crearSalida();
    expect(await ejecutarCli([], { DATABASE_URL: url }, salida)).not.toBe(0);
    expect(salida.errores.join("\n")).toContain("[ERROR]");
  });

  it("registrarComoAplicadas alinea la base hecha a mano y despues solo se aplican las siguientes", async () => {
    await aplicarAMano("0000_esquema_inicial");

    const registradas = await registrarComoAplicadas(url, "0000_esquema_inicial");
    expect(registradas).toEqual(["0000_esquema_inicial"]);

    // Idempotente: repetirlo no duplica la fila.
    expect(await registrarComoAplicadas(url, "0000_esquema_inicial")).toEqual([]);
    expect(await registro()).toHaveLength(1);

    const resultado = await aplicarMigraciones(url);
    expect(resultado.aplicadas).toEqual(ETIQUETAS.slice(1));
    expect(await tablasPublicas()).toEqual(TABLAS_ESPERADAS);

    const esperadas = readMigrationFiles({ migrationsFolder: CARPETA_MIGRACIONES });
    expect((await registro()).map((fila) => fila.hash)).toEqual(esperadas.map((m) => m.hash));
  });

  it("la CLI acepta --registrar-hasta", async () => {
    await aplicarAMano("0000_esquema_inicial");
    const salida = crearSalida();

    const codigo = await ejecutarCli(
      ["--registrar-hasta", "0000_esquema_inicial"],
      { DATABASE_URL: url },
      salida,
    );

    expect(codigo).toBe(0);
    expect(salida.lineas.join("\n")).toContain("0000_esquema_inicial");
    expect(await registro()).toHaveLength(1);
  });

  it("registrarComoAplicadas rechaza una etiqueta que no existe", async () => {
    await expect(registrarComoAplicadas(url, "9999_no_existe")).rejects.toBeInstanceOf(
      ErrorMigracion,
    );
  });

  describe("con una migracion que falla", () => {
    let carpeta: string;

    beforeAll(async () => {
      carpeta = await mkdtemp(join(tmpdir(), "job-radar-migrar-"));
      await mkdir(join(carpeta, "meta"));
      await writeFile(
        join(carpeta, "meta", "_journal.json"),
        JSON.stringify({
          version: "7",
          dialect: "postgresql",
          entries: [
            { idx: 0, version: "7", when: 1, tag: "0000_rota", breakpoints: true },
          ],
        }),
      );
      await writeFile(
        join(carpeta, "0000_rota.sql"),
        'CREATE TABLE "tabla_parcial" ("id" integer);\n--> statement-breakpoint\nSELECT * FROM "tabla_inexistente";\n',
      );
    });

    afterAll(async () => {
      await rm(carpeta, { recursive: true, force: true });
    });

    it("termina con codigo distinto de cero, [ERROR] sin la URL y sin cambios a medias", async () => {
      const salida = crearSalida();

      const codigo = await ejecutarCli([], { DATABASE_URL: url }, salida, { carpeta });

      expect(codigo).not.toBe(0);
      const errores = salida.errores.join("\n");
      expect(errores).toContain("[ERROR]");
      expect(errores).toContain("tabla_inexistente");
      expect(errores).not.toContain(url);
      const clave = new URL(url).password;
      if (clave) {
        expect(errores).not.toContain(clave);
      }
      expect(await tablasPublicas()).not.toContain("tabla_parcial");
      expect(await registro()).toEqual([]);
    });
  });

  describe("bloqueo consultivo del migrador", () => {
    // Clave del bloqueo de migrar.ts (CLAVE_BLOQUEO). Otra sesion la retiene
    // para simular un segundo despliegue que migra a la vez.
    const CLAVE_BLOQUEO_MIGRADOR = 42_423_093;
    const LIMITE_ESPERA_TEST_MS = 6_000;
    const OPCIONES_RAPIDAS: { esperaBloqueoMs?: number; intervaloBloqueoMs?: number } = {
      esperaBloqueoMs: 300,
      intervaloBloqueoMs: 50,
    };

    const COLGADA = Symbol("colgada");

    type Desenlace =
      | { estado: "ok"; aplicadas: string[] }
      | { estado: "error"; error: unknown };

    async function retenerBloqueo(): Promise<pg.Client> {
      const retenedora = new pg.Client({ connectionString: url });
      await retenedora.connect();
      await retenedora.query("SELECT pg_advisory_lock($1)", [CLAVE_BLOQUEO_MIGRADOR]);
      return retenedora;
    }

    async function liberarBloqueo(retenedora: pg.Client): Promise<void> {
      await retenedora.query("SELECT pg_advisory_unlock($1)", [CLAVE_BLOQUEO_MIGRADOR]);
      await retenedora.end();
    }

    // Lanza la migracion y resuelve con su desenlace, sin lanzar.
    function lanzarMigracion(opciones: typeof OPCIONES_RAPIDAS): Promise<Desenlace> {
      return aplicarMigraciones(url, opciones).then(
        (resultado): Desenlace => ({ estado: "ok", aplicadas: resultado.aplicadas }),
        (error: unknown): Desenlace => ({ estado: "error", error }),
      );
    }

    // Evita que un migrador sin limite de espera deje colgado el test.
    function esperarHasta<T>(promesa: Promise<T>, ms: number): Promise<T | typeof COLGADA> {
      let temporizador: NodeJS.Timeout | undefined;
      const limite = new Promise<typeof COLGADA>((resolver) => {
        temporizador = setTimeout(() => resolver(COLGADA), ms);
      });
      return Promise.race([promesa, limite]).finally(() => clearTimeout(temporizador));
    }

    it("rechaza con ErrorMigracion de bloqueo si otra sesion lo retiene, en pocos segundos y sin aplicar nada", async () => {
      const retenedora = await retenerBloqueo();
      const inicio = Date.now();
      const intento = lanzarMigracion(OPCIONES_RAPIDAS);
      let desenlace: Desenlace | typeof COLGADA;
      try {
        desenlace = await esperarHasta(intento, LIMITE_ESPERA_TEST_MS);
      } finally {
        await liberarBloqueo(retenedora);
        await intento;
      }
      const duracion = Date.now() - inicio;

      if (desenlace === COLGADA) {
        throw new Error(
          "[ERROR] aplicarMigraciones no termino en 6 s con el bloqueo retenido: no hay limite de espera",
        );
      }
      expect(desenlace.estado).toBe("error");
      const error = desenlace.estado === "error" ? desenlace.error : undefined;
      expect(error).toBeInstanceOf(ErrorMigracion);
      expect((error as Error).message).toMatch(/bloqueo/);
      expect(duracion).toBeLessThan(5_000);
      expect(await tablasPublicas()).toEqual([]);
    });

    it("tras liberar el bloqueo, la misma llamada termina bien y aplica todas las migraciones", async () => {
      const retenedora = await retenerBloqueo();
      const primera = lanzarMigracion(OPCIONES_RAPIDAS);
      let desenlace: Desenlace | typeof COLGADA;
      try {
        desenlace = await esperarHasta(primera, LIMITE_ESPERA_TEST_MS);
      } finally {
        await liberarBloqueo(retenedora);
        await primera;
      }
      if (desenlace === COLGADA) {
        throw new Error(
          "[ERROR] aplicarMigraciones no termino en 6 s con el bloqueo retenido: no hay limite de espera",
        );
      }
      expect(desenlace.estado).toBe("error");

      const resultado = await aplicarMigraciones(url, OPCIONES_RAPIDAS);

      expect(resultado.aplicadas).toEqual(ETIQUETAS);
      expect(await tablasPublicas()).toEqual(TABLAS_ESPERADAS);
    });
  });
});
