import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  borrarMensajesAntiguos,
  buscarOfertasAsistente,
  cambiarEstadoDesdeAsistente,
  caducarPropuesta,
  contarLlamadasAsistenteDesde,
  contarOfertasAsistente,
  contarPropuestasPendientes,
  crearPropuesta,
  existePropuestaPendiente,
  finalizarMensajeAsistente,
  listarMensajesSesionAsistente,
  listarPropuestasPendientesSesion,
  devolverAPropuesta,
  obtenerAccion,
  obtenerDetalleOferta,
  obtenerOfertaParaRecalculo,
  obtenerPuntuacionAsistente,
  registrarConsumo,
  registrarMensaje,
  reemplazarPuntuacion,
  resolverAccion,
  resumirSesionAsistente,
  transicionarPropuesta,
  type Db,
  type EstadoListaOferta,
  type FiltroBusquedaAsistente,
} from "@job-radar/db";
import type { ServicioEjecuciones } from "../ejecuciones-manuales.js";
import { pendienteAOferta } from "../run.js";
import { describirError } from "../incidencias/paquete.js";
import { secretosDeEntorno } from "../incidencias/sanear.js";
import { puntuarOferta, type OpcionesPuntuacion, type TopeDiario } from "../scoring/claude.js";
import type { Perfil } from "../scoring/perfil.js";
import { inicioDiaUtc } from "../scoring/tope.js";
import {
  crearGestorAcciones,
  type RecalculoAcciones,
  type RepositorioAcciones,
} from "./acciones.js";
import { leerConfigAsistente } from "./config.js";
import {
  construirArgumentosCli,
  crearEspacioTemporal,
  ejecutarCli,
  type EjecucionCli,
} from "./ejecutar-cli.js";
import { entornoCli } from "./entorno.js";
import { crearVerificador } from "./firma.js";
import {
  seleccionarPerfilBusqueda,
  type FiltrosBusqueda,
  type LecturasAsistente,
} from "./herramientas.js";
import { iniciarServidorInterno } from "./servidor.js";
import {
  crearServicioAsistente,
  rutaServidorHerramientas,
  type ComandoServidorHerramientas,
  type RepositorioAsistente,
} from "./servicio.js";
import { crearControlTopes } from "./topes.js";
import {
  HERRAMIENTAS_ASISTENTE,
  HERRAMIENTAS_VETADAS,
  VERSION_CLI_PROBADA,
  nombreHerramientaMcp,
} from "./tipos.js";

// Arranque del asistente dentro del worker (ADR-0006). Nunca lanza: un fallo se registra y el
// asistente queda apagado sin parar el worker. Nunca imprime el secreto interno ni el token.

const TIMEOUT_VERIFICACION_MS = 15_000;
const RETENCION_MENSAJES_MS = 30 * 24 * 60 * 60 * 1000;
const PERIODO_LIMPIEZA_MS = 24 * 60 * 60 * 1000;

export type ResultadoVerificacion = { ok: true } | { ok: false; motivo: string };

function valorOpcion(argumentos: string[], opcion: string): string | null {
  const indice = argumentos.indexOf(opcion);
  return indice === -1 ? null : (argumentos[indice + 1] ?? null);
}

function mismoConjunto(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && new Set(a).size === a.length && a.every((x) => b.includes(x));
}

// Comprueba que los argumentos fijos del CLI dejan solo las herramientas cerradas del asistente.
// Devuelve el motivo del fallo o null si todo es correcto.
export function comprobarArgumentosCli(argumentos: string[]): string | null {
  if (valorOpcion(argumentos, "--tools") !== "") {
    return "el CLI no se lanza con --tools vacio";
  }
  if (!argumentos.includes("--strict-mcp-config")) {
    return "el CLI no se lanza con --strict-mcp-config";
  }
  if (argumentos.includes("--dangerously-skip-permissions") || argumentos.includes("--bare")) {
    return "el CLI se lanza con una opcion prohibida";
  }
  const permitidas = (valorOpcion(argumentos, "--allowedTools") ?? "").split(",");
  const esperadas = HERRAMIENTAS_ASISTENTE.map((h) => nombreHerramientaMcp(h));
  if (permitidas.some((p) => p.includes("*")) || !mismoConjunto(permitidas, esperadas)) {
    return "--allowedTools no es exactamente la lista cerrada de herramientas del asistente";
  }
  const vetadas = (valorOpcion(argumentos, "--disallowedTools") ?? "").split(",");
  if (!mismoConjunto(vetadas, HERRAMIENTAS_VETADAS) || vetadas.some((v) => permitidas.includes(v))) {
    return "--disallowedTools no es la lista de herramientas vetadas o se solapa con --allowedTools";
  }
  return null;
}

// Lanza de verdad el servidor de herramientas y comprueba por MCP que anuncia EXACTAMENTE las
// herramientas del asistente. Si no se puede garantizar, el asistente no se activa (ADR-0006, punto 3).
export async function verificarHerramientasMcp(
  servidor: ComandoServidorHerramientas,
  timeoutMs: number = TIMEOUT_VERIFICACION_MS,
): Promise<ResultadoVerificacion> {
  const motivoArgumentos = comprobarArgumentosCli(
    construirArgumentosCli({
      modelo: "verificacion",
      maxTurnos: 1,
      promptSistema: "verificacion",
      configMcp: "{}",
    }),
  );
  if (motivoArgumentos !== null) {
    return { ok: false, motivo: motivoArgumentos };
  }

  return new Promise<ResultadoVerificacion>((resolver) => {
    let hijo: ChildProcess;
    try {
      hijo = spawn(servidor.comando, servidor.argumentos, {
        // Socket inexistente y token aleatorio: solo se pide la lista, nunca se ejecuta nada.
        env: {
          ASISTENTE_SOCKET: join(tmpdir(), `asistente-verificacion-${randomBytes(8).toString("hex")}.sock`),
          ASISTENTE_TOKEN_TURNO: randomBytes(16).toString("hex"),
        },
        shell: false,
        stdio: ["pipe", "pipe", "ignore"],
      });
    } catch {
      resolver({ ok: false, motivo: "no se pudo lanzar el servidor de herramientas" });
      return;
    }

    let terminado = false;
    const terminar = (resultado: ResultadoVerificacion): void => {
      if (terminado) {
        return;
      }
      terminado = true;
      clearTimeout(temporizador);
      hijo.kill("SIGKILL");
      resolver(resultado);
    };
    const temporizador = setTimeout(() => {
      terminar({ ok: false, motivo: "el servidor de herramientas no respondio a tiempo" });
    }, timeoutMs);

    const enviar = (mensaje: object): void => {
      hijo.stdin?.write(`${JSON.stringify(mensaje)}\n`);
    };

    hijo.stdin?.on("error", () => undefined);
    hijo.on("error", () => {
      terminar({ ok: false, motivo: "no se pudo lanzar el servidor de herramientas" });
    });
    hijo.on("close", () => {
      terminar({ ok: false, motivo: "el servidor de herramientas termino sin responder" });
    });

    let pendiente = "";
    hijo.stdout?.setEncoding("utf8");
    hijo.stdout?.on("data", (trozo: string) => {
      pendiente += trozo;
      let indice = pendiente.indexOf("\n");
      while (indice !== -1) {
        const linea = pendiente.slice(0, indice);
        pendiente = pendiente.slice(indice + 1);
        indice = pendiente.indexOf("\n");
        let mensaje: { id?: unknown; result?: unknown };
        try {
          mensaje = JSON.parse(linea) as typeof mensaje;
        } catch {
          continue;
        }
        if (mensaje.id === 1) {
          enviar({ jsonrpc: "2.0", method: "notifications/initialized" });
          enviar({ jsonrpc: "2.0", id: 2, method: "tools/list" });
        } else if (mensaje.id === 2) {
          const tools = (mensaje.result as { tools?: unknown } | undefined)?.tools;
          const nombres = Array.isArray(tools)
            ? tools.map((t: unknown) => (t as { name?: unknown } | null)?.name)
            : null;
          if (
            nombres === null ||
            !nombres.every((n): n is string => typeof n === "string") ||
            !mismoConjunto(nombres, HERRAMIENTAS_ASISTENTE)
          ) {
            terminar({
              ok: false,
              motivo: `el servidor de herramientas no anuncia exactamente ${HERRAMIENTAS_ASISTENTE.join(", ")}`,
            });
          } else {
            terminar({ ok: true });
          }
          return;
        }
      }
    });

    enviar({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "job-radar-verificacion", version: "1" },
      },
    });
  });
}

// Version del CLI (`<ejecutable> --version`) con entorno minimo. Null si no se puede ejecutar.
export async function leerVersionCli(
  ejecutable: string,
  env: NodeJS.ProcessEnv,
  ejecutar: (opciones: Parameters<typeof ejecutarCli>[0]) => Promise<EjecucionCli> = ejecutarCli,
): Promise<string | null> {
  const espacio = await crearEspacioTemporal();
  try {
    const r = await ejecutar({
      ejecutable,
      argumentos: ["--version"],
      entrada: "",
      entorno: entornoCli(env, espacio.home),
      cwd: espacio.cwd,
      timeoutMs: TIMEOUT_VERIFICACION_MS,
    });
    if (r.estado !== "terminada") {
      return null;
    }
    const version = r.stdout.trim().split("\n")[0]?.trim() ?? "";
    return version === "" ? null : version;
  } finally {
    await espacio.limpiar().catch(() => undefined);
  }
}

function filtroDb(f: FiltrosBusqueda): FiltroBusquedaAsistente {
  const filtro: FiltroBusquedaAsistente = { orden: f.orden, limite: f.limite };
  if (f.texto !== undefined) filtro.texto = f.texto;
  // El esquema zod de la herramienta ya restringe el estado al enum de la base de datos.
  if (f.estado !== undefined) filtro.estado = f.estado as EstadoListaOferta;
  if (f.puntuacionMin !== undefined) filtro.puntuacionMin = f.puntuacionMin;
  if (f.puntuacionMax !== undefined) filtro.puntuacionMax = f.puntuacionMax;
  if (f.modalidad !== undefined) filtro.modalidad = f.modalidad;
  if (f.desde !== undefined) filtro.desde = f.desde;
  return filtro;
}

export function crearLecturasReales(db: Db, perfil: Perfil): LecturasAsistente {
  return {
    buscarOfertas: (f) => buscarOfertasAsistente(db, filtroDb(f)),
    obtenerDetalle: (id) => obtenerDetalleOferta(db, id),
    obtenerPuntuacion: (id) => obtenerPuntuacionAsistente(db, id),
    contarOfertas: (f) =>
      contarOfertasAsistente(
        db,
        f.desde === undefined
          ? { agruparPor: f.agruparPor }
          : { agruparPor: f.agruparPor, desde: f.desde },
      ),
    perfilBusqueda: () => seleccionarPerfilBusqueda(perfil),
  };
}

function crearRepositorioReal(db: Db, ahora: () => Date): RepositorioAsistente {
  return {
    registrarMensaje: (datos) => registrarMensaje(db, datos),
    finalizarMensaje: (id, datos) => finalizarMensajeAsistente(db, id, datos),
    listarMensajes: (sesionId, limite) => listarMensajesSesionAsistente(db, sesionId, limite),
    resumirSesion: (sesionId) => resumirSesionAsistente(db, sesionId),
    listarPropuestasPendientes: (sesionId) =>
      listarPropuestasPendientesSesion(db, sesionId, ahora()),
  };
}

// Repositorio del gestor de acciones con las consultas fijas de `packages/db`. `ahora` se inyecta
// para que el reloj de las transiciones sea el mismo que el del servicio.
export function crearRepositorioAcciones(db: Db, ahora: () => Date): RepositorioAcciones {
  return {
    crearPropuesta: (datos) => crearPropuesta(db, datos),
    transicionarPropuesta: (datos) => transicionarPropuesta(db, { ...datos, ahora: ahora() }),
    obtenerAccion: (id) => obtenerAccion(db, id),
    resolverAccion: (datos) => resolverAccion(db, { ...datos, ahora: ahora() }),
    caducarPropuesta: (datos) => caducarPropuesta(db, { ...datos, ahora: ahora() }),
    contarPropuestasPendientes: (sesionId) => contarPropuestasPendientes(db, sesionId, ahora()),
    existePropuestaPendiente: (datos) =>
      existePropuestaPendiente(db, { ...datos, ahora: ahora() }),
    cambiarEstado: (ofertaId, estado) => cambiarEstadoDesdeAsistente(db, ofertaId, estado),
    leerOferta: async (id) => {
      const o = await obtenerDetalleOferta(db, id);
      return o ? { id: o.id, titulo: o.titulo, empresa: o.empresa, estado: o.estado } : null;
    },
    leerOfertaRecalculo: (id) => obtenerOfertaParaRecalculo(db, id),
    reemplazarPuntuacion: (datos) => reemplazarPuntuacion(db, { ...datos, ahora: ahora() }),
    devolverAPropuesta: (id) => devolverAPropuesta(db, id),
  };
}

// Piezas sustituibles en los tests (sin base de datos, CLI ni puerto reales).
export interface SustitucionesAsistente {
  verificarHerramientas?: (servidor: ComandoServidorHerramientas) => Promise<ResultadoVerificacion>;
  leerVersion?: (ejecutable: string, env: NodeJS.ProcessEnv) => Promise<string | null>;
  iniciarServidor?: typeof iniciarServidorInterno;
  borrarMensajesAntiguos?: (antesDe: Date) => Promise<number>;
}

export interface OpcionesIniciarAsistente {
  env: NodeJS.ProcessEnv;
  db: Db;
  perfil: Perfil;
  // Tope diario global de claude -p, compartido con la puntuacion.
  tope: TopeDiario;
  // Opciones del puntuador: con ellas el asistente puede recalcular una puntuacion confirmada.
  puntuacion?: OpcionesPuntuacion;
  ahora?: () => Date;
  sustituir?: SustitucionesAsistente;
  // Ejecuciones lanzadas a mano desde la web, servidas por el mismo servidor interno.
  ejecuciones?: ServicioEjecuciones;
  // Senal de apagado del worker para las llamadas del chat.
  senal?: AbortSignal;
}

// Recalculo real: consume el mismo tope diario que la puntuacion y puntua con su mismo puntuador.
export function crearRecalculo(puntuacion: OpcionesPuntuacion, perfil: Perfil): RecalculoAcciones {
  return {
    disponible: () => puntuacion.tope.disponible(),
    puntuar: (oferta) => puntuarOferta(pendienteAOferta(oferta), perfil, puntuacion),
  };
}

export interface AsistenteIniciado {
  detener(): Promise<void>;
}

async function iniciar(opciones: OpcionesIniciarAsistente): Promise<AsistenteIniciado | null> {
  const { env, db, perfil, tope } = opciones;
  const ahora = opciones.ahora ?? (() => new Date());
  const sustituir = opciones.sustituir ?? {};

  const { config, avisos, errores } = leerConfigAsistente(env);
  for (const aviso of avisos) {
    console.warn(aviso);
  }
  for (const error of errores) {
    console.error(error);
  }
  if (config === null) {
    return null;
  }

  if (!env.CLAUDE_CODE_OAUTH_TOKEN) {
    console.error("[ERROR] Asistente desactivado: falta CLAUDE_CODE_OAUTH_TOKEN");
    return null;
  }

  const servidorHerramientas = rutaServidorHerramientas();
  const verificacion = await (sustituir.verificarHerramientas ?? verificarHerramientasMcp)(
    servidorHerramientas,
  );
  if (!verificacion.ok) {
    console.error(`[ERROR] Asistente desactivado: ${verificacion.motivo}`);
    return null;
  }

  const version = await (sustituir.leerVersion ?? leerVersionCli)(config.ejecutable, env);
  if (version === null) {
    console.error("[ERROR] Asistente desactivado: no se puede ejecutar el CLI de Claude");
    return null;
  }
  console.log(`[INFO] Asistente: CLI ${version}`);
  // Primer token de la salida ("2.1.353 (Claude Code)"): igualdad exacta, no subcadena.
  if (version.trim().split(/\s+/)[0] !== VERSION_CLI_PROBADA) {
    console.warn(
      `[WARNING] Asistente: version del CLI distinta de la probada (${VERSION_CLI_PROBADA}): ${version}`,
    );
  }

  const topes = crearControlTopes({
    config,
    tope,
    contarMensajesSesion: async (id) => (await resumirSesionAsistente(db, id)).mensajesUsuario,
    contarLlamadasDia: () => contarLlamadasAsistenteDesde(db, inicioDiaUtc(ahora())),
  });
  const servicio = crearServicioAsistente({
    config,
    topes,
    repositorio: crearRepositorioReal(db, ahora),
    lecturas: crearLecturasReales(db, perfil),
    acciones: crearGestorAcciones({
      repositorio: crearRepositorioAcciones(db, ahora),
      ...(opciones.puntuacion ? { recalculo: crearRecalculo(opciones.puntuacion, perfil) } : {}),
      ahora,
    }),
    entorno: env,
    ahora,
    ...(opciones.senal ? { senal: opciones.senal } : {}),
    servidorHerramientas,
    registrarConsumo: (finalidad, consumo) => registrarConsumo(db, { finalidad, ...consumo }),
  });

  // Los mensajes de mas de 30 dias se borran al arrancar y cada 24 horas; un fallo solo se registra.
  const borrar = sustituir.borrarMensajesAntiguos ?? ((antesDe: Date) => borrarMensajesAntiguos(db, antesDe));
  const limpiar = async (): Promise<void> => {
    try {
      await borrar(new Date(ahora().getTime() - RETENCION_MENSAJES_MS));
    } catch (error) {
      console.error(
        `[ERROR] Asistente: no se pudieron borrar los mensajes antiguos: ${describirError(error, secretosDeEntorno(env))}`,
      );
    }
  };
  await limpiar();

  const servidor = await (sustituir.iniciarServidor ?? iniciarServidorInterno)({
    config,
    servicio,
    verificador: crearVerificador({ secreto: config.secreto }),
    ...(opciones.ejecuciones ? { ejecuciones: opciones.ejecuciones } : {}),
  });
  const temporizador = setInterval(() => {
    void limpiar();
  }, PERIODO_LIMPIEZA_MS);
  temporizador.unref();

  console.log(`[INFO] Asistente activo en el puerto ${String(servidor.puerto)}`);
  return {
    async detener() {
      clearInterval(temporizador);
      await servidor.cerrar();
    },
  };
}

export async function iniciarAsistente(
  opciones: OpcionesIniciarAsistente,
): Promise<AsistenteIniciado | null> {
  try {
    return await iniciar(opciones);
  } catch (error) {
    const mensaje = describirError(error, secretosDeEntorno(opciones.env));
    console.error(`[ERROR] Asistente desactivado: ${mensaje}`);
    return null;
  }
}
