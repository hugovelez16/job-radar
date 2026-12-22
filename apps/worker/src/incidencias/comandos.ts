// Comandos del bot sobre las incidencias: /incidencias on|off|estado y /incidencia <id>.
// No comprueba quien escribe: la autorizacion la hace bot/callbacks.ts.

import {
  AJUSTE_INCIDENCIAS_ACTIVO,
  ESTADOS_INCIDENCIA,
  type EstadoIncidencia,
  type Incidencia,
  type IncidenciaEvento,
  type ResumenConsumo,
} from "@job-radar/db";
import type { ClienteTelegram } from "../bot/telegram.js";
import { mensajeDetalle } from "./mensajes.js";

const FORMATO_COMANDO = /^\/(incidencias|incidencia)(@\w+)?(\s+.*)?$/;
const FORMATO_ID = /^[1-9][0-9]*$/;
// Maximo de un integer de PostgreSQL.
const ID_MAXIMO = 2_147_483_647;

const AYUDA = [
  "Uso:",
  "/incidencias on|off: activa o apaga el agente de incidencias",
  "/incidencias estado: estado, recuento y consumo",
  "/incidencia <id>: detalle de una incidencia",
  "/incidencia <id> resuelta: cierra una incidencia en explicado o escalada",
].join("\n");

export interface ComandoIncidencias {
  comando: "incidencias" | "incidencia";
  argumento: string;
}

export function interpretarComando(texto: string): ComandoIncidencias | null {
  const coincidencia = FORMATO_COMANDO.exec(texto);
  if (coincidencia === null) {
    return null;
  }
  return {
    comando: coincidencia[1] as ComandoIncidencias["comando"],
    argumento: coincidencia[3]?.trim() ?? "",
  };
}

export interface DepsComandos {
  cliente: ClienteTelegram;
  chatId: string;
  secretos: readonly string[];
  obtenerIncidencia: (id: number) => Promise<Incidencia | null>;
  listarEventos: (id: number) => Promise<IncidenciaEvento[]>;
  guardarAjuste: (clave: string, valor: string) => Promise<void>;
  leerActivo: () => Promise<boolean>;
  contarPorEstado: () => Promise<Partial<Record<EstadoIncidencia, number>>>;
  resumirConsumoDesde: (desde: Date) => Promise<ResumenConsumo>;
  /** Cierre por el propietario; false si la incidencia cambio de estado entretanto. */
  cerrarIncidencia: (incidencia: { id: number; estado: EstadoIncidencia }) => Promise<boolean>;
  ahora: () => Date;
}

export interface ComandosIncidencias {
  /** Atiende un comando de incidencias; false si el texto no lo es. */
  atender(texto: string): Promise<boolean>;
}

export function crearComandosIncidencias(deps: DepsComandos): ComandosIncidencias {
  const responder = async (texto: string): Promise<void> => {
    await deps.cliente.enviarMensaje(deps.chatId, texto);
  };

  async function estado(): Promise<string> {
    const ahora = deps.ahora();
    const inicioMes = new Date(Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth(), 1));
    const [activo, recuento, consumo] = await Promise.all([
      deps.leerActivo(),
      deps.contarPorEstado(),
      deps.resumirConsumoDesde(inicioMes),
    ]);
    const porEstado = ESTADOS_INCIDENCIA.filter((nombre) => recuento[nombre] !== undefined).map(
      (nombre) => `${nombre}: ${recuento[nombre]}`,
    );
    return [
      `Agente de incidencias: ${activo ? "activo" : "apagado"}`,
      "Incidencias por estado:",
      ...(porEstado.length > 0 ? porEstado : ["ninguna"]),
      "Consumo de claude -p este mes:",
      `Llamadas: ${consumo.llamadas}`,
      `Tokens: ${consumo.tokensEntrada} de entrada, ${consumo.tokensSalida} de salida`,
      "El coste del agente de incidencias no se registra en produccion.",
    ].join("\n");
  }

  // Devuelve el id numerico o null si el argumento no es un id valido.
  function leerId(argumento: string): number | null {
    const id = Number(argumento);
    return FORMATO_ID.test(argumento) && id <= ID_MAXIMO ? id : null;
  }

  async function detalle(argumento: string): Promise<void> {
    const id = leerId(argumento);
    if (id === null) {
      await responder("Id no valido.");
      return;
    }
    const incidencia = await deps.obtenerIncidencia(id);
    if (incidencia === null) {
      await responder("Incidencia no encontrada.");
      return;
    }
    const { texto, entidades } = mensajeDetalle(
      incidencia,
      await deps.listarEventos(id),
      deps.secretos,
    );
    await deps.cliente.enviarMensaje(deps.chatId, texto, undefined, entidades);
  }

  async function cerrar(argumento: string): Promise<void> {
    const id = leerId(argumento);
    if (id === null) {
      await responder("Id no valido.");
      return;
    }
    const incidencia = await deps.obtenerIncidencia(id);
    if (incidencia === null) {
      await responder("Incidencia no encontrada.");
      return;
    }
    const { estado } = incidencia;
    if (estado !== "explicado" && estado !== "escalada") {
      await responder(
        `La incidencia ${id} esta en ${estado}: solo se puede cerrar desde explicado o escalada.`,
      );
      return;
    }
    const cerrada = await deps.cerrarIncidencia({ id, estado });
    await responder(
      cerrada
        ? `Incidencia ${id} resuelta.`
        : `La incidencia ${id} cambio de estado. Consulta /incidencia ${id}.`,
    );
  }

  // `/incidencia <id>` muestra el detalle; `/incidencia <id> resuelta` cierra la incidencia.
  async function incidencia(argumento: string): Promise<void> {
    const partes = argumento.split(/\s+/);
    if (partes.length === 1) {
      await detalle(argumento);
    } else if (/^[0-9]+$/.test(partes[1] ?? "")) {
      // Un id partido en dos tokens (`1 2`) es un id mal escrito.
      await responder("Id no valido.");
    } else if (partes.length === 2 && partes[1] === "resuelta") {
      await cerrar(partes[0]!);
    } else {
      await responder(AYUDA);
    }
  }

  return {
    async atender(texto) {
      const orden = interpretarComando(texto);
      if (orden === null) {
        return false;
      }
      const { comando, argumento } = orden;
      if (comando === "incidencia") {
        await incidencia(argumento);
      } else if (argumento === "on" || argumento === "off") {
        await deps.guardarAjuste(AJUSTE_INCIDENCIAS_ACTIVO, argumento === "on" ? "1" : "0");
        await responder(
          `Agente de incidencias ${argumento === "on" ? "activado" : "desactivado"}.`,
        );
      } else {
        await responder(argumento === "estado" ? await estado() : AYUDA);
      }
      return true;
    },
  };
}
