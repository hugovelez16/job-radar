import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import type {
  AsistenteAccion,
  AsistenteMensaje,
  DatosFinalMensajeAsistente,
  NuevoAsistenteMensaje,
} from "@job-radar/db";
import { z } from "zod";
import type { GestorAcciones } from "./acciones.js";
import { contabilizarEjecucion, type RegistrarConsumo } from "../scoring/claude.js";
import { generarDelimitador } from "./delimitador.js";
import {
  construirArgumentosCli,
  construirConfigMcp,
  crearEspacioTemporal,
  ejecutarCli as ejecutarCliReal,
  interpretarSalidaCli,
  type EspacioTemporal,
} from "./ejecutar-cli.js";
import { entornoCli, entornoServidorHerramientas } from "./entorno.js";
import { ejecutarHerramienta, type LecturasAsistente } from "./herramientas.js";
import { construirPromptUsuario, PROMPT_SISTEMA, type MensajeHistorial } from "./prompt.js";
import { crearServidorSocket, type ServidorSocket } from "./socket.js";
import type { ControlTopes } from "./topes.js";
import { INACTIVIDAD_SESION_MS, MAX_CARACTERES_MENSAJE, type ConfigAsistente } from "./tipos.js";

// Servicio del asistente (ADR-0006, puntos 1, 3 y 7). Todo se inyecta para poder probarlo sin
// base de datos ni CLI reales. Nunca devuelve detalles del CLI, stderr ni secretos.

export interface RespuestaServicio {
  estado: number;
  cuerpo: object;
}

export type MensajeSesion = Pick<
  AsistenteMensaje,
  "id" | "rol" | "texto" | "resultado" | "creadoEn"
>;

export type PropuestaPendiente = Pick<
  AsistenteAccion,
  | "id"
  | "mensajeId"
  | "tipo"
  | "ofertaId"
  | "ofertaTitulo"
  | "estadoActual"
  | "parametros"
  | "motivoModelo"
  | "caducaEn"
>;

export interface RepositorioAsistente {
  registrarMensaje(datos: NuevoAsistenteMensaje): Promise<{ id: number }>;
  finalizarMensaje(id: number, datos: DatosFinalMensajeAsistente): Promise<unknown>;
  listarMensajes(sesionId: string, limite?: number): Promise<MensajeSesion[]>;
  resumirSesion(
    sesionId: string,
  ): Promise<{ mensajesUsuario: number; ultimaActividad: Date | null }>;
  listarPropuestasPendientes(sesionId: string): Promise<PropuestaPendiente[]>;
}

export interface ComandoServidorHerramientas {
  comando: string;
  argumentos: string[];
}

export interface DepsServicioAsistente {
  config: ConfigAsistente;
  topes: ControlTopes;
  repositorio: RepositorioAsistente;
  lecturas: LecturasAsistente;
  acciones: GestorAcciones;
  entorno: NodeJS.ProcessEnv;
  ejecutarCli?: typeof ejecutarCliReal;
  ahora?: () => Date;
  servidorHerramientas?: ComandoServidorHerramientas;
  // Persiste el consumo de cada llamada al CLI con finalidad "asistente", tambien la de las
  // respuestas fallidas o agotadas si el proceso llego a lanzarse y trae uso. Opcional.
  registrarConsumo?: RegistrarConsumo;
  // Senal de apagado del worker: se pasa a cada llamada al CLI.
  senal?: AbortSignal;
}

export interface ServicioAsistente {
  procesarMensaje(cuerpo: unknown): Promise<RespuestaServicio>;
  obtenerSesion(sesionId: string): Promise<RespuestaServicio>;
  obtenerEstado(sesionId: string | null): Promise<RespuestaServicio>;
  confirmarAccion(id: string, cuerpo: unknown): Promise<RespuestaServicio>;
  cancelarAccion(id: string, cuerpo: unknown): Promise<RespuestaServicio>;
}

const MAX_MENSAJES_HISTORIAL = 10;
// Identificador de `asistente_acciones.id` (integer de Postgres): entero positivo en decimal.
const ID_ACCION = /^[1-9]\d{0,9}$/;
const MAX_ID_ACCION = 2_147_483_647;
const esquemaAccion = z.strictObject({ sesionId: z.uuid() });

const esquemaMensaje = z.object({
  sesionId: z.uuid().nullable(),
  texto: z.string().trim().min(1).max(MAX_CARACTERES_MENSAJE),
});
const esquemaSesion = z.uuid();

const PETICION_INVALIDA: RespuestaServicio = {
  estado: 400,
  cuerpo: { error: "peticion_invalida" },
};
const SESION_NO_ENCONTRADA: RespuestaServicio = {
  estado: 404,
  cuerpo: { error: "sesion_no_encontrada" },
};

// Servidor de herramientas (hijo del CLI): `.js` en dist y `.ts` con tsx en desarrollo. Sin shell.
export function rutaServidorHerramientas(): ComandoServidorHerramientas {
  const enTs = import.meta.url.endsWith(".ts");
  const ruta = fileURLToPath(
    new URL(`./servidor-herramientas.${enTs ? "ts" : "js"}`, import.meta.url),
  );
  return {
    comando: process.execPath,
    argumentos: enTs ? ["--import", "tsx", ruta] : [ruta],
  };
}

function historialValido(mensajes: MensajeSesion[]): MensajeHistorial[] {
  const validos: MensajeHistorial[] = [];
  for (const m of mensajes) {
    if (m.texto === "") {
      continue;
    }
    if (m.rol === "usuario" || (m.rol === "asistente" && m.resultado === "ok")) {
      validos.push({ rol: m.rol, texto: m.texto });
    }
  }
  return validos;
}

export function crearServicioAsistente(deps: DepsServicioAsistente): ServicioAsistente {
  const { config, topes, repositorio, lecturas, acciones } = deps;

  function aPropuesta(p: PropuestaPendiente) {
    return {
      id: String(p.id),
      tipo: p.tipo,
      ofertaId: p.ofertaId,
      ofertaTitulo: p.ofertaTitulo,
      estadoActual: p.estadoActual,
      motivoModelo: p.motivoModelo,
      caducaEn: p.caducaEn.toISOString(),
      // Compuesta por el servidor desde la fila, nunca con texto del modelo.
      tarjeta: acciones.tarjeta(p),
    };
  }
  const ejecutarCli = deps.ejecutarCli ?? ejecutarCliReal;
  const ahora = deps.ahora ?? (() => new Date());

  async function procesarMensaje(cuerpo: unknown): Promise<RespuestaServicio> {
    const analisis = esquemaMensaje.safeParse(cuerpo);
    if (!analisis.success) {
      return PETICION_INVALIDA;
    }
    const { sesionId: sesionRecibida, texto } = analisis.data;

    if (sesionRecibida !== null) {
      const resumen = await repositorio.resumirSesion(sesionRecibida);
      if (resumen.ultimaActividad === null) {
        return SESION_NO_ENCONTRADA;
      }
      if (ahora().getTime() - resumen.ultimaActividad.getTime() > INACTIVIDAD_SESION_MS) {
        return { estado: 410, cuerpo: { error: "sesion_caducada" } };
      }
    }
    const sesionId = sesionRecibida ?? randomUUID();

    const tope = await topes.evaluar(sesionRecibida);
    if (!tope.ok) {
      return { estado: 429, cuerpo: { razon: tope.razon } };
    }

    let espacio: EspacioTemporal | null = null;
    let socket: ServidorSocket | null = null;
    try {
      // El historial se lee antes de registrar el mensaje nuevo para no repetirlo.
      const historial =
        sesionRecibida === null
          ? []
          : historialValido(await repositorio.listarMensajes(sesionId, MAX_MENSAJES_HISTORIAL));

      await repositorio.registrarMensaje({
        sesionId,
        rol: "usuario",
        texto,
        resultado: "ok",
      });
      // La fila en_curso se registra antes del CLI: la llamada cuenta aunque falle.
      const { id: mensajeId } = await repositorio.registrarMensaje({
        sesionId,
        rol: "asistente",
        texto: "",
        resultado: "en_curso",
      });

      let final: DatosFinalMensajeAsistente = { texto: "", resultado: "error", turnos: 0 };
      let respuesta: RespuestaServicio = {
        estado: 502,
        cuerpo: { error: "error_asistente" },
      };
      try {
        espacio = await crearEspacioTemporal();
        const delimitadorConversacion = generarDelimitador();
        const delimitadorHerramientas = generarDelimitador();
        const tokenTurno = randomBytes(32).toString("hex");

        socket = await crearServidorSocket({
          ruta: espacio.rutaSocket,
          token: tokenTurno,
          ejecutar: (nombre, argumentos) =>
            ejecutarHerramienta(nombre, argumentos, {
              lecturas,
              delimitador: delimitadorHerramientas,
              propuestas: { sesionId, mensajeId, gestor: acciones },
            }),
        });

        const servidor = deps.servidorHerramientas ?? rutaServidorHerramientas();
        const configMcp = construirConfigMcp({
          comando: servidor.comando,
          argumentos: servidor.argumentos,
          entorno: entornoServidorHerramientas({ socket: espacio.rutaSocket, token: tokenTurno }),
        });
        const argumentos = construirArgumentosCli({
          modelo: config.modelo,
          maxTurnos: config.maxTurnos,
          promptSistema: PROMPT_SISTEMA,
          configMcp,
        });
        const entrada = construirPromptUsuario({
          historial,
          texto,
          delimitadorConversacion,
          delimitadorHerramientas,
        });

        const ejecucion = await ejecutarCli({
          ejecutable: config.ejecutable,
          argumentos,
          entrada,
          entorno: entornoCli(deps.entorno, espacio.home),
          cwd: espacio.cwd,
          timeoutMs: config.timeoutMs,
          ...(deps.senal ? { senal: deps.senal } : {}),
        });
        // Tokens y coste de la llamada, sea cual sea su estado: cuentan para el tope diario.
        await contabilizarEjecucion(
          (cantidad) => topes.registrarTokens?.(cantidad),
          "asistente",
          ejecucion,
          deps.registrarConsumo,
        );

        if (ejecucion.estado === "timeout") {
          final = { texto: "", resultado: "timeout", turnos: 0 };
          respuesta = { estado: 504, cuerpo: { error: "timeout" } };
        } else if (ejecucion.estado === "terminada") {
          const salida = interpretarSalidaCli(ejecucion.stdout, [
            deps.entorno.CLAUDE_CODE_OAUTH_TOKEN ?? "",
            deps.entorno.ASISTENTE_SECRETO_INTERNO ?? "",
            config.secreto,
            tokenTurno,
          ]);
          if (salida.ok) {
            final = {
              texto: salida.texto,
              resultado: "ok",
              turnos: salida.turnos,
              usage: salida.usage,
              totalCostUsd: salida.totalCostUsd,
            };
            // Solo las propuestas que creo este mensaje; las de mensajes anteriores ya se mostraron.
            const pendientes = await repositorio.listarPropuestasPendientes(sesionId);
            respuesta = {
              estado: 200,
              cuerpo: {
                sesionId,
                mensajeId: String(mensajeId),
                respuesta: salida.texto,
                propuestas: pendientes.filter((p) => p.mensajeId === mensajeId).map(aPropuesta),
                uso: {
                  turnos: salida.turnos,
                  usage: salida.usage,
                  totalCostUsd: salida.totalCostUsd,
                },
              },
            };
          }
        }
      } catch {
        // Cualquier fallo interno (espacio, socket, CLI) se resume en un error sin detalle.
        final = { texto: "", resultado: "error", turnos: 0 };
        respuesta = { estado: 502, cuerpo: { error: "error_asistente" } };
      }

      // Las llamadas a herramientas quedan registradas con nombre y argumentos, nunca resultados.
      final = { ...final, herramientas: socket?.llamadas() ?? [] };
      await repositorio.finalizarMensaje(mensajeId, final);
      console.log(`[INFO] Asistente: mensaje resultado=${final.resultado} turnos=${String(final.turnos)}`);
      return respuesta;
    } finally {
      try {
        await socket?.cerrar();
      } catch {
        // El borrado del espacio temporal elimina igualmente el socket.
      }
      try {
        await espacio?.limpiar();
      } catch {
        // Un fallo de limpieza no debe ocultar la respuesta.
      }
      tope.liberar();
    }
  }

  async function obtenerSesion(sesionId: string): Promise<RespuestaServicio> {
    if (!esquemaSesion.safeParse(sesionId).success) {
      return PETICION_INVALIDA;
    }
    const resumen = await repositorio.resumirSesion(sesionId);
    if (resumen.ultimaActividad === null) {
      return SESION_NO_ENCONTRADA;
    }
    const [mensajes, propuestas] = await Promise.all([
      repositorio.listarMensajes(sesionId),
      repositorio.listarPropuestasPendientes(sesionId),
    ]);
    return {
      estado: 200,
      cuerpo: {
        sesionId,
        mensajes: mensajes.map((m) => ({
          id: String(m.id),
          rol: m.rol,
          texto: m.texto,
          resultado: m.resultado,
          creadoEn: m.creadoEn.toISOString(),
        })),
        propuestas: propuestas.map(aPropuesta),
      },
    };
  }

  async function obtenerEstado(sesionId: string | null): Promise<RespuestaServicio> {
    if (sesionId !== null && !esquemaSesion.safeParse(sesionId).success) {
      return PETICION_INVALIDA;
    }
    const estado = await topes.estado(sesionId);
    return { estado: 200, cuerpo: { activo: true, ...estado } };
  }

  // Confirmar o cancelar no lanza el modelo ni consume tope: solo transiciona la fila del gestor.
  async function resolverAccion(
    idTexto: string,
    cuerpo: unknown,
    accion: "confirmar" | "cancelar",
  ): Promise<RespuestaServicio> {
    const id = ID_ACCION.test(idTexto) ? Number(idTexto) : 0;
    const analisis = esquemaAccion.safeParse(cuerpo);
    if (id < 1 || id > MAX_ID_ACCION || !analisis.success) {
      return PETICION_INVALIDA;
    }
    return acciones[accion](id, analisis.data.sesionId);
  }

  return {
    procesarMensaje,
    obtenerSesion,
    obtenerEstado,
    confirmarAccion: (id, cuerpo) => resolverAccion(id, cuerpo, "confirmar"),
    cancelarAccion: (id, cuerpo) => resolverAccion(id, cuerpo, "cancelar"),
  };
}
