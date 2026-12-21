import type { DesglosePuntuacion, DetalleOferta } from "@job-radar/db";
import type { Perfil } from "../scoring/perfil.js";
import type { GestorAcciones } from "./acciones.js";
import { envolver } from "./delimitador.js";
import {
  buscarOfertasSchema,
  contarOfertasSchema,
  proponerCambioEstadoSchema,
  proponerRecalculoSchema,
  verOfertaSchema,
  verPerfilSchema,
  verPuntuacionSchema,
  DEFINICIONES_HERRAMIENTAS,
} from "./definiciones.js";
import {
  HERRAMIENTAS_ASISTENTE,
  MAX_CARACTERES_DESCRIPCION,
  MAX_CARACTERES_RESPUESTA_HERRAMIENTA,
  type NombreHerramienta,
  type ResultadoHerramienta,
} from "./tipos.js";

// Herramientas de lectura del asistente (ADR-0006, puntos 2 y 3). El worker valida el nombre contra
// la lista cerrada y los argumentos contra el esquema; el modelo nunca decide que se ejecuta.

export interface FiltrosBusqueda {
  texto?: string;
  estado?: string;
  puntuacionMin?: number;
  puntuacionMax?: number;
  modalidad?: "remoto" | "hibrido" | "presencial";
  desde?: Date;
  orden: "puntuacion" | "fecha";
  limite: number;
}

export interface FilaBusqueda {
  id: number;
  titulo: string;
  empresa: string;
  ubicacion: string | null;
  modalidad: string;
  estado: string;
  puntuacion: number | null;
  vistaPrimeraVez: Date;
}

export interface PuntuacionLectura {
  puntuacion: number;
  motivo: string | null;
  modelo: string | null;
  creadaEn: Date;
  desglose: DesglosePuntuacion | null;
  resumen: string | null;
}

export interface LecturasAsistente {
  buscarOfertas(f: FiltrosBusqueda): Promise<FilaBusqueda[]>;
  obtenerDetalle(id: number): Promise<DetalleOferta | null>;
  obtenerPuntuacion(
    id: number,
  ): Promise<{ existeOferta: boolean; puntuacion: PuntuacionLectura | null }>;
  contarOfertas(f: {
    agruparPor: "estado" | "modalidad" | "rango_puntuacion";
    desde?: Date;
  }): Promise<{ grupo: string; total: number }[]>;
  perfilBusqueda(): Record<string, unknown>;
}

// Contexto de un mensaje para las herramientas de propuesta: las filas que cree el gestor quedan
// ligadas a la sesion y al mensaje del asistente en curso.
export interface ContextoPropuestas {
  sesionId: string;
  mensajeId: number;
  gestor: Pick<GestorAcciones, "proponerCambioEstado" | "proponerRecalculo">;
}

export interface DepsHerramientas {
  lecturas: LecturasAsistente;
  delimitador: string;
  propuestas?: ContextoPropuestas;
}

const SUFIJO_RECORTE = "\n[respuesta recortada]";

class ErrorHerramienta extends Error {}

function recortar(texto: string): string {
  if (texto.length <= MAX_CARACTERES_RESPUESTA_HERRAMIENTA) {
    return texto;
  }
  return texto.slice(0, MAX_CARACTERES_RESPUESTA_HERRAMIENTA - SUFIJO_RECORTE.length) + SUFIJO_RECORTE;
}

function aFecha(valor: string | undefined): Date | undefined {
  return valor === undefined ? undefined : new Date(valor);
}

function envolverNulo(campo: string, valor: string | null, d: string): string | null {
  return valor === null ? null : envolver(campo, valor, d);
}

async function ejecutarInterna(
  nombre: NombreHerramienta,
  argumentos: unknown,
  { lecturas, delimitador: d, propuestas }: DepsHerramientas,
): Promise<unknown> {
  switch (nombre) {
    case "proponer_cambio_estado": {
      if (!propuestas) {
        throw new ErrorHerramienta("las propuestas no estan disponibles");
      }
      const a = proponerCambioEstadoSchema.parse(argumentos);
      // Sin delimitador: la respuesta solo lleva un id numerico, no texto de terceros.
      const r = await propuestas.gestor.proponerCambioEstado({
        sesionId: propuestas.sesionId,
        mensajeId: propuestas.mensajeId,
        ofertaId: a.oferta_id,
        estado: a.estado,
        motivo: a.motivo,
      });
      if (!r.ok) {
        throw new ErrorHerramienta(r.error);
      }
      return { propuestaId: r.propuestaId };
    }
    case "proponer_recalculo": {
      if (!propuestas) {
        throw new ErrorHerramienta("las propuestas no estan disponibles");
      }
      const a = proponerRecalculoSchema.parse(argumentos);
      // Sin delimitador: la respuesta solo lleva un id numerico, no texto de terceros.
      const r = await propuestas.gestor.proponerRecalculo({
        sesionId: propuestas.sesionId,
        mensajeId: propuestas.mensajeId,
        ofertaId: a.oferta_id,
        motivo: a.motivo,
      });
      if (!r.ok) {
        throw new ErrorHerramienta(r.error);
      }
      return { propuestaId: r.propuestaId };
    }
    case "buscar_ofertas": {
      const a = buscarOfertasSchema.parse(argumentos);
      const filtros: FiltrosBusqueda = { orden: a.orden, limite: a.limite };
      if (a.texto !== undefined) filtros.texto = a.texto;
      if (a.estado !== undefined) filtros.estado = a.estado;
      if (a.puntuacion_min !== undefined) filtros.puntuacionMin = a.puntuacion_min;
      if (a.puntuacion_max !== undefined) filtros.puntuacionMax = a.puntuacion_max;
      if (a.modalidad !== undefined) filtros.modalidad = a.modalidad;
      const desde = aFecha(a.desde);
      if (desde) filtros.desde = desde;
      const filas = await lecturas.buscarOfertas(filtros);
      return filas.map((f) => ({
        id: f.id,
        titulo: envolver("titulo", f.titulo, d),
        empresa: envolver("empresa", f.empresa, d),
        ubicacion: envolverNulo("ubicacion", f.ubicacion, d),
        modalidad: f.modalidad,
        estado: f.estado,
        puntuacion: f.puntuacion,
        vistaPrimeraVez: f.vistaPrimeraVez,
      }));
    }
    case "ver_oferta": {
      const a = verOfertaSchema.parse(argumentos);
      const o = await lecturas.obtenerDetalle(a.id);
      if (!o) {
        throw new ErrorHerramienta("la oferta no existe");
      }
      return {
        id: o.id,
        titulo: envolver("titulo", o.titulo, d),
        empresa: envolver("empresa", o.empresa, d),
        ubicacion: envolverNulo("ubicacion", o.ubicacion, d),
        modalidad: o.modalidad,
        estado: o.estado,
        notas: o.notas,
        resumen: envolverNulo("resumen", o.resumen, d),
        descripcion: envolver("descripcion", o.texto.slice(0, MAX_CARACTERES_DESCRIPCION), d),
      };
    }
    case "ver_puntuacion": {
      const a = verPuntuacionSchema.parse(argumentos);
      const r = await lecturas.obtenerPuntuacion(a.id);
      if (!r.existeOferta) {
        throw new ErrorHerramienta("la oferta no existe");
      }
      const p = r.puntuacion;
      if (!p) {
        return { puntuacion: null, nota: "la oferta no tiene puntuacion" };
      }
      const base = {
        puntuacion: p.puntuacion,
        motivo: envolverNulo("motivo", p.motivo, d),
        modelo: p.modelo,
        creadaEn: p.creadaEn,
        desglose: p.desglose,
      };
      return p.desglose
        ? base
        : { ...base, desglose: null, nota: "puntuacion anterior al baremo: sin desglose" };
    }
    case "contar_ofertas": {
      const a = contarOfertasSchema.parse(argumentos);
      const f: { agruparPor: typeof a.agrupar_por; desde?: Date } = { agruparPor: a.agrupar_por };
      const desde = aFecha(a.desde);
      if (desde) f.desde = desde;
      const grupos = await lecturas.contarOfertas(f);
      return {
        agrupar_por: a.agrupar_por,
        grupos: grupos.map((g) => ({ grupo: g.grupo, total: g.total })),
      };
    }
    case "ver_perfil": {
      verPerfilSchema.parse(argumentos);
      return lecturas.perfilBusqueda();
    }
  }
}

function mensajeZod(error: { issues: { path: PropertyKey[]; message: string }[] }): string {
  const i = error.issues[0];
  if (!i) {
    return "argumentos no validos";
  }
  const ruta = i.path.map(String).join(".");
  return `argumentos no validos: ${ruta ? `${ruta}: ` : ""}${i.message}`.slice(0, 200);
}

export async function ejecutarHerramienta(
  nombre: string,
  argumentos: unknown,
  deps: DepsHerramientas,
): Promise<ResultadoHerramienta> {
  const conocida = HERRAMIENTAS_ASISTENTE.find((h) => h === nombre);
  if (!conocida) {
    return { ok: false, error: "herramienta desconocida" };
  }
  // Valida antes de tocar `lecturas`.
  const definicion = DEFINICIONES_HERRAMIENTAS.find((x) => x.nombre === conocida);
  const validacion = definicion?.esquema.safeParse(argumentos);
  if (!validacion || !validacion.success) {
    return {
      ok: false,
      error: validacion ? mensajeZod(validacion.error) : "herramienta desconocida",
    };
  }
  try {
    const resultado = await ejecutarInterna(conocida, argumentos, deps);
    return { ok: true, texto: recortar(JSON.stringify(resultado)) };
  } catch (error) {
    if (error instanceof ErrorHerramienta) {
      return { ok: false, error: error.message };
    }
    return { ok: false, error: "error interno al consultar" };
  }
}

const SECCIONES_PERFIL = [
  "ubicacion",
  "contrato",
  "sueldo",
  "prioridad_principal",
  "puestos",
  "ambitos_que_suben_puntuacion",
  "ambitos_neutros",
  "descartes",
  "experiencia_pedida",
  "tipos_de_empresa",
  "baremo",
] as const;

// Solo las secciones que lista ADR-0006: nunca el candidato, las candidaturas, los avisos ni las
// empresas semilla.
export function seleccionarPerfilBusqueda(perfil: Perfil): Record<string, unknown> {
  const origen = perfil as Record<string, unknown>;
  const salida: Record<string, unknown> = {};
  for (const clave of SECCIONES_PERFIL) {
    if (Object.hasOwn(origen, clave) && origen[clave] !== undefined) {
      salida[clave] = origen[clave];
    }
  }
  return salida;
}
