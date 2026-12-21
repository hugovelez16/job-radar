// Siembra de empresas desde el perfil: las semillas las puso el propietario, asi que un ATS
// conocido con conector entra ya aprobado. Las filas existentes no se modifican, salvo que no
// tengan ATS: entonces se les completa ats, ats_slug y url_empleo desde la semilla.

import { z } from "zod";
import { normalizarNombre, slugsCandidatos } from "./discovery/normalizar.js";
import { describirError } from "./incidencias/paquete.js";
import { secretosDeEntorno } from "./incidencias/sanear.js";

export interface SemillaPerfil {
  nombre: string;
  ats: string | null;
  atsSlug: string | null;
  urlEmpleo: string | null;
}

export interface EmpresaSemillaNueva {
  nombre: string;
  estado: "aprobada" | "candidata";
  ats: string | null;
  atsSlug: string | null;
  urlEmpleo: string | null;
}

export interface EmpresaSinAts {
  id: number;
  nombre: string;
  estado: string;
}

export interface DatosCompletarAts {
  ats: string;
  atsSlug: string;
  urlEmpleo: string | null;
  estado: "aprobada" | null;
}

export interface RepositorioSemillas {
  listarNombresEmpresas(): Promise<string[]>;
  listarEmpresasSinAts(): Promise<EmpresaSinAts[]>;
  // Devuelve false si no habia nada que completar o hay conflicto ats + slug.
  completarAts(id: number, datos: DatosCompletarAts): Promise<boolean>;
  // Devuelve false si ya existia (conflicto ats + slug).
  insertarEmpresa(empresa: EmpresaSemillaNueva): Promise<boolean>;
}

export interface AtsSondeado {
  ats: string;
  slug: string;
  urlEmpleo: string;
}

export interface LoggerSemillas {
  info(mensaje: string): void;
  warn(mensaje: string): void;
  error(mensaje: string): void;
}

export interface ResumenSiembra {
  existentes: number;
  aprobadas: number;
  candidatas: number;
  candidatasConAts: number;
  completadas: number;
  avisos: number;
  errores: number;
}

export interface OpcionesSembrar {
  semillas: readonly SemillaPerfil[];
  repositorio: RepositorioSemillas;
  atsConConector: ReadonlySet<string>;
  sondear: (slugs: readonly string[]) => Promise<AtsSondeado | null>;
  log?: LoggerSemillas;
  // Valores a ocultar en los errores impresos. Por defecto, los del entorno del proceso.
  secretos?: readonly string[];
}

const logPorDefecto: LoggerSemillas = {
  info: (mensaje) => console.log(mensaje),
  warn: (mensaje) => console.warn(mensaje),
  error: (mensaje) => console.error(mensaje),
};

const textoNoVacio = z.string().trim().min(1);

const PATRON_SLUG = /^[A-Za-z0-9_./-]+$/;

function esUrlHttps(texto: string): boolean {
  try {
    return new URL(texto).protocol === "https:";
  } catch {
    return false;
  }
}

const entradaTextoSchema = textoNoVacio.transform(
  (nombre): SemillaPerfil => ({ nombre, ats: null, atsSlug: null, urlEmpleo: null }),
);

const entradaObjetoSchema = z
  .object({
    nombre: textoNoVacio,
    ats: textoNoVacio.nullish(),
    ats_slug: textoNoVacio
      .refine((s) => PATRON_SLUG.test(s), { message: "ats_slug con caracteres no permitidos" })
      .nullish(),
    url_empleo: textoNoVacio
      .refine(esUrlHttps, { message: "url_empleo debe ser una URL https" })
      .nullish(),
  })
  .refine((e) => (e.ats == null) === (e.ats_slug == null), {
    message: "ats y ats_slug van juntos",
  })
  .transform(
    (e): SemillaPerfil => ({
      nombre: e.nombre,
      ats: e.ats ?? null,
      atsSlug: e.ats_slug ?? null,
      urlEmpleo: e.url_empleo ?? null,
    }),
  );

function nombreDeEntrada(entrada: unknown): string | null {
  if (typeof entrada === "string") {
    return entrada.trim() === "" ? null : entrada.trim();
  }
  if (typeof entrada === "object" && entrada !== null) {
    const nombre = (entrada as Record<string, unknown>).nombre;
    if (typeof nombre === "string" && nombre.trim() !== "") {
      return nombre.trim();
    }
  }
  return null;
}

/**
 * Lee la seccion `empresas_semilla` del perfil. Las entradas invalidas se omiten con un
 * aviso; sin seccion o si no es una lista, devuelve una lista vacia.
 */
export function leerSemillas(
  perfil: unknown,
  log: Pick<LoggerSemillas, "warn"> = logPorDefecto,
): SemillaPerfil[] {
  if (typeof perfil !== "object" || perfil === null) {
    return [];
  }
  const seccion = (perfil as Record<string, unknown>).empresas_semilla;
  if (!Array.isArray(seccion)) {
    return [];
  }

  const semillas: SemillaPerfil[] = [];
  seccion.forEach((entrada: unknown, indice: number) => {
    const resultado =
      typeof entrada === "string"
        ? entradaTextoSchema.safeParse(entrada)
        : entradaObjetoSchema.safeParse(entrada);
    if (resultado.success) {
      semillas.push(resultado.data);
    } else {
      const nombre = nombreDeEntrada(entrada);
      const causa = resultado.error.issues[0]?.message ?? "entrada no valida";
      const etiqueta = nombre === null ? `Semilla ${indice + 1}` : `Semilla ${indice + 1} "${nombre}"`;
      log.warn(`[WARNING] ${etiqueta} omitida en empresas_semilla: ${causa}`);
    }
  });
  return semillas;
}

/**
 * Inserta las semillas que aun no existen (por nombre normalizado). Es idempotente y
 * un fallo en una semilla no impide procesar las demas.
 */
export async function sembrarEmpresas(opciones: OpcionesSembrar): Promise<ResumenSiembra> {
  const { semillas, repositorio, atsConConector, sondear } = opciones;
  const log = opciones.log ?? logPorDefecto;
  const secretos = opciones.secretos ?? secretosDeEntorno(process.env);
  const resumen: ResumenSiembra = {
    existentes: 0,
    aprobadas: 0,
    candidatas: 0,
    candidatasConAts: 0,
    completadas: 0,
    avisos: 0,
    errores: 0,
  };

  if (semillas.length === 0) {
    return resumen;
  }

  const conocidos = new Set((await repositorio.listarNombresEmpresas()).map(normalizarNombre));

  // Se carga una sola vez, y solo cuando una semilla con ATS ya existe por nombre.
  let sinAts: Map<string, EmpresaSinAts> | null = null;
  const cargarSinAts = async (): Promise<Map<string, EmpresaSinAts>> => {
    if (sinAts === null) {
      sinAts = new Map();
      for (const fila of await repositorio.listarEmpresasSinAts()) {
        const claveFila = normalizarNombre(fila.nombre);
        if (!sinAts.has(claveFila)) {
          sinAts.set(claveFila, fila);
        }
      }
    }
    return sinAts;
  };

  for (const semilla of semillas) {
    const clave = normalizarNombre(semilla.nombre);
    if (clave === "") {
      log.warn(`[WARNING] Semilla "${semilla.nombre}" omitida: el nombre no tiene texto util`);
      resumen.avisos++;
      continue;
    }
    if (conocidos.has(clave)) {
      if (semilla.ats === null || semilla.atsSlug === null) {
        resumen.existentes++;
        continue;
      }
      try {
        const pendientes = await cargarSinAts();
        const pendiente = pendientes.get(clave);
        if (pendiente === undefined) {
          resumen.existentes++;
          continue;
        }
        // Cada fila se completa una sola vez aunque haya semillas repetidas.
        pendientes.delete(clave);
        const aprobar = atsConConector.has(semilla.ats) && pendiente.estado === "candidata";
        const completada = await repositorio.completarAts(pendiente.id, {
          ats: semilla.ats,
          atsSlug: semilla.atsSlug,
          urlEmpleo: semilla.urlEmpleo,
          estado: aprobar ? "aprobada" : null,
        });
        if (completada) {
          resumen.completadas++;
        } else {
          log.warn(
            `[WARNING] Semilla "${semilla.nombre}": no se pudo completar el ATS (conflicto ats + slug o fila ya completada)`,
          );
          resumen.avisos++;
          resumen.existentes++;
        }
      } catch (error) {
        log.error(
          `[ERROR] Semilla "${semilla.nombre}" no procesada: ${describirError(error, secretos)}`,
        );
        resumen.errores++;
      }
      continue;
    }
    conocidos.add(clave);

    try {
      let empresa: EmpresaSemillaNueva;
      if (semilla.ats !== null && semilla.atsSlug !== null) {
        const conConector = atsConConector.has(semilla.ats);
        empresa = {
          nombre: semilla.nombre,
          estado: conConector ? "aprobada" : "candidata",
          ats: semilla.ats,
          atsSlug: semilla.atsSlug,
          urlEmpleo: semilla.urlEmpleo,
        };
        if (!conConector) {
          log.warn(
            `[WARNING] Semilla "${semilla.nombre}": ATS "${semilla.ats}" sin conector, queda como candidata`,
          );
          resumen.avisos++;
        }
      } else {
        const slugs = slugsCandidatos(semilla.nombre);
        const encontrado = slugs.length > 0 ? await sondear(slugs) : null;
        if (encontrado !== null) {
          empresa = {
            nombre: semilla.nombre,
            estado: "candidata",
            ats: encontrado.ats,
            atsSlug: encontrado.slug,
            urlEmpleo: encontrado.urlEmpleo,
          };
        } else {
          empresa = {
            nombre: semilla.nombre,
            estado: "candidata",
            ats: null,
            atsSlug: null,
            urlEmpleo: semilla.urlEmpleo,
          };
          log.warn(
            `[WARNING] Semilla "${semilla.nombre}": no se encontro ATS, queda como candidata sin ATS`,
          );
          resumen.avisos++;
        }
      }

      const insertada = await repositorio.insertarEmpresa(empresa);
      if (!insertada) {
        resumen.existentes++;
      } else if (empresa.estado === "aprobada") {
        resumen.aprobadas++;
      } else {
        resumen.candidatas++;
        if (empresa.ats !== null) {
          resumen.candidatasConAts++;
        }
      }
    } catch (error) {
      log.error(
        `[ERROR] Semilla "${semilla.nombre}" no procesada: ${describirError(error, secretos)}`,
      );
      resumen.errores++;
    }
  }

  log.info(
    `[INFO] Siembra de empresas: ${resumen.aprobadas} aprobadas, ${resumen.candidatas} candidatas ` +
      `(${resumen.candidatasConAts} con ATS), ${resumen.completadas} completadas, ` +
      `${resumen.existentes} existentes, ` +
      `${resumen.avisos} avisos, ${resumen.errores} errores`,
  );
  return resumen;
}
