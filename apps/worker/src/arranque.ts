import { readFileSync } from "node:fs";
import {
  actualizarEstadoEmpresa,
  actualizarEstadoOferta,
  createDb,
  crearRepositorioPasada,
  insertarEmpresaCandidata,
  listarCandidatasDesde,
  listarNombresEmpresas,
  listarOfertasNuevasDesde,
} from "@job-radar/db";
import { parse } from "yaml";
import { descubrirEmpresas } from "./discovery/descubrir.js";
import { buscarEmpresasHimalayas } from "./discovery/himalayas.js";
import { terminosDeBusqueda } from "./discovery/perfil-busqueda.js";
import { esPasadaDeDescubrimiento } from "./discovery/semanal.js";
import { sondearAts } from "./discovery/sondear-ats.js";
import { leerConfigBot, type ConfigBot } from "./bot/config.js";
import { enviarCandidatas } from "./bot/enviar-candidatas.js";
import { enviarResumen } from "./bot/enviar-resumen.js";
import { iniciarEscucha } from "./bot/escuchar.js";
import { crearClienteTelegram } from "./bot/telegram.js";
import { esPasadaDeManana } from "./bot/manana.js";
import { conectores } from "./conectores.js";
import { ejecutarPasada, type DependenciasPuntuacion } from "./run.js";
import { iniciarPlanificador, parsearHoras, ZONA_POR_DEFECTO } from "./scheduler.js";
import { entornoMinimo, leerConfigClaude, TopeDiario } from "./scoring/claude.js";
import { cargarPerfil } from "./scoring/perfil.js";

function esperar(ms: number): Promise<void> {
  return new Promise((resolver) => setTimeout(resolver, ms));
}

function mensajeDe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// Dependencias de la puntuacion con claude -p. Null si no hay token o la configuracion no es valida.
function prepararPuntuacion(env: NodeJS.ProcessEnv): DependenciasPuntuacion | null {
  if (!env.CLAUDE_CODE_OAUTH_TOKEN) {
    console.warn("[WARNING] Puntuacion desactivada (sin CLAUDE_CODE_OAUTH_TOKEN)");
    return null;
  }

  try {
    const perfil = cargarPerfil(env.JOB_RADAR_PERFIL ?? "config/perfil.yaml");
    const config = leerConfigClaude(env);
    // Tope en memoria; el tope persistido (crearTopeDiario) se cablea en la issue #73.
    const tope = new TopeDiario(config.maxLlamadasDia);
    return { perfil, opciones: { config, tope, entorno: entornoMinimo(env) } };
  } catch (error) {
    console.warn(`[WARNING] Puntuacion desactivada: ${mensajeDe(error)}`);
    return null;
  }
}

// Oculta el token del bot si aparece en un mensaje de error.
function sanearToken(mensaje: string, token: string): string {
  return token === "" ? mensaje : mensaje.split(token).join("***");
}

// Envia el resumen de la pasada de la manana. Un fallo se registra y no interrumpe el worker.
async function enviarResumenDiario(
  configBot: ConfigBot,
  db: ReturnType<typeof createDb>["db"],
  inicio: Date,
): Promise<void> {
  try {
    const cliente = crearClienteTelegram({ token: configBot.token });
    const ofertas = await listarOfertasNuevasDesde(db, inicio);
    await enviarResumen({
      cliente,
      chatId: configBot.chatId,
      webBaseUrl: configBot.webBaseUrl,
      ofertas,
      sinOfertas: configBot.sinOfertas,
      umbral: configBot.umbralDestacada,
    });
  } catch (error) {
    const mensaje = sanearToken(mensajeDe(error), configBot.token);
    console.error(`[ERROR] No se pudo enviar el resumen de Telegram: ${mensaje}`);
  }
}

// Envia a Telegram las candidatas creadas desde `inicio`, con botones para decidir.
// Un fallo se registra y no interrumpe el worker.
async function enviarCandidatasDescubiertas(
  db: ReturnType<typeof createDb>["db"],
  configBot: ConfigBot,
  inicio: Date,
): Promise<void> {
  try {
    const cliente = crearClienteTelegram({ token: configBot.token });
    const candidatas = await listarCandidatasDesde(db, inicio);
    await enviarCandidatas({ cliente, chatId: configBot.chatId, candidatas });
  } catch (error) {
    const mensaje = sanearToken(mensajeDe(error), configBot.token);
    console.error(`[ERROR] No se pudo enviar las empresas candidatas de Telegram: ${mensaje}`);
  }
}

// Descubrimiento semanal de empresas. Un fallo se registra y no interrumpe el worker.
async function ejecutarDescubrimiento(
  db: ReturnType<typeof createDb>["db"],
  env: NodeJS.ProcessEnv,
  configBot: ConfigBot | null,
): Promise<void> {
  try {
    const ruta = env.JOB_RADAR_PERFIL ?? "config/perfil.yaml";
    const perfil: unknown = parse(readFileSync(ruta, "utf8"));
    // Margen de un minuto: creada_en la fija PostgreSQL y su reloj puede ir adelantado.
    const inicio = new Date(Date.now() - 60_000);
    await descubrirEmpresas({
      terminos: terminosDeBusqueda(perfil),
      buscar: (terminos) => buscarEmpresasHimalayas(terminos),
      sondear: (slugs) => sondearAts(slugs),
      repositorio: {
        listarNombresEmpresas: () => listarNombresEmpresas(db),
        insertarCandidata: (empresa) => insertarEmpresaCandidata(db, empresa),
      },
    });
    if (configBot !== null) {
      await enviarCandidatasDescubiertas(db, configBot, inicio);
    }
  } catch (error) {
    console.error(`[ERROR] Fallo en el descubrimiento de empresas: ${mensajeDe(error)}`);
  }
}

/**
 * Arranca el worker: planifica las pasadas segun JOB_RADAR_HORAS y se detiene
 * limpiamente con SIGTERM o SIGINT. No ejecuta ninguna pasada al arrancar.
 */
export async function arrancar(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  const url = env.DATABASE_URL;
  if (!url) {
    throw new Error("[ERROR] DATABASE_URL no definida");
  }

  const horas = parsearHoras(env.JOB_RADAR_HORAS);
  const configBot = leerConfigBot(env);
  if (configBot === null) {
    console.warn(
      "[WARNING] Bot de Telegram desactivado (sin TELEGRAM_BOT_TOKEN ni TELEGRAM_CHAT_ID)",
    );
  }
  const puntuacion = prepararPuntuacion(env);

  const { db, pool } = createDb(url);
  // Un error en un cliente inactivo del pool no debe tumbar el proceso.
  pool.on("error", (error: Error) => {
    console.error(`[ERROR] Error en el pool de base de datos: ${error.message}`);
  });
  const repositorio = crearRepositorioPasada(db);

  // Recepcion de los botones de estado. Solo con el bot activo.
  const escucha =
    configBot === null
      ? null
      : iniciarEscucha({
          cliente: crearClienteTelegram({ token: configBot.token }),
          chatId: configBot.chatId,
          actualizarEstado: (ofertaId, estado) => actualizarEstadoOferta(db, ofertaId, estado),
          actualizarEmpresa: (empresaId, estado) => actualizarEstadoEmpresa(db, empresaId, estado),
          onError: (error) => {
            const mensaje = sanearToken(mensajeDe(error), configBot.token);
            console.error(`[ERROR] Escucha de botones de Telegram: ${mensaje}`);
          },
        });

  const planificador = iniciarPlanificador({
    horas,
    zona: ZONA_POR_DEFECTO,
    ejecutar: async () => {
      const inicio = new Date();
      await ejecutarPasada({
        repositorio,
        conectores,
        sleep: esperar,
        ahora: () => new Date(),
        ...(puntuacion ? { puntuacion } : {}),
      });
      if (configBot && esPasadaDeManana(inicio, horas, ZONA_POR_DEFECTO)) {
        await enviarResumenDiario(configBot, db, inicio);
      }
      if (esPasadaDeDescubrimiento(inicio, horas, ZONA_POR_DEFECTO)) {
        await ejecutarDescubrimiento(db, env, configBot);
      }
    },
    onError: (error) => {
      console.error(`[ERROR] Fallo en la pasada programada: ${mensajeDe(error)}`);
    },
  });

  console.log(
    `[INFO] Worker arrancado. Horas: ${horas.join(", ")} (${ZONA_POR_DEFECTO}). Proxima pasada: ${planificador.proximaEjecucion().toISOString()}`,
  );

  let cerrando = false;
  const apagar = (senal: NodeJS.Signals): void => {
    if (cerrando) {
      return;
    }
    cerrando = true;
    console.log(`[INFO] Senal ${senal} recibida: deteniendo el worker`);
    planificador.detener();
    // La escucha se detiene antes de cerrar el pool: sus actualizaciones usan la BD.
    const parada = escucha === null ? Promise.resolve() : escucha.detener();
    parada
      .then(() => pool.end())
      .catch((error: unknown) => {
        console.error(`[ERROR] No se pudo cerrar el pool de base de datos: ${mensajeDe(error)}`);
        process.exitCode = 1;
      })
      .finally(() => {
        process.exit();
      });
  };

  process.once("SIGTERM", apagar);
  process.once("SIGINT", apagar);
}
