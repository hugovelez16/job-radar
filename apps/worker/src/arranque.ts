import { readFileSync } from "node:fs";
import {
  actualizarEstadoEmpresa,
  actualizarEstadoOferta,
  AJUSTE_INCIDENCIAS_ACTIVO,
  agruparPorTope,
  apagarAgentePorRegresion,
  cerrarEjecucionesHuerfanas,
  completarAts,
  contarEjecucionesDesde,
  contarIncidenciasNuevasDesde,
  contarIncidenciasPorEstado,
  hayArregloEnObservacion,
  createDb,
  crearRepositorioPasada,
  crearRepositorioPuntuarPendientes,
  guardarAjuste,
  insertarEmpresaCandidata,
  insertarEmpresaSemilla,
  liberarAviso,
  listarCandidatasDesde,
  listarEmpresasSinAts,
  listarEventosIncidencia,
  listarIncidenciasVigiladas,
  listarNombresEmpresas,
  listarOfertasNuevasDesde,
  obtenerAjuste,
  obtenerIncidencia,
  obtenerOfertaParaCandidatura,
  reclamarAviso,
  reclamarInforme,
  registrarIncidencia,
  restaurarInforme,
  resumirConsumoDesde,
  transicionarIncidencia,
  TransicionIncidenciaInvalidaError,
  type EstadoIncidencia,
} from "@job-radar/db";
import { parse } from "yaml";
import { crearApagado } from "./apagado.js";
import { descubrirEmpresas } from "./discovery/descubrir.js";
import { buscarEmpresasHimalayas } from "./discovery/himalayas.js";
import { terminosDeBusqueda } from "./discovery/perfil-busqueda.js";
import { esPasadaDeDescubrimiento } from "./discovery/semanal.js";
import { sondearAts } from "./discovery/sondear-ats.js";
import { avisarResultadoPasada, causaDeErrorPasada } from "./avisos-pasada.js";
import { crearAvisador, ventanaAvisosMs, type Avisador } from "./bot/avisar-error.js";
import {
  enviarAvisosIncidencias,
  iniciarVigilancia,
  leerEsperaMaxMs,
} from "./incidencias/avisos.js";
import { crearComandosIncidencias } from "./incidencias/comandos.js";
import { avisadorConContexto, contextoDeResumen } from "./incidencias/contexto.js";
import { crearAvisadorConIncidencias, type AvisadorIncidencias } from "./incidencias/emisor.js";
import { crearRegistroConFrenos, leerFrenos } from "./incidencias/frenos.js";
import { describirError } from "./incidencias/paquete.js";
import { secretosDeEntorno } from "./incidencias/sanear.js";
import { leerConfigBot, type ConfigBot } from "./bot/config.js";
import { enviarCandidatas } from "./bot/enviar-candidatas.js";
import { iniciarEscucha } from "./bot/escuchar.js";
import { crearClienteTelegram } from "./bot/telegram.js";
import { esPasadaDeManana } from "./bot/manana.js";
import { iniciarAsistente } from "./asistente/iniciar.js";
import { conectores } from "./conectores.js";
import { registrarSenalApagado } from "./http.js";
import { crearServicioEjecuciones } from "./ejecuciones-manuales.js";
import { crearEjecutorPuntuarPendientes } from "./puntuar-pendientes.js";
import { crearCandado, esPrimerArranque, lanzarPasadaConCupo } from "./pasada-a-demanda.js";
import { iniciarCandidaturas } from "./applications/iniciar.js";
import { conPuedeCandidatar, enviarResumenDiario } from "./resumen-diario.js";
import { ejecutarPasada } from "./run.js";
import {
  iniciarPlanificador,
  parsearHoras,
  parsearMaxPasadas,
  ZONA_POR_DEFECTO,
} from "./scheduler.js";
import { leerSemillas, sembrarEmpresas } from "./semillas.js";
import { prepararPuntuacion } from "./preparar-puntuacion.js";
import { cargarPerfil } from "./scoring/perfil.js";

// Tope total del apagado, por debajo de los 10 s que Docker concede antes de SIGKILL.
const LIMITE_APAGADO_MS = 9000;
// Plazo para las paradas (escucha, asistente, correo, vigilancia) tras cerrar las ejecuciones.
const ESPERA_PARADAS_MS = 7000;

function esperar(ms: number): Promise<void> {
  return new Promise((resolver) => setTimeout(resolver, ms));
}

// Envia a Telegram las candidatas creadas desde `inicio`, con botones para decidir.
// Un fallo se registra y no interrumpe el worker.
async function enviarCandidatasDescubiertas(
  db: ReturnType<typeof createDb>["db"],
  configBot: ConfigBot,
  inicio: Date,
  secretos: readonly string[],
): Promise<void> {
  try {
    const cliente = crearClienteTelegram({ token: configBot.token });
    const candidatas = await listarCandidatasDesde(db, inicio);
    await enviarCandidatas({ cliente, chatId: configBot.chatId, candidatas });
  } catch (error) {
    console.error(
      `[ERROR] No se pudo enviar las empresas candidatas de Telegram: ${describirError(error, secretos)}`,
    );
  }
}

// Descubrimiento semanal de empresas. Un fallo se registra y no interrumpe el worker.
async function ejecutarDescubrimiento(
  db: ReturnType<typeof createDb>["db"],
  env: NodeJS.ProcessEnv,
  configBot: ConfigBot | null,
  secretos: readonly string[],
  senal: AbortSignal,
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
      senal,
    });
    if (configBot !== null && !senal.aborted) {
      await enviarCandidatasDescubiertas(db, configBot, inicio, secretos);
    }
  } catch (error) {
    if (senal.aborted) {
      return;
    }
    console.error(
      `[ERROR] Fallo en el descubrimiento de empresas: ${describirError(error, secretos)}`,
    );
  }
}

// Cierre de una incidencia por el propietario (`/incidencia <id> resuelta`). El evento `aviso`
// es deliberado: no genera aviso de cambio de estado. Devuelve false si cambio de estado antes.
async function cerrarIncidenciaPropietario(
  db: ReturnType<typeof createDb>["db"],
  datos: { id: number; estado: EstadoIncidencia },
): Promise<boolean> {
  try {
    await transicionarIncidencia(db, {
      id: datos.id,
      a: "resuelta",
      de: datos.estado,
      evento: { tipo: "aviso", texto: "cierre del propietario" },
    });
    return true;
  } catch (error) {
    if (error instanceof TransicionIncidenciaInvalidaError) {
      return false;
    }
    throw error;
  }
}

// Siembra las empresas de `empresas_semilla` del perfil y envia a Telegram las candidatas
// con ATS recien creadas. Un fallo se registra y no interrumpe el arranque.
async function sembrarDesdePerfil(
  db: ReturnType<typeof createDb>["db"],
  env: NodeJS.ProcessEnv,
  configBot: ConfigBot | null,
  secretos: readonly string[],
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
        listarEmpresasSinAts: () => listarEmpresasSinAts(db),
        completarAts: (id, datos) => completarAts(db, id, datos),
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
        console.error(
          `[ERROR] No se pudo enviar las empresas sembradas de Telegram: ${describirError(error, secretos)}`,
        );
      }
    }
  } catch (error) {
    console.error(`[ERROR] Fallo en la siembra de empresas: ${describirError(error, secretos)}`);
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

  // Antes de crear la conexion: una configuracion invalida no deja nada abierto.
  const maximoPasadas = parsearMaxPasadas(env.PASADAS_MAX_DIA);
  const horas = parsearHoras(env.JOB_RADAR_HORAS, maximoPasadas);
  const configBot = leerConfigBot(env);
  if (configBot === null) {
    console.warn(
      "[WARNING] Bot de Telegram desactivado (sin TELEGRAM_BOT_TOKEN ni TELEGRAM_CHAT_ID)",
    );
  }
  // Valores que no deben aparecer en ningun registro de error del arranque.
  const secretos = [
    ...secretosDeEntorno(env),
    ...(configBot === null ? [] : [configBot.token]),
  ].filter((secreto) => secreto !== "");

  // Avisos de errores bloqueantes por Telegram. Sin bot no hay aviso, pero la incidencia se registra igual.
  const avisadorTelegram: Avisador | null =
    configBot === null
      ? null
      : crearAvisador({
          cliente: crearClienteTelegram({ token: configBot.token }),
          chatId: configBot.chatId,
          webBaseUrl: configBot.webBaseUrl,
          secretos: [
            configBot.token,
            env.JOB_RADAR_SMTP_PASS ?? "",
            env.CLAUDE_CODE_OAUTH_TOKEN ?? "",
          ].filter((secreto) => secreto !== ""),
          ventanaMs: ventanaAvisosMs(
            cargarPerfil(env.JOB_RADAR_PERFIL ?? "config/perfil.yaml"),
          ),
        });

  const { db, pool } = createDb(url);
  // Todo fallo pasa por aqui: avisa por Telegram si hay bot y registra la incidencia (ADR-0007).
  const avisador: AvisadorIncidencias = crearAvisadorConIncidencias({
    avisador: avisadorTelegram,
    // Frenos del agente: apagado por regresion y tope de incidencias nuevas por hora.
    registrar: crearRegistroConFrenos({
      registrar: (datos) => registrarIncidencia(db, datos),
      hayArregloEnObservacion: (datos) => hayArregloEnObservacion(db, datos),
      apagarAgente: (datos) => apagarAgentePorRegresion(db, datos),
      contarNuevasDesde: (desde, hasta) => contarIncidenciasNuevasDesde(db, desde, hasta),
      agrupar: ({ id, ahora }) => agruparPorTope(db, { id, ahora }),
      log: { warn: (mensaje) => console.warn(mensaje) },
      ...leerFrenos(env, { warn: (mensaje) => console.warn(mensaje) }),
    }),
    secretos: secretosDeEntorno(env),
    shaImagen: env.BUILD_SHA ?? null,
    ahora: () => new Date(),
    log: { error: (mensaje) => console.error(mensaje) },
  });
  // Un error en un cliente inactivo del pool no debe tumbar el proceso.
  pool.on("error", (error: Error) => {
    console.error(`[ERROR] Error en el pool de base de datos: ${describirError(error, secretos)}`);
    void avisador.fallo(
      "bd_inaccesible",
      "Error en el pool de conexiones de la base de datos",
      { error },
    );
  });
  // Las ejecuciones que quedaron sin fin por un reinicio se cierran antes de planificar nada.
  try {
    const cerradas = await cerrarEjecucionesHuerfanas(db, new Date());
    if (cerradas > 0) {
      console.warn(`[WARNING] Ejecuciones interrumpidas cerradas al arrancar: ${cerradas}`);
    }
  } catch (error) {
    console.error(
      `[ERROR] No se pudieron cerrar las ejecuciones interrumpidas: ${describirError(error, secretos)}`,
    );
  }
  await sembrarDesdePerfil(db, env, configBot, secretos);
  const apagado = crearApagado();
  // Corta de raiz las peticiones a portales y sus esperas (conectores, busqueda y sondeo).
  registrarSenalApagado(apagado.senal);
  const puntuacion = await prepararPuntuacion(env, db);
  // La comparten cribado, extraccion, recalculo del asistente y redaccion de cartas.
  if (puntuacion !== null) {
    puntuacion.opciones.senal = apagado.senal;
  }
  // Sin token solo se arregla reiniciando el worker, asi que no hay "recuperada" en este proceso.
  if (puntuacion === null && !env.CLAUDE_CODE_OAUTH_TOKEN) {
    void avisador.fallo("claude_sin_token", "Falta CLAUDE_CODE_OAUTH_TOKEN: las ofertas no se puntuan");
  }
  const repositorio = crearRepositorioPasada(db);

  // Envio de candidaturas por correo (ADR-0004). Exige bot, puntuacion y SMTP; si falta algo
  // la funcion queda desactivada con su aviso y el resto del worker sigue igual.
  const candidaturas =
    configBot === null
      ? null
      : await iniciarCandidaturas({
          env,
          db,
          cliente: crearClienteTelegram({ token: configBot.token }),
          chatId: configBot.chatId,
          puntuacion,
        });

  // Avisos y comandos del agente de incidencias (ADR-0007). Solo con el bot activo.
  const leerIncidenciasActivas = async (): Promise<boolean> =>
    (await obtenerAjuste(db, AJUSTE_INCIDENCIAS_ACTIVO)) === "1";
  const telegramIncidencias =
    configBot === null
      ? null
      : {
          cliente: crearClienteTelegram({ token: configBot.token }),
          chatId: configBot.chatId,
          secretos: secretosDeEntorno(env),
          leerActivo: leerIncidenciasActivas,
          ahora: () => new Date(),
        };
  const comandosIncidencias =
    telegramIncidencias === null
      ? undefined
      : crearComandosIncidencias({
          ...telegramIncidencias,
          obtenerIncidencia: (id) => obtenerIncidencia(db, id),
          listarEventos: (id) => listarEventosIncidencia(db, id),
          guardarAjuste: (clave, valor) => guardarAjuste(db, clave, valor),
          contarPorEstado: () => contarIncidenciasPorEstado(db),
          resumirConsumoDesde: (desde) => resumirConsumoDesde(db, desde),
          cerrarIncidencia: (datos) => cerrarIncidenciaPropietario(db, datos),
        });
  let vigilancia: ReturnType<typeof iniciarVigilancia> | null = null;
  if (telegramIncidencias !== null) {
    const depsAvisos = {
      ...telegramIncidencias,
      esperaMaxMs: leerEsperaMaxMs(env, { warn: (mensaje) => console.warn(mensaje) }),
      listarVigiladas: (desde: Date) => listarIncidenciasVigiladas(db, desde),
      reclamarAviso: (datos: { incidenciaId: number; clave: string }) => reclamarAviso(db, datos),
      liberarAviso: (datos: { incidenciaId: number; clave: string }) => liberarAviso(db, datos),
      reclamarInforme: (id: number) => reclamarInforme(db, id),
      restaurarInforme: (id: number) => restaurarInforme(db, id),
      log: { error: (mensaje: string) => console.error(mensaje) },
    };
    vigilancia = iniciarVigilancia({
      vuelta: () => enviarAvisosIncidencias(depsAvisos),
      onError: (error) => {
        const nombreError = error instanceof Error ? error.name : "Error";
        console.error(`[ERROR] Vigilancia de incidencias: ${nombreError}`);
      },
    });
  }

  // Recepcion de los botones de estado. Solo con el bot activo.
  const escucha =
    configBot === null
      ? null
      : iniciarEscucha({
          cliente: crearClienteTelegram({ token: configBot.token }),
          chatId: configBot.chatId,
          actualizarEstado: (ofertaId, estado) => actualizarEstadoOferta(db, ofertaId, estado),
          actualizarEmpresa: (empresaId, estado) => actualizarEstadoEmpresa(db, empresaId, estado),
          candidaturas: candidaturas?.acciones,
          incidencias: comandosIncidencias,
          onError: (error) => {
            const mensaje = describirError(error, secretos);
            if (mensaje.includes("HTTP 409")) {
              console.error(
                `[ERROR] Escucha de botones de Telegram: conflicto 409, otro proceso sondea con el mismo token (${mensaje})`,
              );
            } else {
              console.error(`[ERROR] Escucha de botones de Telegram: ${mensaje}`);
            }
          },
          onFalloPersistente: () => {
            void avisador.fallo("bot", "La escucha de botones de Telegram falla");
          },
          onRecuperada: () => {
            void avisador.recuperada("bot");
          },
        });

  const candado = crearCandado();
  // Errores de pasada ya avisados con su causa concreta (evita el aviso doble del planificador).
  const erroresAvisados = new WeakSet<object>();
  // Una pasada interrumpida por el apagado no envia avisos ni lanza nada mas.
  const pasada = async () => {
    try {
      const resumen = await apagado.rastrear(
        ejecutarPasada({
          repositorio,
          conectores,
          sleep: esperar,
          ahora: () => new Date(),
          senal: apagado.senal,
          ...(puntuacion ? { puntuacion } : {}),
        }),
      );
      if (apagado.senal.aborted) {
        return resumen;
      }
      // Una pasada que llega a terminar prueba que la base de datos responde.
      await avisador.recuperada("bd_inaccesible");
      await avisarResultadoPasada(avisadorConContexto(avisador, contextoDeResumen(resumen)), resumen);
      return resumen;
    } catch (error) {
      if (typeof error === "object" && error !== null) {
        erroresAvisados.add(error);
      }
      if (!apagado.senal.aborted) {
        void avisador.fallo(
          causaDeErrorPasada(error),
          "La pasada termino con una excepcion; consulta los registros del worker",
          { error },
        );
      }
      throw error;
    }
  };
  const resumenDe = (bot: ConfigBot) => ({
    configBot: bot,
    listarOfertasNuevasDesde: async (desde: Date) =>
      conPuedeCandidatar(
        await listarOfertasNuevasDesde(db, desde),
        candidaturas !== null,
        async (ofertaId) => (await obtenerOfertaParaCandidatura(db, ofertaId))?.texto ?? null,
      ),
  });
  const conCupo = (ejecutar: () => Promise<void>) =>
    lanzarPasadaConCupo({
      contarEjecucionesDesde: (desde) => contarEjecucionesDesde(db, desde),
      ahora: () => new Date(),
      maximo: maximoPasadas,
      zona: ZONA_POR_DEFECTO,
      ejecutar,
    });

  // Cuerpo de la pasada completa (la del planificador sin el descubrimiento semanal).
  const ejecutarPasadaCompleta = async (): Promise<void> => {
    if (apagado.senal.aborted) {
      return;
    }
    const inicio = new Date();
    await pasada();
    if (apagado.senal.aborted) {
      return;
    }
    // Solo una pasada ejecutada de verdad (no omitida por el cupo) da por recuperado el planificador.
    void avisador.recuperada("scheduler");
    if (configBot && esPasadaDeManana(inicio, horas, ZONA_POR_DEFECTO)) {
      await enviarResumenDiario(resumenDe(configBot), inicio);
    }
  };

  const puntuarPendientes =
    puntuacion === null
      ? null
      : crearEjecutorPuntuarPendientes({
          repositorio: crearRepositorioPuntuarPendientes(db),
          puntuacion,
          ahora: () => new Date(),
          sleep: esperar,
          senal: apagado.senal,
        });

  // Ejecuciones lanzadas a mano desde la web; comparten candado con el planificador.
  const ejecuciones = crearServicioEjecuciones({
    candado,
    senal: apagado.senal,
    contarEjecucionesDesde: (desde) => contarEjecucionesDesde(db, desde),
    ahora: () => new Date(),
    maximoPasadas,
    zona: ZONA_POR_DEFECTO,
    ejecutarPasadaCompleta,
    ejecutarPuntuarPendientes:
      puntuarPendientes === null
        ? null
        : async () => {
            if (!apagado.senal.aborted) {
              await apagado.rastrear(puntuarPendientes());
            }
          },
    log: {
      info: (mensaje) => console.log(mensaje),
      warn: (mensaje) => console.warn(mensaje),
      error: (mensaje) => console.error(mensaje),
    },
  });

  // Asistente conversacional (ADR-0006). Un fallo se registra y el worker sigue sin el asistente.
  let asistente: Awaited<ReturnType<typeof iniciarAsistente>> = null;
  try {
    if (puntuacion !== null) {
      asistente = await iniciarAsistente({
        env,
        db,
        perfil: puntuacion.perfil,
        tope: puntuacion.opciones.tope,
        puntuacion: puntuacion.opciones,
        ejecuciones,
        senal: apagado.senal,
      });
    } else if (env.ASISTENTE_ACTIVO === "1") {
      console.warn(
        "[WARNING] Asistente desactivado: la puntuacion con claude -p no esta disponible",
      );
    }
  } catch (error) {
    // Solo el nombre del error: el mensaje podria arrastrar valores de configuracion.
    const nombreError = error instanceof Error ? error.name : "Error";
    console.error(`[ERROR] No se pudo iniciar el asistente: ${nombreError}`);
  }

  const planificador = iniciarPlanificador({
    horas,
    zona: ZONA_POR_DEFECTO,
    ejecutar: async () => {
      const lanzada = await candado.enExclusiva(() =>
        conCupo(async () => {
          const inicio = new Date();
          await ejecutarPasadaCompleta();
          if (!apagado.senal.aborted && esPasadaDeDescubrimiento(inicio, horas, ZONA_POR_DEFECTO)) {
            await ejecutarDescubrimiento(db, env, configBot, secretos, apagado.senal);
          }
        }).then(() => undefined),
      );
      if (!lanzada) {
        console.warn("[WARNING] Pasada omitida: hay otra en curso");
      }
    },
    onError: (error) => {
      console.error(`[ERROR] Fallo en la pasada programada: ${describirError(error, secretos)}`);
      // Si la pasada ya aviso con su causa concreta, no se duplica con el aviso del planificador.
      if (!apagado.senal.aborted && !erroresAvisados.has(error as object)) {
        void avisador.fallo("scheduler", "Fallo en la pasada programada del planificador", {
          error,
        });
      }
    },
  });

  console.log(
    `[INFO] Worker arrancado. Horas: ${horas.join(", ")} (${ZONA_POR_DEFECTO}). Proxima pasada: ${planificador.proximaEjecucion().toISOString()}`,
  );

  // Primer arranque: sin ejecuciones registradas se lanza una pasada sin bloquear el arranque.
  // Cuentan las interrumpidas: si no, un reinicio en bucle relanzaria pasadas sin fin.
  let primerArranque = false;
  try {
    primerArranque = await esPrimerArranque((desde) =>
      contarEjecucionesDesde(db, desde, { incluirInterrumpidas: true }),
    );
  } catch (error) {
    console.error(
      `[ERROR] No se pudo comprobar el primer arranque: ${describirError(error, secretos)}`,
    );
  }
  if (primerArranque) {
    console.log("[INFO] Primer arranque: sin ejecuciones registradas, se lanza una pasada");
    void candado
      .enExclusiva(() =>
        conCupo(async () => {
          if (apagado.senal.aborted) {
            return;
          }
          const inicio = new Date();
          await pasada();
          if (configBot && !apagado.senal.aborted) {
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
        console.error(
          `[ERROR] Fallo en la pasada del primer arranque: ${describirError(error, secretos)}`,
        );
      });
  }

  let cerrando = false;
  const apagar = (senal: NodeJS.Signals): void => {
    if (cerrando) {
      return;
    }
    cerrando = true;
    console.log(`[INFO] Senal ${senal} recibida: deteniendo el worker`);
    // Si algo se cuelga, el proceso sale igualmente antes del SIGKILL de Docker.
    setTimeout(() => process.exit(), LIMITE_APAGADO_MS).unref();
    planificador.detener();
    // Cancela las pasadas en curso; si no cierran su ejecucion a tiempo, se cierra desde aqui.
    const interrupcion = apagado.interrumpir(async () => {
      try {
        await cerrarEjecucionesHuerfanas(db, new Date());
      } catch (error) {
        console.error(
          `[ERROR] No se pudieron cerrar las ejecuciones interrumpidas: ${describirError(error, secretos)}`,
        );
      }
    });
    // La escucha y el asistente se detienen antes de cerrar el pool: usan la BD. Van en paralelo
    // para que el sondeo largo de Telegram no retrase al resto.
    const paradas = Promise.all([
      (escucha === null ? Promise.resolve() : escucha.detener()).then(() =>
        candidaturas?.cerrar(),
      ),
      // Un fallo al detener el asistente no debe impedir el cierre del pool.
      asistente?.detener().catch((error: unknown) => {
        console.error(`[ERROR] No se pudo detener el asistente: ${describirError(error, secretos)}`);
      }),
      vigilancia?.detener(),
    ]).catch((error: unknown) => {
      console.error(`[ERROR] Fallo al detener el worker: ${describirError(error, secretos)}`);
      process.exitCode = 1;
    });
    // Cerradas las ejecuciones, el resto de paradas tiene un plazo corto.
    interrupcion
      .then(() => Promise.race([paradas, esperar(ESPERA_PARADAS_MS)]))
      .then(() => pool.end())
      .catch((error: unknown) => {
        console.error(
          `[ERROR] No se pudo cerrar el pool de base de datos: ${describirError(error, secretos)}`,
        );
        process.exitCode = 1;
      })
      .finally(() => {
        process.exit();
      });
  };

  process.once("SIGTERM", apagar);
  process.once("SIGINT", apagar);
}
