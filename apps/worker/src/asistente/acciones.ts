import {
  ESTADOS_ASISTENTE,
  type AsistenteAccion,
  type CaducidadPropuestaAsistente,
  type ConsultaPropuestaPendiente,
  type DatosPropuestaAsistente,
  type DatosReemplazoPuntuacion,
  type EstadoAsistente,
  type OfertaParaRecalculo,
  type ResolucionAccionAsistente,
  type TransicionPropuestaAsistente,
  type ValoresPuntuacion,
} from "@job-radar/db";
import { z } from "zod";
import { esRechazada, motivoDePuntuacion } from "../run.js";
import type { ResultadoPuntuacion } from "../scoring/claude.js";

// Gestor de acciones del asistente (ADR-0006, puntos 4 y 8). Todo se inyecta para probarlo sin base
// de datos. El modelo solo propone; ejecutar, cancelar y caducar lo decide el worker contra la fila
// guardada, nunca contra lo que llegue en la peticion ni lo que diga el modelo.

export const MAX_PROPUESTAS_PENDIENTES = 5;

const SUFIJO_RECHAZADA = "; el agente la rechazaria, el estado no cambia";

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
  leerOfertaRecalculo(id: number): Promise<(OfertaParaRecalculo & { puntuacion: number | null }) | null>;
  reemplazarPuntuacion(
    datos: Omit<DatosReemplazoPuntuacion, "ahora">,
  ): Promise<{ anterior: ValoresPuntuacion; resultado: string } | null>;
  devolverAPropuesta(id: number): Promise<AsistenteAccion | null>;
}

// Recalculo de la puntuacion: el tope diario (sin reserva) y el puntuador de scoring/claude.ts.
export interface RecalculoAcciones {
  disponible(): boolean;
  puntuar(oferta: OfertaParaRecalculo): Promise<ResultadoPuntuacion>;
}

export interface DepsGestorAcciones {
  repositorio: RepositorioAcciones;
  recalculo?: RecalculoAcciones;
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

export interface DatosProponerRecalculo {
  sesionId: string;
  mensajeId: number;
  ofertaId: number;
  motivo: string;
}

export interface GestorAcciones {
  proponerCambioEstado(datos: DatosProponerCambioEstado): Promise<ResultadoPropuesta>;
  proponerRecalculo(datos: DatosProponerRecalculo): Promise<ResultadoPropuesta>;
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
const esquemaParametrosRecalculo = z.strictObject({});
const esquemaInstantaneaRecalculo = z.object({ empresa: z.string(), puntuacion: z.number() });

const NO_ENCONTRADA: RespuestaAccion = { estado: 404, cuerpo: { error: "accion_no_encontrada" } };
const CADUCADA: RespuestaAccion = { estado: 410, cuerpo: { error: "caducada" } };
const FALLIDA: RespuestaAccion = { estado: 502, cuerpo: { error: "fallida" } };
const OBSOLETA: RespuestaAccion = { estado: 409, cuerpo: { error: "obsoleta" } };
const TOPE_GLOBAL: RespuestaAccion = { estado: 429, cuerpo: { error: "tope_global" } };

// La tarjeta se compone solo con datos de la fila (titulo copiado, empresa y estado de la
// instantanea, estado destino de los parametros): nunca con el motivo ni con texto del modelo.
export function componerTarjeta(accion: DatosTarjeta): string {
  const oferta = accion.ofertaId === null ? "" : `#${String(accion.ofertaId)} `;
  if (accion.tipo === "recalcular_puntuacion") {
    const instantanea = esquemaInstantaneaRecalculo.safeParse(accion.estadoActual);
    const empresa = instantanea.success ? instantanea.data.empresa : "empresa desconocida";
    const actual = instantanea.success ? String(instantanea.data.puntuacion) : "desconocida";
    return `Recalcular la puntuacion de la oferta ${oferta}${accion.ofertaTitulo} (${empresa}), hoy ${actual}`;
  }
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
  const { repositorio, recalculo } = deps;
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

  // Solo registra la propuesta: no puntua ni cambia nada hasta que el propietario confirma.
  async function proponerRecalculo(datos: DatosProponerRecalculo): Promise<ResultadoPropuesta> {
    const oferta = await repositorio.leerOfertaRecalculo(datos.ofertaId);
    if (!oferta) {
      return { ok: false, error: "la oferta no existe" };
    }
    if (oferta.puntuacion === null) {
      return { ok: false, error: "la oferta no tiene puntuacion" };
    }
    if (
      await repositorio.existePropuestaPendiente({
        sesionId: datos.sesionId,
        ofertaId: datos.ofertaId,
        tipo: "recalcular_puntuacion",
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
      tipo: "recalcular_puntuacion",
      ofertaId: oferta.id,
      ofertaTitulo: oferta.titulo,
      parametros: {},
      estadoActual: { puntuacion: oferta.puntuacion, empresa: oferta.empresa },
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

  async function fallar(fila: AsistenteAccion, resultado = "no se pudo aplicar el cambio"): Promise<RespuestaAccion> {
    await resolver(fila, "fallida", resultado);
    return FALLIDA;
  }

  // Aviso sin detalle del error ni texto de la oferta: solo la causa y el id.
  function fallarRecalculo(fila: AsistenteAccion, causa: string, resultado: string): Promise<RespuestaAccion> {
    const oferta = fila.ofertaId === null ? "desconocida" : String(fila.ofertaId);
    log(`[WARNING] Asistente: recalculo fallido oferta=${oferta} causa=${causa}`);
    return fallar(fila, resultado);
  }

  // Si el tope diario ya no da para una llamada, la propuesta vuelve a pendiente hasta caducar.
  async function confirmarRecalculo(fila: AsistenteAccion): Promise<RespuestaAccion> {
    const parametros = esquemaParametrosRecalculo.safeParse(fila.parametros);
    if (!parametros.success || recalculo === undefined || fila.ofertaId === null) {
      return fallar(fila, "no se pudo recalcular la puntuacion");
    }
    let oferta: Awaited<ReturnType<RepositorioAcciones["leerOfertaRecalculo"]>>;
    try {
      oferta = await repositorio.leerOfertaRecalculo(fila.ofertaId);
    } catch {
      return fallarRecalculo(fila, "excepcion", "no se pudo leer la oferta");
    }
    if (!oferta || oferta.puntuacion === null) {
      await resolver(fila, "obsoleta", "la oferta cambio o ya no existe");
      return OBSOLETA;
    }

    let resultadoPuntuar: ResultadoPuntuacion;
    try {
      resultadoPuntuar = await recalculo.puntuar(oferta);
    } catch {
      return fallarRecalculo(fila, "excepcion", "el puntuador no pudo recalcular");
    }
    if (resultadoPuntuar.estado === "sin_puntuar") {
      if (resultadoPuntuar.razon === "tope_diario") {
        await repositorio.devolverAPropuesta(fila.id);
        return TOPE_GLOBAL;
      }
      return fallarRecalculo(fila, resultadoPuntuar.razon, "el puntuador no pudo recalcular");
    }

    const puntuada = resultadoPuntuar;
    const rechazada = esRechazada(puntuada);
    let reemplazo: { anterior: ValoresPuntuacion; resultado: string } | null;
    try {
      reemplazo = await repositorio.reemplazarPuntuacion({
        ofertaId: oferta.id,
        accionId: fila.id,
        nueva: {
          puntuacion: puntuada.puntuacion,
          motivo: motivoDePuntuacion(puntuada),
          modelo: puntuada.modelo,
          desglose: puntuada.desglose,
          resumen: puntuada.resumen,
        },
        resultado: (anterior) =>
          `puntuacion de ${anterior.puntuacion} a ${puntuada.puntuacion}${rechazada ? SUFIJO_RECHAZADA : ""}`,
      });
    } catch {
      reemplazo = null;
    }
    if (!reemplazo) {
      return fallarRecalculo(fila, "guardado", "no se pudo guardar la puntuacion recalculada");
    }

    // La consulta ya dejo la accion en 'ejecutada'; no se llama a resolverAccion.
    registrar(fila, "ejecutada");
    return { estado: 200, cuerpo: { id: String(fila.id), estado: "ejecutada", resultado: reemplazo.resultado } };
  }

  async function confirmarCambioEstado(fila: AsistenteAccion): Promise<RespuestaAccion> {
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

  async function confirmar(id: number, sesionId: string): Promise<RespuestaAccion> {
    // Con el tope diario agotado no se transiciona: la propuesta de recalculo queda pendiente.
    const previa = await repositorio.obtenerAccion(id);
    if (
      previa !== null &&
      previa.sesionId === sesionId &&
      previa.tipo === "recalcular_puntuacion" &&
      previa.estado === "propuesta" &&
      previa.caducaEn.getTime() > ahora().getTime() &&
      recalculo !== undefined &&
      !recalculo.disponible()
    ) {
      return TOPE_GLOBAL;
    }

    const fila = await repositorio.transicionarPropuesta({ id, sesionId, a: "confirmada" });
    if (!fila) {
      return diagnosticar(id, sesionId);
    }
    if (fila.tipo === "recalcular_puntuacion") {
      return confirmarRecalculo(fila);
    }
    if (fila.tipo !== "cambiar_estado") {
      return fallar(fila);
    }
    return confirmarCambioEstado(fila);
  }

  async function cancelar(id: number, sesionId: string): Promise<RespuestaAccion> {
    const fila = await repositorio.transicionarPropuesta({ id, sesionId, a: "cancelada" });
    if (!fila) {
      return diagnosticar(id, sesionId);
    }
    registrar(fila, "cancelada");
    return { estado: 200, cuerpo: { id: String(fila.id), estado: "cancelada" } };
  }

  return { proponerCambioEstado, proponerRecalculo, confirmar, cancelar, tarjeta: componerTarjeta };
}
