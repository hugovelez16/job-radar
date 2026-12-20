import {
  ESTADOS_ASISTENTE,
  type AsistenteAccion,
  type CaducidadPropuestaAsistente,
  type ConsultaPropuestaPendiente,
  type DatosPropuestaAsistente,
  type EstadoAsistente,
  type ResolucionAccionAsistente,
  type TransicionPropuestaAsistente,
} from "@job-radar/db";
import { z } from "zod";

// Gestor de acciones del asistente (ADR-0006, puntos 4 y 8). Todo se inyecta para probarlo sin base
// de datos. El modelo solo propone; ejecutar, cancelar y caducar lo decide el worker contra la fila
// guardada, nunca contra lo que llegue en la peticion ni lo que diga el modelo.

export const MAX_PROPUESTAS_PENDIENTES = 5;

export interface OfertaLeida {
  id: number;
  titulo: string;
  empresa: string;
  estado: string;
}

export interface RepositorioAcciones {
  crearPropuesta(datos: DatosPropuestaAsistente): Promise<AsistenteAccion>;
  transicionarPropuesta(datos: Omit<TransicionPropuestaAsistente, "ahora">): Promise<AsistenteAccion | null>;
  obtenerAccion(id: number): Promise<AsistenteAccion | null>;
  resolverAccion(datos: Omit<ResolucionAccionAsistente, "ahora">): Promise<AsistenteAccion | null>;
  caducarPropuesta(datos: Omit<CaducidadPropuestaAsistente, "ahora">): Promise<AsistenteAccion | null>;
  contarPropuestasPendientes(sesionId: string): Promise<number>;
  existePropuestaPendiente(datos: Omit<ConsultaPropuestaPendiente, "ahora">): Promise<boolean>;
  cambiarEstado(ofertaId: number, estado: EstadoAsistente): Promise<boolean>;
  leerOferta(id: number): Promise<OfertaLeida | null>;
}

export interface DepsGestorAcciones {
  repositorio: RepositorioAcciones;
  ahora?: () => Date;
  log?: (linea: string) => void;
}

export interface RespuestaAccion {
  estado: number;
  cuerpo: object;
}

export type ResultadoPropuesta = { ok: true; propuestaId: number } | { ok: false; error: string };

export interface DatosProponerCambioEstado {
  sesionId: string;
  mensajeId: number;
  ofertaId: number;
  estado: EstadoAsistente;
  motivo: string;
}

export interface GestorAcciones {
  proponerCambioEstado(datos: DatosProponerCambioEstado): Promise<ResultadoPropuesta>;
  confirmar(id: number, sesionId: string): Promise<RespuestaAccion>;
  cancelar(id: number, sesionId: string): Promise<RespuestaAccion>;
  tarjeta(accion: DatosTarjeta): string;
}

export type DatosTarjeta = Pick<
  AsistenteAccion,
  "id" | "tipo" | "ofertaId" | "ofertaTitulo" | "estadoActual" | "parametros"
>;

const esquemaParametros = z.strictObject({ estado: z.enum(ESTADOS_ASISTENTE) });
const esquemaInstantanea = z.object({ estado: z.string(), empresa: z.string() });

const NO_ENCONTRADA: RespuestaAccion = { estado: 404, cuerpo: { error: "accion_no_encontrada" } };
const CADUCADA: RespuestaAccion = { estado: 410, cuerpo: { error: "caducada" } };
const FALLIDA: RespuestaAccion = { estado: 502, cuerpo: { error: "fallida" } };
const OBSOLETA: RespuestaAccion = { estado: 409, cuerpo: { error: "obsoleta" } };

// La tarjeta se compone solo con datos de la fila (titulo copiado, empresa y estado de la
// instantanea, estado destino de los parametros): nunca con el motivo ni con texto del modelo.
export function componerTarjeta(accion: DatosTarjeta): string {
  const oferta = accion.ofertaId === null ? "" : `#${String(accion.ofertaId)} `;
  if (accion.tipo !== "cambiar_estado") {
    return `Accion del asistente sobre la oferta ${oferta}${accion.ofertaTitulo}`;
  }
  const instantanea = esquemaInstantanea.safeParse(accion.estadoActual);
  const parametros = esquemaParametros.safeParse(accion.parametros);
  const empresa = instantanea.success ? instantanea.data.empresa : "empresa desconocida";
  const actual = instantanea.success ? instantanea.data.estado : "desconocido";
  const destino = parametros.success ? parametros.data.estado : "desconocido";
  return `Cambiar el estado de la oferta ${oferta}${accion.ofertaTitulo} (${empresa}) de ${actual} a ${destino}`;
}

export function crearGestorAcciones(deps: DepsGestorAcciones): GestorAcciones {
  const { repositorio } = deps;
  const ahora = deps.ahora ?? (() => new Date());
  const log = deps.log ?? ((linea: string) => console.log(linea));

  // Sin titulo, motivo, texto de la oferta ni conversacion (ADR-0006, punto 8).
  function registrar(accion: Pick<AsistenteAccion, "tipo" | "ofertaId">, resultado: string): void {
    const oferta = accion.ofertaId === null ? "desconocida" : String(accion.ofertaId);
    log(`[INFO] Asistente: accion tipo=${accion.tipo} oferta=${oferta} resultado=${resultado}`);
  }

  async function proponerCambioEstado(datos: DatosProponerCambioEstado): Promise<ResultadoPropuesta> {
    const oferta = await repositorio.leerOferta(datos.ofertaId);
    if (!oferta) {
      return { ok: false, error: "la oferta no existe" };
    }
    if (oferta.estado === datos.estado) {
      return { ok: false, error: "el estado ya es ese" };
    }
    if (
      await repositorio.existePropuestaPendiente({
        sesionId: datos.sesionId,
        ofertaId: datos.ofertaId,
        tipo: "cambiar_estado",
      })
    ) {
      return { ok: false, error: "ya hay una propuesta pendiente para esa oferta" };
    }
    if ((await repositorio.contarPropuestasPendientes(datos.sesionId)) >= MAX_PROPUESTAS_PENDIENTES) {
      return { ok: false, error: "hay demasiadas propuestas pendientes en la sesion" };
    }
    const fila = await repositorio.crearPropuesta({
      sesionId: datos.sesionId,
      mensajeId: datos.mensajeId,
      tipo: "cambiar_estado",
      ofertaId: oferta.id,
      ofertaTitulo: oferta.titulo,
      parametros: { estado: datos.estado },
      estadoActual: { estado: oferta.estado, empresa: oferta.empresa },
      motivoModelo: datos.motivo,
      ahora: ahora(),
    });
    return { ok: true, propuestaId: fila.id };
  }

  // Diagnostico cuando la transicion atomica no se aplico: 404, 410 o 409.
  async function diagnosticar(id: number, sesionId: string): Promise<RespuestaAccion> {
    const fila = await repositorio.obtenerAccion(id);
    if (!fila || fila.sesionId !== sesionId) {
      return NO_ENCONTRADA;
    }
    if (fila.estado === "propuesta" && fila.caducaEn.getTime() <= ahora().getTime()) {
      const caducada = await repositorio.caducarPropuesta({ id, sesionId });
      if (caducada) {
        registrar(fila, "caducada");
        return CADUCADA;
      }
      const actual = await repositorio.obtenerAccion(id);
      return { estado: 409, cuerpo: { error: "no_pendiente", estado: actual?.estado ?? "desconocido" } };
    }
    return { estado: 409, cuerpo: { error: "no_pendiente", estado: fila.estado } };
  }

  async function resolver(
    fila: AsistenteAccion,
    a: "ejecutada" | "fallida" | "obsoleta",
    resultado: string,
    valoresAnteriores?: unknown,
  ): Promise<void> {
    await repositorio.resolverAccion({
      id: fila.id,
      a,
      resultado,
      ...(valoresAnteriores === undefined ? {} : { valoresAnteriores }),
    });
    registrar(fila, a);
  }

  async function fallar(fila: AsistenteAccion): Promise<RespuestaAccion> {
    await resolver(fila, "fallida", "no se pudo aplicar el cambio");
    return FALLIDA;
  }

  async function confirmar(id: number, sesionId: string): Promise<RespuestaAccion> {
    const fila = await repositorio.transicionarPropuesta({ id, sesionId, a: "confirmada" });
    if (!fila) {
      return diagnosticar(id, sesionId);
    }
    if (fila.tipo !== "cambiar_estado") {
      return fallar(fila);
    }
    // La accion que se ejecuta es la de la fila, revalidada contra la lista cerrada.
    const parametros = esquemaParametros.safeParse(fila.parametros);
    const instantanea = esquemaInstantanea.safeParse(fila.estadoActual);
    if (!parametros.success || !instantanea.success) {
      return fallar(fila);
    }
    const oferta = fila.ofertaId === null ? null : await repositorio.leerOferta(fila.ofertaId);
    if (!oferta || oferta.estado !== instantanea.data.estado) {
      await resolver(fila, "obsoleta", "la oferta cambio o ya no existe");
      return OBSOLETA;
    }
    let aplicado: boolean;
    try {
      aplicado = await repositorio.cambiarEstado(oferta.id, parametros.data.estado);
    } catch {
      aplicado = false;
    }
    if (!aplicado) {
      return fallar(fila);
    }
    const resultado = `estado de ${oferta.estado} a ${parametros.data.estado}`;
    await resolver(fila, "ejecutada", resultado, { estado: oferta.estado });
    return { estado: 200, cuerpo: { id: String(fila.id), estado: "ejecutada", resultado } };
  }

  async function cancelar(id: number, sesionId: string): Promise<RespuestaAccion> {
    const fila = await repositorio.transicionarPropuesta({ id, sesionId, a: "cancelada" });
    if (!fila) {
      return diagnosticar(id, sesionId);
    }
    registrar(fila, "cancelada");
    return { estado: 200, cuerpo: { id: String(fila.id), estado: "cancelada" } };
  }

  return { proponerCambioEstado, confirmar, cancelar, tarjeta: componerTarjeta };
}
