import type { ResultadoBusqueda } from "./himalayas.js";
import { normalizarNombre, slugsCandidatos } from "./normalizar.js";
import type { AtsEncontrado } from "./sondear-ats.js";
import { describirError } from "../incidencias/paquete.js";
import { secretosDeEntorno } from "../incidencias/sanear.js";

export interface CandidataNueva {
  nombre: string;
  ats: string | null;
  atsSlug: string | null;
  urlEmpleo: string;
}

export interface RepositorioDescubrimiento {
  listarNombresEmpresas(): Promise<string[]>;
  insertarCandidata(empresa: CandidataNueva): Promise<boolean>; // false si ya existia
}

interface Logger {
  info(m: string): void;
  warn(m: string): void;
  error(m: string): void;
}

export interface DependenciasDescubrimiento {
  terminos: readonly string[];
  buscar: (terminos: readonly string[]) => Promise<ResultadoBusqueda>;
  sondear: (slugs: readonly string[]) => Promise<AtsEncontrado | null>;
  repositorio: RepositorioDescubrimiento;
  maxNuevas?: number;
  logger?: Logger;
  // Valores a ocultar en los errores impresos. Por defecto, los del entorno del proceso.
  secretos?: readonly string[];
  // Al abortar (apagado del worker) no se busca, sondea ni inserta nada mas.
  senal?: AbortSignal;
}

export interface ResumenDescubrimiento {
  encontradas: number;
  nuevas: number;
  conAts: number;
  omitidas: number;
  errores: number;
}

const loggerPorDefecto: Logger = {
  info: (m) => console.log(`[INFO] ${m}`),
  warn: (m) => console.warn(`[WARNING] ${m}`),
  error: (m) => console.error(`[ERROR] ${m}`),
};

/** Busca empresas nuevas, detecta su ATS y las inserta como candidatas. */
export async function descubrirEmpresas(
  deps: DependenciasDescubrimiento,
): Promise<ResumenDescubrimiento> {
  const logger = deps.logger ?? loggerPorDefecto;
  const secretos = deps.secretos ?? secretosDeEntorno(process.env);
  const maxNuevas = deps.maxNuevas ?? 30;
  const resumen: ResumenDescubrimiento = {
    encontradas: 0,
    nuevas: 0,
    conAts: 0,
    omitidas: 0,
    errores: 0,
  };

  const interrumpido = (): boolean => deps.senal?.aborted === true;
  if (interrumpido()) {
    return resumen;
  }

  if (deps.terminos.length === 0) {
    logger.warn("Descubrimiento sin terminos de busqueda: no se hace nada");
    return resumen;
  }

  const busqueda = await deps.buscar(deps.terminos);
  resumen.encontradas = busqueda.empresas.length;
  for (const fallo of busqueda.errores) {
    logger.warn(`Busqueda fallida para "${fallo.termino}": ${fallo.mensaje}`);
    resumen.errores++;
  }

  const conocidas = new Set(
    (await deps.repositorio.listarNombresEmpresas()).map(normalizarNombre),
  );
  const pendientes = [];
  for (const empresa of busqueda.empresas) {
    const clave = normalizarNombre(empresa.nombre);
    if (clave === "" || conocidas.has(clave)) {
      resumen.omitidas++;
      continue;
    }
    conocidas.add(clave);
    pendientes.push(empresa);
  }

  const procesar = pendientes.slice(0, maxNuevas);
  const sobrantes = pendientes.length - procesar.length;
  if (sobrantes > 0) {
    resumen.omitidas += sobrantes;
    logger.info(`Limite de ${maxNuevas} empresas nuevas por ejecucion: ${sobrantes} quedan para otra`);
  }

  for (const empresa of procesar) {
    if (interrumpido()) {
      break;
    }
    try {
      const ats = await deps.sondear(slugsCandidatos(empresa.nombre, empresa.slugFuente));
      // Un sondeo cortado no prueba que la empresa carezca de ATS: no se inserta.
      if (interrumpido()) {
        break;
      }
      const candidata: CandidataNueva = ats
        ? { nombre: empresa.nombre, ats: ats.ats, atsSlug: ats.slug, urlEmpleo: ats.urlEmpleo }
        : { nombre: empresa.nombre, ats: null, atsSlug: null, urlEmpleo: empresa.urlFuente };
      if (await deps.repositorio.insertarCandidata(candidata)) {
        resumen.nuevas++;
        if (ats) {
          resumen.conAts++;
        }
      } else {
        resumen.omitidas++;
      }
    } catch (error) {
      if (interrumpido()) {
        break;
      }
      logger.error(
        `No se pudo procesar la empresa "${empresa.nombre}": ${describirError(error, secretos)}`,
      );
      resumen.errores++;
    }
  }

  logger.info(
    `Descubrimiento: ${resumen.encontradas} encontradas, ${resumen.nuevas} nuevas (${resumen.conAts} con ATS), ${resumen.omitidas} omitidas, ${resumen.errores} errores`,
  );
  return resumen;
}
