import { readFileSync } from "node:fs";
import {
  actualizarEstadoEmpresa,
  actualizarEstadoOferta,
  contarEjecucionesDesde,
  createDb,
  crearRepositorioPasada,
  insertarEmpresaCandidata,
  insertarEmpresaSemilla,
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
import { iniciarEscucha } from "./bot/escuchar.js";
import { crearClienteTelegram } from "./bot/telegram.js";
import { esPasadaDeManana } from "./bot/manana.js";
import { conectores } from "./conectores.js";
import { crearCandado, esPrimerArranque, lanzarPasadaConCupo } from "./pasada-a-demanda.js";
import { enviarResumenDiario } from "./resumen-diario.js";
import { ejecutarPasada } from "./run.js";
import { iniciarPlanificador, parsearHoras, ZONA_POR_DEFECTO } from "./scheduler.js";
import { leerSemillas, sembrarEmpresas } from "./semillas.js";
import { prepararPuntuacion } from "./preparar-puntuacion.js";

function esperar(ms: number): Promise<void> {
  return new Promise((resolver) => setTimeout(resolver, ms));
}

function mensajeDe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// Oculta el token del bot si aparece en un mensaje de error.
function sanearToken(mensaje: string, token: string): string {
  return token === "" ? mensaje : mensaje.split(token).join("***");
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

// Siembra las empresas de `empresas_semilla` del perfil y envia a Telegram las candidatas
// con ATS recien creadas. Un fallo se registra y no interrumpe el arranque.
async function sembrarDesdePerfil(
  db: ReturnType<typeof createDb>["db"],
  env: NodeJS.ProcessEnv,
  configBot: ConfigBot | null,
): Promise<void> {
  try {
    // Margen de un minuto: creada_en la fija PostgreSQL y su reloj puede ir adelantado.
    const inicioSiembra = new Date(Date.now() - 60_000);
    const ruta = env.JOB_RADAR_PERFIL ?? "config/perfil.yaml";
    const perfil: unknown = parse(readFileSync(ruta, "utf8"));
    const resumen = await sembrarEmpresas({
      semillas: leerSemillas(perfil),
      repositorio: {
        listarNombresEmpresas: () => listarNombresEmpresas(db),
        insertarEmpresa: (empresa) => insertarEmpresaSemilla(db, empresa),
      },
      atsConConector: new Set(Object.keys(conectores)),
      sondear: (slugs) => sondearAts(slugs),
    });
    if (configBot !== null && resumen.candidatasConAts > 0) {
      try {
        const cliente = crearClienteTelegram({ token: configBot.token });
        const candidatas = (await listarCandidatasDesde(db, inicioSiembra)).filter(
          (candidata) => candidata.ats !== null,
        );
        await enviarCandidatas({ cliente, chatId: configBot.chatId, candidatas });
      } catch (error) {
        const mensaje = sanearToken(mensajeDe(error), configBot.token);
        console.error(`[ERROR] No se pudo enviar las empresas sembradas de Telegram: ${mensaje}`);
      }
    }
  } catch (error) {
    console.error(`[ERROR] Fallo en la siembra de empresas: ${mensajeDe(error)}`);
  }
}

/**
 * Arranca el worker: siembra las empresas del perfil, planifica las pasadas segun
 * JOB_RADAR_HORAS y se detiene limpiamente con SIGTERM o SIGINT. Si no hay ninguna
 * ejecucion registrada (primer arranque), lanza una pasada sin bloquear el arranque,
 * respetando el cupo diario.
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

  const { db, pool } = createDb(url);
  // Un error en un cliente inactivo del pool no debe tumbar el proceso.
  pool.on("error", (error: Error) => {
    console.error(`[ERROR] Error en el pool de base de datos: ${error.message}`);
  });
  await sembrarDesdePerfil(db, env, configBot);
  const puntuacion = await prepararPuntuacion(env, db);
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

  const candado = crearCandado();
  const pasada = () =>
    ejecutarPasada({
      repositorio,
      conectores,
      sleep: esperar,
      ahora: () => new Date(),
      ...(puntuacion ? { puntuacion } : {}),
    });
  const resumenDe = (bot: ConfigBot) => ({
    configBot: bot,
    listarOfertasNuevasDesde: (desde: Date) => listarOfertasNuevasDesde(db, desde),
  });
  const conCupo = (ejecutar: () => Promise<void>) =>
    lanzarPasadaConCupo({
      contarEjecucionesDesde: (desde) => contarEjecucionesDesde(db, desde),
      ahora: () => new Date(),
      zona: ZONA_POR_DEFECTO,
      ejecutar,
    });

  const planificador = iniciarPlanificador({
    horas,
    zona: ZONA_POR_DEFECTO,
    ejecutar: async () => {
      const lanzada = await candado.enExclusiva(() =>
        conCupo(async () => {
          const inicio = new Date();
          await pasada();
          if (configBot && esPasadaDeManana(inicio, horas, ZONA_POR_DEFECTO)) {
            await enviarResumenDiario(resumenDe(configBot), inicio);
          }
          if (esPasadaDeDescubrimiento(inicio, horas, ZONA_POR_DEFECTO)) {
            await ejecutarDescubrimiento(db, env, configBot);
          }
        }).then(() => undefined),
      );
      if (!lanzada) {
        console.warn("[WARNING] Pasada omitida: hay otra en curso");
      }
    },
    onError: (error) => {
      console.error(`[ERROR] Fallo en la pasada programada: ${mensajeDe(error)}`);
    },
  });

  console.log(
    `[INFO] Worker arrancado. Horas: ${horas.join(", ")} (${ZONA_POR_DEFECTO}). Proxima pasada: ${planificador.proximaEjecucion().toISOString()}`,
  );

  // Primer arranque: sin ejecuciones registradas se lanza una pasada sin bloquear el arranque.
  let primerArranque = false;
  try {
    primerArranque = await esPrimerArranque((desde) => contarEjecucionesDesde(db, desde));
  } catch (error) {
    console.error(`[ERROR] No se pudo comprobar el primer arranque: ${mensajeDe(error)}`);
  }
  if (primerArranque) {
    console.log("[INFO] Primer arranque: sin ejecuciones registradas, se lanza una pasada");
    void candado
      .enExclusiva(() =>
        conCupo(async () => {
          const inicio = new Date();
          await pasada();
          if (configBot) {
            await enviarResumenDiario(resumenDe(configBot), inicio);
          }
        }).then(() => undefined),
      )
      .then((lanzada) => {
        if (!lanzada) {
          console.warn("[WARNING] Pasada omitida: hay otra en curso");
        }
      })
      .catch((error: unknown) => {
        console.error(`[ERROR] Fallo en la pasada del primer arranque: ${mensajeDe(error)}`);
      });
  }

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
