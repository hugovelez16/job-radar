// Migrador de produccion. Aplica las migraciones de packages/db/drizzle con
// migrate() de drizzle-orm (drizzle-kit no esta en las imagenes). Lo ejecuta el
// servicio de un solo uso `migrate` de deploy/docker-compose.prod.yml antes de
// arrancar web y worker. Procedimiento en docs/operaciones/migraciones.md.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

// Desde src/ y desde dist/ la carpeta queda en packages/db/drizzle.
export const CARPETA_MIGRACIONES = fileURLToPath(new URL("../drizzle", import.meta.url));

// Clave del bloqueo consultivo que serializa ejecuciones simultaneas del
// migrador sobre la misma base.
const CLAVE_BLOQUEO = 42_423_093;

const ESQUEMA_REGISTRO = "drizzle";
const TABLA_REGISTRO = "__drizzle_migrations";

export class ErrorMigracion extends Error {
  constructor(mensaje: string) {
    super(mensaje);
    this.name = "ErrorMigracion";
  }
}

export interface OpcionesMigracion {
  carpeta?: string;
  // Tiempo maximo de espera por el bloqueo consultivo. Defecto 60 s.
  esperaBloqueoMs?: number;
  // Pausa entre intentos de obtener el bloqueo. Defecto 1 s.
  intervaloBloqueoMs?: number;
  // Aviso que se envia si la migracion falla, con el error original (no se usa con --registrar-hasta).
  avisar?: (error: unknown) => Promise<void>;
}

const ESPERA_BLOQUEO_MS = 60_000;
const INTERVALO_BLOQUEO_MS = 1_000;

export interface ResultadoMigracion {
  aplicadas: string[];
}

export interface SalidaCli {
  log: (mensaje: string) => void;
  error: (mensaje: string) => void;
}

interface EntradaJournal {
  tag: string;
  when: number;
}

function leerJournal(carpeta: string): EntradaJournal[] {
  const ruta = join(carpeta, "meta", "_journal.json");
  let contenido: unknown;
  try {
    contenido = JSON.parse(readFileSync(ruta, "utf8"));
  } catch {
    throw new ErrorMigracion(`no se puede leer el journal de migraciones en ${ruta}`);
  }
  const entradas = (contenido as { entries?: unknown }).entries;
  if (!Array.isArray(entradas)) {
    throw new ErrorMigracion(`el journal ${ruta} no tiene la lista entries`);
  }
  return entradas.map((entrada: { tag?: unknown; when?: unknown }) => ({
    tag: String(entrada.tag),
    when: Number(entrada.when),
  }));
}

function esperar(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Abre una conexion dedicada, toma el bloqueo consultivo (reintentando hasta
// agotar la espera) y lo libera al cerrar la sesion.
async function conBloqueo<T>(
  url: string,
  opciones: OpcionesMigracion,
  accion: (cliente: pg.Client) => Promise<T>,
): Promise<T> {
  const esperaMs = opciones.esperaBloqueoMs ?? ESPERA_BLOQUEO_MS;
  const intervaloMs = opciones.intervaloBloqueoMs ?? INTERVALO_BLOQUEO_MS;
  const cliente = new pg.Client({ connectionString: url, connectionTimeoutMillis: 10_000 });
  await cliente.connect();
  try {
    const limite = Date.now() + esperaMs;
    for (;;) {
      const { rows } = await cliente.query<{ ok: boolean }>(
        "SELECT pg_try_advisory_lock($1) AS ok",
        [CLAVE_BLOQUEO],
      );
      if (rows[0]?.ok) {
        break;
      }
      const restante = limite - Date.now();
      if (restante <= 0) {
        throw new ErrorMigracion(
          `no se pudo obtener el bloqueo de migraciones tras ${Math.round(esperaMs / 1000)} s: ` +
            "otra ejecucion del migrador o una sesion de PostgreSQL lo retiene",
        );
      }
      await esperar(Math.min(intervaloMs, restante));
    }
    return await accion(cliente);
  } finally {
    await cliente.end();
  }
}

// Devuelve los created_at registrados, o null si la tabla de registro no existe.
async function leerRegistro(cliente: pg.Client): Promise<number[] | null> {
  const { rows } = await cliente.query<{ existe: boolean }>(
    `SELECT to_regclass('"${ESQUEMA_REGISTRO}"."${TABLA_REGISTRO}"') IS NOT NULL AS existe`,
  );
  if (!rows[0]?.existe) {
    return null;
  }
  const registro = await cliente.query<{ created_at: string | null }>(
    `SELECT created_at::text AS created_at FROM "${ESQUEMA_REGISTRO}"."${TABLA_REGISTRO}"`,
  );
  return registro.rows
    .filter((fila) => fila.created_at !== null)
    .map((fila) => Number(fila.created_at));
}

async function tablasPublicas(cliente: pg.Client): Promise<string[]> {
  const { rows } = await cliente.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public' ORDER BY table_name`,
  );
  return rows.map((fila) => fila.table_name);
}

// Aplica en orden las migraciones pendientes. Idempotente: sin pendientes no
// hace nada. Si falla una sentencia, drizzle deshace toda la transaccion.
export async function aplicarMigraciones(
  url: string,
  opciones: OpcionesMigracion = {},
): Promise<ResultadoMigracion> {
  const carpeta = opciones.carpeta ?? CARPETA_MIGRACIONES;
  const journal = leerJournal(carpeta);

  return conBloqueo(url, opciones, async (cliente) => {
    const registro = await leerRegistro(cliente);

    if (!registro || registro.length === 0) {
      const tablas = await tablasPublicas(cliente);
      if (tablas.length > 0) {
        throw new ErrorMigracion(
          `la base ya tiene tablas en el esquema public (${tablas.join(", ")}) pero ` +
            `${ESQUEMA_REGISTRO}.${TABLA_REGISTRO} no tiene ninguna migracion registrada; ` +
            "probablemente el esquema se aplico a mano con psql. No se aplica nada para no duplicarlo. " +
            "Comprueba que migraciones estan aplicadas, registralas con --registrar-hasta <etiqueta> " +
            "y vuelve a desplegar (docs/operaciones/migraciones.md)",
        );
      }
    }

    const ultima = registro && registro.length > 0 ? Math.max(...registro) : null;
    const pendientes = journal
      .filter((entrada) => ultima === null || ultima < entrada.when)
      .map((entrada) => entrada.tag);

    if (pendientes.length === 0) {
      return { aplicadas: [] };
    }

    await migrate(drizzle(cliente), { migrationsFolder: carpeta });
    return { aplicadas: pendientes };
  });
}

// Registra como aplicadas, sin ejecutarlas, las migraciones del journal hasta
// `hasta` incluida. Sirve para alinear una base cuyo esquema se aplico a mano.
// Idempotente: no duplica filas ya registradas. Devuelve las etiquetas nuevas.
export async function registrarComoAplicadas(
  url: string,
  hasta: string,
  opciones: OpcionesMigracion = {},
): Promise<string[]> {
  const carpeta = opciones.carpeta ?? CARPETA_MIGRACIONES;
  const journal = leerJournal(carpeta);
  const indice = journal.findIndex((entrada) => entrada.tag === hasta);
  if (indice < 0) {
    throw new ErrorMigracion(
      `la migracion ${hasta} no existe; etiquetas validas: ${journal.map((e) => e.tag).join(", ")}`,
    );
  }
  const migraciones = readMigrationFiles({ migrationsFolder: carpeta });

  return conBloqueo(url, opciones, async (cliente) => {
    if ((await tablasPublicas(cliente)).length === 0) {
      throw new ErrorMigracion(
        "la base no tiene tablas en el esquema public: no hay nada aplicado a mano que registrar; " +
          "despliega sin --registrar-hasta",
      );
    }

    await cliente.query(`CREATE SCHEMA IF NOT EXISTS "${ESQUEMA_REGISTRO}"`);
    await cliente.query(
      `CREATE TABLE IF NOT EXISTS "${ESQUEMA_REGISTRO}"."${TABLA_REGISTRO}" (
         id SERIAL PRIMARY KEY,
         hash text NOT NULL,
         created_at bigint
       )`,
    );
    const registradas = new Set((await leerRegistro(cliente)) ?? []);

    const nuevas: string[] = [];
    await cliente.query("BEGIN");
    try {
      for (let i = 0; i <= indice; i++) {
        const migracion = migraciones[i];
        const entrada = journal[i];
        if (!migracion || !entrada || registradas.has(migracion.folderMillis)) {
          continue;
        }
        await cliente.query(
          `INSERT INTO "${ESQUEMA_REGISTRO}"."${TABLA_REGISTRO}" ("hash", "created_at") VALUES ($1, $2)`,
          [migracion.hash, migracion.folderMillis],
        );
        nuevas.push(entrada.tag);
      }
      await cliente.query("COMMIT");
    } catch (error) {
      await cliente.query("ROLLBACK");
      throw error;
    }
    return nuevas;
  });
}

// Sustituye por *** la URL de conexion y su contrasena dentro de un texto.
export function ocultarSecretos(texto: string, url: string): string {
  let partes: URL;
  try {
    partes = new URL(url);
  } catch {
    return texto;
  }
  let resultado = texto.split(url).join("***");
  const claves = new Set<string>();
  if (partes.password) {
    claves.add(partes.password);
    try {
      claves.add(decodeURIComponent(partes.password));
    } catch {
      // Contrasena con escapes invalidos: basta con la forma literal.
    }
  }
  for (const clave of claves) {
    resultado = resultado.split(clave).join("***");
  }
  return resultado;
}

function describirError(error: unknown): string {
  if (error instanceof ErrorMigracion) {
    return error.message;
  }
  // Drizzle envuelve el error de pg en `cause`: se usa el mas interno.
  let actual: unknown = error;
  let interno: Error | undefined;
  let codigo: string | undefined;
  for (let nivel = 0; nivel < 6 && actual instanceof Error; nivel++) {
    interno = actual;
    const posible = (actual as { code?: unknown }).code;
    if (typeof posible === "string") {
      codigo = posible;
    }
    actual = actual.cause;
  }
  let mensaje = interno?.message ?? String(error);
  if (!mensaje && interno instanceof AggregateError && interno.errors[0] instanceof Error) {
    mensaje = interno.errors[0].message;
  }
  return `fallo al aplicar las migraciones: ${mensaje || "error sin mensaje"}${
    codigo ? ` (codigo ${codigo})` : ""
  }`;
}

const USO = "uso: migrar [--registrar-hasta <etiqueta>]";

// Punto de entrada de la CLI. Devuelve el codigo de salida del proceso.
export async function ejecutarCli(
  argv: string[],
  env: NodeJS.ProcessEnv,
  salida: SalidaCli,
  opciones: OpcionesMigracion = {},
): Promise<number> {
  const url = env.DATABASE_URL;
  if (!url) {
    salida.error("[ERROR] DATABASE_URL no esta definida");
    return 1;
  }

  const registrar = argv.length === 2 && argv[0] === "--registrar-hasta" && Boolean(argv[1]);
  if (argv.length > 0 && !registrar) {
    salida.error(`[ERROR] argumentos no validos; ${USO}`);
    return 1;
  }

  try {
    if (registrar) {
      const nuevas = await registrarComoAplicadas(url, argv[1] ?? "", opciones);
      salida.log(
        nuevas.length > 0
          ? `[INFO] migraciones registradas como aplicadas sin ejecutarlas: ${nuevas.join(", ")}`
          : `[INFO] el registro ya incluia las migraciones hasta ${argv[1]}`,
      );
      return 0;
    }

    const { aplicadas } = await aplicarMigraciones(url, opciones);
    salida.log(
      aplicadas.length > 0
        ? `[INFO] migraciones aplicadas: ${aplicadas.join(", ")}`
        : "[INFO] no hay migraciones pendientes",
    );
    return 0;
  } catch (error) {
    salida.error(`[ERROR] ${ocultarSecretos(describirError(error), url)}`);
    if (!registrar) {
      // El aviso no debe cambiar el codigo de salida ni propagar errores.
      try {
        await opciones.avisar?.(error);
      } catch {
        // Ignorado a proposito: el fallo de la migracion ya esta registrado.
      }
    }
    return 1;
  }
}
