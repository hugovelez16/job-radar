import { pathToFileURL } from "node:url";
import type { Db, OfertaLimpieza } from "@job-radar/db";
import type { Ats, OfertaNormalizada } from "./connectors/types.js";
import type {
  Logger,
  PendientePuntuar,
  PuntuacionAGuardar,
  RepositorioPasada,
} from "./run.js";
import type { Perfil } from "./scoring/perfil.js";
import { evaluarOferta, evaluarRechazoExperiencia } from "./scoring/reglas.js";
import { describirError, sanearDetalle } from "./incidencias/paquete.js";
import { secretosDeEntorno } from "./incidencias/sanear.js";

// Limpieza puntual de las ofertas guardadas: aplica las reglas del perfil (descartes, ubicacion,
// sueldo y, con los datos ya extraidos, anos de experiencia y nivel del puesto) a las ofertas en
// estado 'nueva' y, con --claude, valora con claude -p las que siguen pendientes de extraer.
// Uso: npm run limpiar-ofertas -w @job-radar/worker -- [--aplicar] [--claude] [--max <n>]

const PREFIJO_SENAL_DEBIL = "senal_debil:";
const PREFIJO_MOTIVO = "Rechazada por reglas de limpieza:";

export type CategoriaMotivo = "ubicacion" | "sueldo" | "titulo" | "experiencia" | "otro";

export interface ResumenClaudeLimpieza {
  valoradas: number;
  rechazadas: number;
  sinPuntuar: number;
}

export interface InformeLimpieza {
  revisadas: number;
  rechazadas: number;
  porMotivo: Record<CategoriaMotivo, number>;
  aplicado: boolean;
  claude: ResumenClaudeLimpieza | null;
}

export interface RepositorioLimpieza {
  listarNuevas(): Promise<OfertaLimpieza[]>;
  rechazar(ofertaId: number, motivo: string): Promise<{ cambiada: boolean }>;
}

export interface ArgumentosLimpieza {
  aplicar: boolean;
  claude: boolean;
  max: number | null;
}

const logPorDefecto: Logger = {
  info: (mensaje) => console.log(mensaje),
  warn: (mensaje) => console.warn(mensaje),
  error: (mensaje) => console.error(mensaje),
};

// Mensaje seguro de un fallo: solo la clase y el codigo (descripcion comun de incidencias, sin
// el texto del mensaje). El mensaje de drizzle y el de los errores ajenos pueden incluir texto
// de la oferta, asi que nunca se imprime.
function mensajeSeguro(error: unknown): string {
  return describirError(error, secretosDeEntorno(process.env)).split(":")[0] ?? "Error";
}

// Categoria del primer motivo que no es una senal debil.
export function clasificarMotivo(motivos: string[]): CategoriaMotivo {
  const primero = motivos.find((motivo) => !motivo.startsWith(PREFIJO_SENAL_DEBIL));
  if (primero === undefined) {
    return "otro";
  }
  if (primero.startsWith("ubicacion:")) {
    return "ubicacion";
  }
  if (primero.startsWith("sueldo:")) {
    return "sueldo";
  }
  if (primero.startsWith("descarte:")) {
    return "titulo";
  }
  if (primero.startsWith("pide ") || primero.startsWith("nivel ")) {
    return "experiencia";
  }
  return "otro";
}

export function parsearArgumentos(argv: string[]): ArgumentosLimpieza {
  const resultado: ArgumentosLimpieza = { aplicar: false, claude: false, max: null };
  for (let i = 0; i < argv.length; i++) {
    const argumento = argv[i];
    if (argumento === "--aplicar") {
      resultado.aplicar = true;
    } else if (argumento === "--claude") {
      resultado.claude = true;
    } else if (argumento === "--max") {
      const valor = argv[i + 1];
      if (valor === undefined || !/^\d+$/.test(valor) || Number(valor) < 1) {
        throw new Error("[ERROR] --max requiere un entero mayor que 0");
      }
      resultado.max = Number(valor);
      i++;
    } else {
      throw new Error(`[ERROR] Argumento desconocido: ${argumento ?? ""}`);
    }
  }
  return resultado;
}

function aOfertaNormalizada(oferta: OfertaLimpieza): OfertaNormalizada {
  return {
    ats: oferta.ats as Ats,
    slug: oferta.atsSlug,
    idExterno: oferta.idExterno,
    titulo: oferta.titulo,
    texto: oferta.texto,
    ubicacion: oferta.ubicacion ?? "",
    url: oferta.url,
    ...(oferta.sueldo !== null ? { sueldo: oferta.sueldo } : {}),
  };
}

export interface OpcionesLimpiarPorReglas {
  repositorio: RepositorioLimpieza;
  perfil: Perfil;
  aplicar: boolean;
  log?: Logger;
}

// Fase 1: aplica las reglas del perfil a las ofertas nuevas. Sin `aplicar` solo cuenta.
export async function limpiarPorReglas(opciones: OpcionesLimpiarPorReglas): Promise<InformeLimpieza> {
  const { repositorio, perfil, aplicar } = opciones;
  const log = opciones.log ?? logPorDefecto;
  const nuevas = await repositorio.listarNuevas();
  const porMotivo: Record<CategoriaMotivo, number> = {
    ubicacion: 0,
    sueldo: 0,
    titulo: 0,
    experiencia: 0,
    otro: 0,
  };
  let rechazadas = 0;

  for (const oferta of nuevas) {
    const evaluada = evaluarOferta(aOfertaNormalizada(oferta), perfil);
    let motivos = evaluada.motivos;
    if (evaluada.decision !== "descartar") {
      const rechazo = evaluarRechazoExperiencia(
        oferta.experienciaAnosMin,
        oferta.nivelPuesto,
        perfil,
      );
      if (rechazo === null) {
        continue;
      }
      motivos = [rechazo];
    }
    const categoria = clasificarMotivo(motivos);

    if (!aplicar) {
      rechazadas++;
      porMotivo[categoria]++;
      continue;
    }

    const texto = motivos.filter((motivo) => !motivo.startsWith(PREFIJO_SENAL_DEBIL)).join("; ");
    try {
      const { cambiada } = await repositorio.rechazar(oferta.id, `${PREFIJO_MOTIVO} ${texto}`);
      if (cambiada) {
        rechazadas++;
        porMotivo[categoria]++;
      }
    } catch (error) {
      log.warn(`[WARNING] Oferta ${oferta.id} sin rechazar: ${mensajeSeguro(error)}`);
    }
  }

  return { revisadas: nuevas.length, rechazadas, porMotivo, aplicado: aplicar, claude: null };
}

export function formatearInforme(informe: InformeLimpieza): string {
  const lineas = [
    `[INFO] Ofertas nuevas revisadas: ${informe.revisadas}`,
    `[INFO] ${informe.aplicado ? "Rechazadas" : "Se rechazarian"} por reglas: ${informe.rechazadas}`,
    `[INFO] Por motivo: ubicacion ${informe.porMotivo.ubicacion}, sueldo ${informe.porMotivo.sueldo}, titulo ${informe.porMotivo.titulo}, experiencia ${informe.porMotivo.experiencia}, otro ${informe.porMotivo.otro}`,
  ];
  if (informe.claude !== null) {
    lineas.push(
      `[INFO] Valoracion con claude: ${informe.claude.valoradas} valoradas, ${informe.claude.rechazadas} rechazadas, ${informe.claude.sinPuntuar} sin puntuar`,
    );
  }
  if (!informe.aplicado) {
    lineas.push("[INFO] Simulacion: no se ha escrito nada. Usa --aplicar para aplicar los cambios.");
  }
  return lineas.join("\n");
}

export interface OpcionesValorarConClaude {
  db: Db;
  env: NodeJS.ProcessEnv;
  max: number | null;
  aplicar: boolean;
  log?: Logger;
}

// Fase 2: valora con claude -p las ofertas nuevas que siguen pendientes de extraer. Reutiliza
// ejecutarPasada con un repositorio envoltorio: sin empresas, sin conectores y sin crear filas
// en ejecuciones (no gasta el cupo de pasadas). Devuelve null si la fase se omite.
export async function valorarConClaude(
  opciones: OpcionesValorarConClaude,
): Promise<ResumenClaudeLimpieza | null> {
  const { db, env, aplicar } = opciones;
  const log = opciones.log ?? logPorDefecto;

  const {
    contarLlamadasAsistenteDesde,
    contarLlamadasExtraccionDesde,
    crearRepositorioPasada,
    listarOfertasParaValorar,
    rechazarOfertaPorReglas,
  } = await import("@job-radar/db");
  const { prepararPuntuacion } = await import("./preparar-puntuacion.js");
  const { ejecutarPasada } = await import("./run.js");
  const { inicioDiaUtc } = await import("./scoring/tope.js");

  const puntuacion = await prepararPuntuacion(env, db);
  if (puntuacion === null) {
    log.warn("[WARNING] Valoracion con claude omitida: la puntuacion no esta disponible");
    return null;
  }

  let limite = opciones.max;
  if (limite === null) {
    const inicio = inicioDiaUtc(new Date());
    const [extracciones, asistente] = await Promise.all([
      contarLlamadasExtraccionDesde(db, inicio),
      contarLlamadasAsistenteDesde(db, inicio),
    ]);
    limite = Math.max(0, puntuacion.opciones.config.maxLlamadasDia - extracciones - asistente);
  }

  if (limite === 0) {
    log.info("[INFO] Valoracion con claude omitida: tope diario agotado");
    return { valoradas: 0, rechazadas: 0, sinPuntuar: 0 };
  }

  if (!aplicar) {
    const candidatas = await listarOfertasParaValorar(db, limite);
    log.info(
      `[INFO] Simulacion: se valorarian ${candidatas.length} ofertas con claude (maximo ${limite})`,
    );
    return null;
  }

  const base = crearRepositorioPasada(db);
  const repositorio: RepositorioPasada = {
    listarEmpresasAprobadas: async () => [],
    listarPendientesPuntuar: async (): Promise<PendientePuntuar[]> =>
      listarOfertasParaValorar(db, limite),
    guardarOferta: (empresaId, oferta, visto) => base.guardarOferta(empresaId, oferta, visto),
    guardarPuntuacion: async (ofertaId: number, entrada: PuntuacionAGuardar) => {
      const resultado = await base.guardarPuntuacion(ofertaId, entrada);
      // Con una puntuacion previa no se pasa el estado: se hace aqui, solo si estaba 'nueva'.
      if (!resultado.creada && entrada.rechazada === true) {
        await rechazarOfertaPorReglas(db, ofertaId, entrada.motivo);
      }
      return resultado;
    },
    guardarExtraccion: (ofertaId, datos, metadatos) =>
      base.guardarExtraccion(ofertaId, datos, metadatos),
    guardarExtraccionYDescartar: (ofertaId, datos, metadatos, motivo) =>
      base.guardarExtraccionYDescartar(ofertaId, datos, metadatos, motivo),
    guardarExtraccionYPuntuar: async (
      ofertaId: number,
      datos,
      metadatos,
      entrada: PuntuacionAGuardar,
    ) => {
      const resultado = await base.guardarExtraccionYPuntuar(ofertaId, datos, metadatos, entrada);
      if (!resultado.creada && entrada.rechazada === true) {
        await rechazarOfertaPorReglas(db, ofertaId, entrada.motivo);
      }
      return resultado;
    },
    descartarPrevio: (ofertaId, motivo) => base.descartarPrevio(ofertaId, motivo),
    marcarCribadas: (ofertaIds) => base.marcarCribadas(ofertaIds),
    descartarPostExtraccion: (ofertaId, motivo) => base.descartarPostExtraccion(ofertaId, motivo),
    registrarFalloExtraccion: (ofertaId) => base.registrarFalloExtraccion(ofertaId),
    marcarDesaparecidas: async () => 0,
    ultimaVistaOferta: async () => null,
    iniciarEjecucion: async () => 0,
    finalizarEjecucion: async () => undefined,
  };

  const resumen = await ejecutarPasada({
    repositorio,
    conectores: {},
    sleep: async () => undefined,
    ahora: () => new Date(),
    log,
    // El consumo de esta fase se registra como limpieza, no como extraccion.
    puntuacion: { ...puntuacion, opciones: { ...puntuacion.opciones, finalidad: "limpieza" } },
  });

  return {
    valoradas: resumen.ofertasPuntuadas,
    rechazadas: resumen.ofertasRechazadas,
    sinPuntuar: resumen.ofertasSinPuntuar,
  };
}

// Punto de entrada de la linea de comandos.
export async function limpiezaCli(
  env: NodeJS.ProcessEnv = process.env,
  argv: string[] = process.argv.slice(2),
): Promise<void> {
  const url = env.DATABASE_URL;
  if (!url) {
    console.error("[ERROR] DATABASE_URL no definida");
    process.exitCode = 1;
    return;
  }

  const argumentos = parsearArgumentos(argv);

  // Carga dinamica para no cargar @job-radar/db al importar este modulo.
  const { createDb, listarOfertasNuevasParaLimpieza, rechazarOfertaPorReglas } = await import(
    "@job-radar/db"
  );
  const { cargarPerfil } = await import("./scoring/perfil.js");

  const perfil = cargarPerfil(env.JOB_RADAR_PERFIL ?? "config/perfil.yaml");
  const { db, pool } = createDb(url);
  try {
    const repositorio: RepositorioLimpieza = {
      listarNuevas: () => listarOfertasNuevasParaLimpieza(db),
      rechazar: (ofertaId, motivo) => rechazarOfertaPorReglas(db, ofertaId, motivo),
    };
    const informe = await limpiarPorReglas({ repositorio, perfil, aplicar: argumentos.aplicar });
    if (argumentos.claude) {
      informe.claude = await valorarConClaude({
        db,
        env,
        max: argumentos.max,
        aplicar: argumentos.aplicar,
      });
    }
    console.log(formatearInforme(informe));
  } catch (error: unknown) {
    console.error(`[ERROR] Fallo en la limpieza de ofertas: ${mensajeSeguro(error)}`);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    await limpiezaCli();
  } catch (error: unknown) {
    const mensaje = error instanceof Error ? error.message : String(error);
    const secretos = secretosDeEntorno(process.env);
    console.error(
      mensaje.startsWith("[ERROR]")
        ? sanearDetalle(mensaje, secretos)
        : `[ERROR] ${mensajeSeguro(error)}`,
    );
    process.exit(1);
  }
}
