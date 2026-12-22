import {
  ERROR_EJECUCION_INTERRUMPIDA,
  type DatosExtraccion,
  type DesglosePuntuacion,
  type MetadatosExtraccion,
  type OfertaParaRecalculo,
  type ResultadoFalloExtraccion,
} from "@job-radar/db";
import type { Ats, OfertaNormalizada } from "./connectors/types.js";
import { puntuarLote, type OpcionesPuntuacion, type ResultadoPuntuacion } from "./scoring/claude.js";
import { VERSION_EXTRACCION, type DatosExtraidos } from "./scoring/extraccion.js";
import type { Perfil } from "./scoring/perfil.js";
import { repartirPorEmpresa } from "./scoring/reparto.js";
import { MOTIVO_CRIBADO, type FuncionCribar } from "./scoring/cribado.js";
import { evaluarFiltroPrevio } from "./scoring/reglas.js";
import { describirError, sanearDetalle } from "./incidencias/paquete.js";
import { secretosDeEntorno } from "./incidencias/sanear.js";

const PAUSA_POR_DEFECTO_MS = 5000;
const DIAS_CERO_OFERTAS_POR_DEFECTO = 3;
const DIAS_PENDIENTES_POR_DEFECTO = 7;
const DIA_MS = 24 * 60 * 60 * 1000;

export interface EmpresaAprobada {
  id: number;
  nombre: string;
  ats: string | null;
  atsSlug: string | null;
  creadaEn: Date;
}

export interface OfertaAGuardar {
  ats: string;
  atsSlug: string;
  idExterno: string;
  titulo: string;
  texto: string;
  ubicacion: string;
  url: string;
  sueldo?: string | undefined;
}

export interface ErrorEjecucion {
  empresaId: number;
  mensaje: string;
}

export type ResultadoPasada = "ok" | "parcial" | "error";

export interface PuntuacionAGuardar {
  puntuacion: number;
  motivo: string;
  modelo: string;
  desglose: DesglosePuntuacion | null;
  // Solo se incluye cuando el agente rechazo la oferta.
  rechazada?: boolean;
  // Solo se incluye cuando hay un valor (null si el modelo no dio un resumen valido).
  resumen?: string | null;
}

// Oferta activa con estado_extraccion 'pendiente', leida de la base de datos en una pasada
// anterior. La deduplicacion previa a Claude la hace guardarOferta: una oferta con
// creada=false no es candidata.
export interface PendientePuntuar {
  id: number;
  empresaId: number;
  ats: string;
  atsSlug: string;
  idExterno: string;
  titulo: string;
  texto: string;
  ubicacion: string | null;
  sueldo: string | null;
  url: string;
  // Ya supero el cribado previo: no se vuelve a cribar.
  cribada?: boolean;
}

export interface RepositorioPasada {
  listarEmpresasAprobadas(): Promise<EmpresaAprobada[]>;
  listarPendientesPuntuar(desde: Date): Promise<PendientePuntuar[]>;
  guardarOferta(
    empresaId: number,
    oferta: OfertaAGuardar,
    visto: Date,
  ): Promise<{ id: number; creada: boolean }>;
  guardarPuntuacion(ofertaId: number, puntuacion: PuntuacionAGuardar): Promise<{ creada: boolean }>;
  guardarExtraccion(
    ofertaId: number,
    datos: DatosExtraccion,
    metadatos: MetadatosExtraccion,
  ): Promise<void>;
  // Extraccion y descarte en una sola transaccion.
  guardarExtraccionYDescartar(
    ofertaId: number,
    datos: DatosExtraccion,
    metadatos: MetadatosExtraccion,
    motivo: string,
  ): Promise<void>;
  // Extraccion y puntuacion en una sola transaccion.
  guardarExtraccionYPuntuar(
    ofertaId: number,
    datos: DatosExtraccion,
    metadatos: MetadatosExtraccion,
    puntuacion: PuntuacionAGuardar,
  ): Promise<{ creada: boolean }>;
  descartarPrevio(ofertaId: number, motivo: string): Promise<void>;
  marcarCribadas(ofertaIds: number[]): Promise<void>;
  descartarPostExtraccion(ofertaId: number, motivo: string): Promise<void>;
  registrarFalloExtraccion(ofertaId: number): Promise<ResultadoFalloExtraccion>;
  marcarDesaparecidas(empresaId: number, visto: Date): Promise<number>;
  ultimaVistaOferta(empresaId: number): Promise<Date | null>;
  iniciarEjecucion(inicio: Date): Promise<number>;
  finalizarEjecucion(
    ejecucionId: number,
    fin: Date,
    resultado: ResultadoPasada,
    errores: ErrorEjecucion[],
  ): Promise<void>;
}

// Resultado de un conector que puede dejar ofertas fuera por fallos de detalle.
export interface ResultadoConector {
  ofertas: OfertaNormalizada[];
  omitidas: number;
}

export type Conector = (atsSlug: string) => Promise<OfertaNormalizada[] | ResultadoConector>;

export type FuncionPuntuarLote = (
  ofertas: OfertaNormalizada[],
  perfil: Perfil,
  opciones: OpcionesPuntuacion,
) => Promise<ResultadoPuntuacion[]>;

export interface DependenciasPuntuacion {
  perfil: Perfil;
  opciones: OpcionesPuntuacion;
  // Por defecto, la puntuacion real con claude -p.
  puntuarLote?: FuncionPuntuarLote;
  // Cribado previo por lotes con un modelo pequeno. Sin esta funcion no hay cribado.
  cribar?: FuncionCribar;
}

export interface Logger {
  info(mensaje: string): void;
  warn(mensaje: string): void;
  error(mensaje: string): void;
}

export interface DependenciasPasada {
  repositorio: RepositorioPasada;
  conectores: Partial<Record<string, Conector>>;
  sleep: (ms: number) => Promise<void>;
  ahora: () => Date;
  log?: Logger;
  pausaMs?: number;
  diasCeroOfertas?: number;
  // Ventana hacia atras, desde el inicio de la pasada, para reintentar ofertas sin puntuar.
  diasPendientes?: number;
  // Sin esta dependencia la pasada no puntua: las ofertas nuevas cuentan como sin puntuar.
  puntuacion?: DependenciasPuntuacion;
  // Valores a ocultar en los errores impresos o persistidos. Por defecto, los del entorno del proceso.
  secretos?: readonly string[];
  // Al abortar (apagado del worker) la pasada deja de consultar portales y de llamar a Claude,
  // guarda lo que ya tiene y se cierra como interrumpida.
  senal?: AbortSignal;
}

export interface ResumenPasada {
  ejecucionId: number;
  resultado: ResultadoPasada;
  empresas: number;
  ofertasNuevas: number;
  ofertasDesaparecidas: number;
  ofertasPuntuadas: number;
  // Subconjunto de ofertasPuntuadas que el agente marco como rechazadas.
  ofertasRechazadas: number;
  ofertasDescartadas: number;
  // Subconjunto de ofertasDescartadas que cayo en el filtro previo, sin llamada a Claude.
  ofertasDescartadasPrevio: number;
  // Ofertas cuya extraccion se guardo en esta pasada.
  ofertasExtraidas: number;
  // Ofertas que agotaron los intentos de extraccion y pasan a fallida.
  ofertasFallidas: number;
  ofertasSinPuntuar: number;
  // Pendientes de pasadas anteriores incluidas en la puntuacion, sin contar duplicadas de las nuevas.
  ofertasPendientes: number;
  errores: ErrorEjecucion[];
  // Ofertas sin puntuar por el tope diario y por fallos de claude -p (para los avisos).
  claude: { topeAlcanzado: number; fallos: number };
}

// Oferta a puntuar en esta pasada: nueva, o pendiente de una pasada anterior.
interface CandidataPuntuar {
  ofertaId: number;
  empresaId: number;
  oferta: OfertaNormalizada;
  cribada?: boolean;
}

const INTERRUMPIDA = Symbol("interrumpida");

// Espera la promesa salvo que se aborte la senal. Lo que haga despues la promesa se ignora.
function hastaInterrumpir<T>(
  promesa: Promise<T>,
  senal: AbortSignal | undefined,
): Promise<T | typeof INTERRUMPIDA> {
  if (senal === undefined) {
    return promesa;
  }
  return new Promise((resolver, rechazar) => {
    const interrumpir = (): void => resolver(INTERRUMPIDA);
    const retirar = (): void => senal.removeEventListener("abort", interrumpir);
    promesa.then(
      (valor) => {
        retirar();
        resolver(valor);
      },
      (error: unknown) => {
        retirar();
        rechazar(error);
      },
    );
    if (senal.aborted) {
      interrumpir();
    } else {
      senal.addEventListener("abort", interrumpir, { once: true });
    }
  });
}

const logPorDefecto: Logger = {
  info: (mensaje) => console.log(mensaje),
  warn: (mensaje) => console.warn(mensaje),
  error: (mensaje) => console.error(mensaje),
};

// Mensaje seguro de un fallo de escritura en base de datos: drizzle incluye en
// error.message la consulta y sus parametros (texto de la oferta o del modelo), asi
// que solo se devuelve el nombre del error y, si existe, el codigo de pg.
function mensajeErrorBd(error: unknown): string {
  const nombre = error instanceof Error && error.name !== "" ? error.name : "Error";
  const candidato =
    (error as { cause?: { code?: unknown } } | null | undefined)?.cause?.code ??
    (error as { code?: unknown } | null | undefined)?.code;
  if (typeof candidato === "string" && /^[A-Za-z0-9]{5}$/.test(candidato)) {
    return `${nombre} (${candidato})`;
  }
  return nombre;
}

function mapearOferta(ats: string, atsSlug: string, oferta: OfertaNormalizada): OfertaAGuardar {
  return {
    ats,
    atsSlug,
    idExterno: oferta.idExterno,
    titulo: oferta.titulo,
    texto: oferta.texto,
    ubicacion: oferta.ubicacion,
    url: oferta.url,
    sueldo: oferta.sueldo,
  };
}

// Convierte una pendiente de la base de datos en la oferta normalizada que usa el scoring.
export function pendienteAOferta(
  pendiente: Pick<
    OfertaParaRecalculo,
    "ats" | "atsSlug" | "idExterno" | "titulo" | "texto" | "ubicacion" | "sueldo" | "url"
  >,
): OfertaNormalizada {
  return {
    // El ats se guardo desde un conector, asi que es uno de los valores de Ats.
    ats: pendiente.ats as Ats,
    slug: pendiente.atsSlug,
    idExterno: pendiente.idExterno,
    titulo: pendiente.titulo,
    texto: pendiente.texto,
    ubicacion: pendiente.ubicacion ?? "",
    url: pendiente.url,
    ...(pendiente.sueldo !== null ? { sueldo: pendiente.sueldo } : {}),
  };
}

type ResultadoPuntuada = Extract<ResultadoPuntuacion, { estado: "puntuada" }>;

// La oferta se rechaza por reglas de experiencia o por veredicto del agente.
export function esRechazada(resultado: ResultadoPuntuada): boolean {
  return resultado.rechazoExperiencia !== null || resultado.veredicto === "rechazar";
}

const MAX_MOTIVO_DESCARTE = 300;

// Motivo que se guarda al descartar una oferta: los motivos de las reglas unidos, acotados.
export function motivoDescarte(motivos: string[]): string {
  return motivos.join("; ").slice(0, MAX_MOTIVO_DESCARTE);
}

// Motivo que se guarda con la puntuacion: el del baremo, con prefijo si la oferta se rechaza.
export function motivoDePuntuacion(resultado: ResultadoPuntuada): string {
  const motivos = resultado.motivos.join("; ");
  if (resultado.rechazoExperiencia !== null) {
    return `Rechazada por reglas de experiencia: ${resultado.rechazoExperiencia}; ${motivos}`;
  }
  if (resultado.veredicto === "rechazar") {
    return `Rechazada por el agente: ${resultado.motivoVeredicto ?? "sin motivo indicado"}; ${motivos}`;
  }
  return motivos;
}

// Pasa los datos extraidos (snake_case) a las columnas de la oferta.
export function aDatosExtraccion(datos: DatosExtraidos): DatosExtraccion {
  return {
    zonaUbicacion: datos.zona_ubicacion,
    ubicacionNormalizada: datos.ubicacion_normalizada,
    modalidad: datos.modalidad,
    sueldoMin: datos.sueldo_min,
    sueldoMax: datos.sueldo_max,
    sueldoMoneda: datos.sueldo_moneda,
    sueldoPeriodo: datos.sueldo_periodo,
    experienciaAnosMin: datos.experiencia_anos_min,
    experienciaAnosMax: datos.experiencia_anos_max,
    nivelPuesto: datos.nivel_puesto,
    contrato: datos.contrato,
    idiomasExigidos: datos.idiomas_exigidos,
    requisitosObligatorios: datos.requisitos_obligatorios,
    requisitosDeseables: datos.requisitos_deseables,
    evidenciasExtraccion: datos.evidencias,
  };
}

function calcularResultado(fallos: number, totalEmpresas: number): ResultadoPasada {
  if (fallos === 0) {
    return "ok";
  }
  return fallos >= totalEmpresas ? "error" : "parcial";
}

/**
 * Ejecuta una pasada completa: lista las empresas aprobadas, consulta el conector
 * de cada ATS, guarda las ofertas y marca como desaparecidas las que ya no aparecen.
 * Un fallo en una empresa no detiene a las demas.
 * Si se indica `puntuacion`, al terminar el bucle procesa las ofertas nuevas y las
 * pendientes de extraccion (creadas en los ultimos `diasPendientes` dias antes del inicio),
 * las nuevas primero (ADR-0008):
 * - La deduplicacion previa a Claude la hace `guardarOferta`: una oferta ya conocida
 *   (creada=false) no es candidata, salvo que siga pendiente de extraccion.
 * - Filtro previo: descartes del titulo y ubicacion fuera de Europa; no gasta llamada.
 * - Una sola llamada por oferta devuelve la extraccion y la valoracion.
 * - La extraccion se guarda antes que la puntuacion; si falla la puntuacion, la oferta
 *   vuelve a pendiente. El filtro duro sobre los datos extraidos puede descartarla.
 * - Una llamada fallida suma un intento de extraccion; al agotarlos la oferta pasa a
 *   fallida. El tope diario no suma intentos.
 * - Las candidatas que pasan el filtro previo se reparten por turnos entre empresas para que
 *   el tope diario no lo agote una sola; las que no entran siguen pendientes.
 * Los fallos de puntuacion se registran como errores, pero no cambian el resultado de la pasada.
 */
export async function ejecutarPasada(deps: DependenciasPasada): Promise<ResumenPasada> {
  const { repositorio: repo, conectores, sleep, ahora } = deps;
  const log = deps.log ?? logPorDefecto;
  const pausaMs = deps.pausaMs ?? PAUSA_POR_DEFECTO_MS;
  const diasCeroOfertas = deps.diasCeroOfertas ?? DIAS_CERO_OFERTAS_POR_DEFECTO;
  const diasPendientes = deps.diasPendientes ?? DIAS_PENDIENTES_POR_DEFECTO;
  const secretos = deps.secretos ?? secretosDeEntorno(process.env);
  const { senal } = deps;
  const interrumpida = (): boolean => senal?.aborted === true;

  const inicio = ahora();
  const ejecucionId = await repo.iniciarEjecucion(inicio);

  let empresas: EmpresaAprobada[];
  try {
    empresas = await repo.listarEmpresasAprobadas();
  } catch (error) {
    // Se cierra la ejecucion para no dejarla abierta y se relanza el error original.
    const mensaje = describirError(error, secretos);
    await repo.finalizarEjecucion(ejecucionId, ahora(), "error", [{ empresaId: 0, mensaje }]);
    throw error;
  }

  const errores: ErrorEjecucion[] = [];
  const candidatas: CandidataPuntuar[] = [];
  let fallos = 0;
  let ofertasNuevas = 0;
  let ofertasDesaparecidas = 0;
  let ofertasPuntuadas = 0;
  let ofertasRechazadas = 0;
  let ofertasDescartadas = 0;
  let ofertasDescartadasPrevio = 0;
  let ofertasExtraidas = 0;
  let ofertasFallidas = 0;
  let ofertasSinPuntuar = 0;
  let ofertasPendientes = 0;
  let claudeTope = 0;
  let claudeFallos = 0;

  function registrarFallo(empresaId: number, mensaje: string): void {
    fallos++;
    errores.push({ empresaId, mensaje });
    log.error(`[ERROR] Empresa ${empresaId}: ${mensaje}`);
  }

  // Un fallo de puntuacion no cuenta como fallo de la pasada.
  function registrarErrorPuntuacion(empresaId: number, mensaje: string): void {
    errores.push({ empresaId, mensaje });
    log.error(`[ERROR] ${mensaje}`);
  }

  async function avisarSinOfertas(empresa: EmpresaAprobada): Promise<void> {
    const ultimaVista = (await repo.ultimaVistaOferta(empresa.id)) ?? empresa.creadaEn;
    const transcurrido = ahora().getTime() - ultimaVista.getTime();
    if (transcurrido < diasCeroOfertas * DIA_MS) {
      return;
    }
    const dias = Math.floor(transcurrido / DIA_MS);
    const mensaje = `[WARNING] Sin ofertas desde hace ${dias} dias`;
    // Un aviso no cuenta como fallo de la pasada.
    errores.push({ empresaId: empresa.id, mensaje });
    log.warn(`${mensaje} (empresa ${empresa.id})`);
  }

  // Pendientes de pasadas anteriores, sin las que ya son nuevas en esta pasada.
  // Si la consulta falla se registra el error y se devuelven solo las nuevas.
  async function cargarPendientes(): Promise<CandidataPuntuar[]> {
    let filas: PendientePuntuar[];
    try {
      filas = await repo.listarPendientesPuntuar(
        new Date(inicio.getTime() - diasPendientes * DIA_MS),
      );
    } catch (error) {
      registrarErrorPuntuacion(0, `Pendientes sin consultar: ${describirError(error, secretos)}`);
      return [];
    }

    const idsNuevas = new Set(candidatas.map((candidata) => candidata.ofertaId));
    const sinDuplicar = filas.filter((fila) => !idsNuevas.has(fila.id));
    ofertasPendientes = sinDuplicar.length;
    return sinDuplicar.map((fila) => ({
      ofertaId: fila.id,
      empresaId: fila.empresaId,
      oferta: pendienteAOferta(fila),
      ...(fila.cribada ? { cribada: true } : {}),
    }));
  }

  // Suma un intento de extraccion; al agotarlos la oferta pasa a fallida.
  async function registrarIntentoFallido(candidata: CandidataPuntuar): Promise<void> {
    let fallo: ResultadoFalloExtraccion;
    try {
      fallo = await repo.registrarFalloExtraccion(candidata.ofertaId);
    } catch (error) {
      registrarErrorPuntuacion(
        candidata.empresaId,
        `Oferta ${candidata.ofertaId} sin registrar el intento de extraccion: ${mensajeErrorBd(error)}`,
      );
      return;
    }
    if (fallo.estado === "fallida") {
      ofertasFallidas++;
      const mensajeFallida = `[WARNING] Oferta ${candidata.ofertaId} pasa a fallida tras ${fallo.intentos} intentos de extraccion`;
      errores.push({ empresaId: candidata.empresaId, mensaje: mensajeFallida });
      log.warn(mensajeFallida);
    }
  }

  // Cribado previo por lotes (ofertas sin relacion con informatica). Devuelve las que siguen a la
  // extraccion completa. Un fallo del cribado o del descarte nunca quita una oferta de la lista.
  // Las decisiones se guardan lote a lote para no repetirlas si la pasada se interrumpe.
  async function cribarPrevio(lista: CandidataPuntuar[]): Promise<CandidataPuntuar[]> {
    const cribar = deps.puntuacion?.cribar;
    const porCribar = lista.filter((candidata) => candidata.cribada !== true);
    if (cribar === undefined || porCribar.length === 0) {
      return lista;
    }

    const porDecidir = new Set(porCribar.map((candidata) => candidata.ofertaId));
    const descartadas = new Set<number>();

    async function aplicar(decisiones: Map<number, boolean>): Promise<void> {
      const relevantes: number[] = [];
      for (const [id, relevante] of decisiones) {
        if (!porDecidir.delete(id)) {
          continue;
        }
        if (relevante) {
          relevantes.push(id);
          continue;
        }
        try {
          await repo.descartarPrevio(id, MOTIVO_CRIBADO);
          descartadas.add(id);
          ofertasDescartadas++;
          ofertasDescartadasPrevio++;
        } catch (error) {
          log.warn(`[WARNING] Oferta ${id} sin descartar por el cribado: ${mensajeErrorBd(error)}`);
        }
      }
      if (relevantes.length === 0) {
        return;
      }
      try {
        await repo.marcarCribadas(relevantes);
      } catch (error) {
        log.warn(`[WARNING] Cribado previo sin anotar en ${relevantes.length} ofertas: ${mensajeErrorBd(error)}`);
      }
    }

    const siguen = (): CandidataPuntuar[] =>
      lista.filter((candidata) => !descartadas.has(candidata.ofertaId));

    const nombres = new Map(empresas.map((empresa) => [empresa.id, empresa.nombre]));
    try {
      const resultado = await cribar(
        porCribar.map((candidata) => ({
          id: candidata.ofertaId,
          titulo: candidata.oferta.titulo,
          empresa: nombres.get(candidata.empresaId) ?? candidata.oferta.slug,
          ubicacion: candidata.oferta.ubicacion,
        })),
        { senal, alRecibirLote: aplicar },
      );
      if (resultado.fallos > 0) {
        log.warn(`[WARNING] Cribado previo con ${resultado.fallos} llamadas fallidas: las ofertas sin decidir siguen a la extraccion`);
      }
      // Decisiones que no llegaron por lote.
      await aplicar(resultado.decisiones);
    } catch (error) {
      log.warn(`[WARNING] Cribado previo sin ejecutar: ${error instanceof Error ? error.name : "error"}`);
      return siguen();
    }

    log.info(`[INFO] Cribado previo: ${porCribar.length} ofertas, ${descartadas.size} descartadas`);
    return siguen();
  }

  // Puntua las candidatas: reglas, una sola llamada al lote y guardado por oferta.
  async function puntuarCandidatas(): Promise<void> {
    const dependencias = deps.puntuacion;
    if (dependencias === undefined || interrumpida()) {
      ofertasSinPuntuar += candidatas.length;
      return;
    }

    const { perfil } = dependencias;
    const opciones = senal ? { ...dependencias.opciones, senal } : dependencias.opciones;
    const funcionLote = dependencias.puntuarLote ?? puntuarLote;

    const pendientes = await cargarPendientes();
    const lista = [...candidatas, ...pendientes];

    const pasan: CandidataPuntuar[] = [];
    for (const candidata of lista) {
      try {
        const { decision, motivos } = evaluarFiltroPrevio(candidata.oferta, perfil);
        if (decision === "descartar") {
          await repo.descartarPrevio(candidata.ofertaId, motivoDescarte(motivos));
          ofertasDescartadas++;
          ofertasDescartadasPrevio++;
        } else {
          pasan.push(candidata);
        }
      } catch (error) {
        ofertasSinPuntuar++;
        registrarErrorPuntuacion(
          candidata.empresaId,
          `Oferta ${candidata.ofertaId} sin reglas evaluadas: ${mensajeErrorBd(error)}`,
        );
      }
    }

    const aExtraer = await cribarPrevio(pasan);
    if (interrumpida()) {
      ofertasSinPuntuar += aExtraer.length;
      return;
    }
    if (aExtraer.length === 0) {
      return;
    }

    const repartidas = repartirPorEmpresa(aExtraer);

    let resultados: ResultadoPuntuacion[];
    try {
      resultados = await funcionLote(
        repartidas.map((candidata) => candidata.oferta),
        perfil,
        opciones,
      );
    } catch (error) {
      if (interrumpida()) {
        ofertasSinPuntuar += repartidas.length;
        return;
      }
      for (const candidata of repartidas) {
        ofertasSinPuntuar++;
        claudeFallos++;
        registrarErrorPuntuacion(
          candidata.empresaId,
          `Oferta ${candidata.ofertaId} sin puntuar: ${describirError(error, secretos)}`,
        );
        await registrarIntentoFallido(candidata);
      }
      return;
    }

    let topeAlcanzado = 0;
    for (const [indice, candidata] of repartidas.entries()) {
      const resultado = resultados[indice];
      if (resultado === undefined) {
        ofertasSinPuntuar++;
        if (!interrumpida()) {
          log.warn(`[WARNING] Oferta ${candidata.ofertaId} sin resultado de puntuacion`);
        }
        continue;
      }

      if (resultado.estado === "puntuada") {
        for (const aviso of resultado.avisosEvidencia) {
          log.warn(`[WARNING] Oferta ${candidata.ofertaId} con aviso de evidencia: ${aviso}`);
        }
        const datosExtraccion = aDatosExtraccion(resultado.datosExtraidos);
        const metadatosExtraccion = {
          modelo: resultado.modelo,
          version: VERSION_EXTRACCION,
          extraidaEn: ahora(),
        };

        if (resultado.filtroDuro.decision === "descartar") {
          try {
            await repo.guardarExtraccionYDescartar(
              candidata.ofertaId,
              datosExtraccion,
              metadatosExtraccion,
              motivoDescarte(resultado.filtroDuro.motivos),
            );
          } catch (error) {
            ofertasSinPuntuar++;
            registrarErrorPuntuacion(
              candidata.empresaId,
              `Oferta ${candidata.ofertaId} no se pudo guardar la extraccion y el descarte: ${mensajeErrorBd(error)}`,
            );
            await registrarIntentoFallido(candidata);
            continue;
          }
          ofertasExtraidas++;
          ofertasDescartadas++;
          continue;
        }

        const rechazada = esRechazada(resultado);
        const motivo = motivoDePuntuacion(resultado);
        try {
          await repo.guardarExtraccionYPuntuar(candidata.ofertaId, datosExtraccion, metadatosExtraccion, {
            puntuacion: resultado.puntuacion,
            motivo,
            modelo: resultado.modelo,
            desglose: resultado.desglose,
            ...(rechazada ? { rechazada: true } : {}),
            ...(resultado.resumen !== undefined ? { resumen: resultado.resumen } : {}),
          });
          ofertasExtraidas++;
          ofertasPuntuadas++;
          if (rechazada) {
            ofertasRechazadas++;
          }
          if (resultado.avisoVeredicto !== undefined) {
            log.warn(
              `[WARNING] Oferta ${candidata.ofertaId} sin veredicto valido, se trata como aceptar: ${resultado.avisoVeredicto}`,
            );
          }
          if (resultado.avisoResumen !== undefined) {
            log.warn(
              `[WARNING] Oferta ${candidata.ofertaId} sin resumen valido, se guarda sin resumen: ${resultado.avisoResumen}`,
            );
          }
        } catch (error) {
          ofertasSinPuntuar++;
          registrarErrorPuntuacion(
            candidata.empresaId,
            `Oferta ${candidata.ofertaId} no se pudo guardar la extraccion y la puntuacion: ${mensajeErrorBd(error)}`,
          );
          // Suma intento y deja la oferta pendiente para no reintentar Claude toda la ventana.
          await registrarIntentoFallido(candidata);
        }
        continue;
      }

      ofertasSinPuntuar++;
      if (resultado.razon === "tope_diario") {
        // La oferta sigue pendiente y no suma intento de extraccion.
        topeAlcanzado++;
        claudeTope++;
        continue;
      }
      claudeFallos++;
      const mensaje = `[WARNING] Oferta ${candidata.ofertaId} sin extraer (${resultado.razon}): ${sanearDetalle(resultado.detalle, secretos)}`;
      errores.push({ empresaId: candidata.empresaId, mensaje });
      log.warn(mensaje);
      await registrarIntentoFallido(candidata);
    }

    if (topeAlcanzado > 0) {
      const mensaje = `[WARNING] Tope diario de claude -p alcanzado: ${topeAlcanzado} ofertas sin puntuar`;
      errores.push({ empresaId: 0, mensaje });
      log.warn(mensaje);
    }
  }

  log.info(`[INFO] Pasada ${ejecucionId} iniciada: ${empresas.length} empresas`);

  for (const [indice, empresa] of empresas.entries()) {
    if (interrumpida()) {
      break;
    }
    if (indice > 0 && (await hastaInterrumpir(sleep(pausaMs), senal)) === INTERRUMPIDA) {
      break;
    }

    const { ats, atsSlug } = empresa;
    const conector = ats && atsSlug ? conectores[ats] : undefined;
    if (!ats || !atsSlug || !conector) {
      registrarFallo(empresa.id, `Sin conector para ats "${ats ?? "ninguno"}"`);
      continue;
    }

    let ofertas: OfertaNormalizada[];
    let omitidas = 0;
    try {
      const salida = await hastaInterrumpir(conector(atsSlug), senal);
      if (salida === INTERRUMPIDA) {
        break;
      }
      if (Array.isArray(salida)) {
        ofertas = salida;
      } else {
        ofertas = salida.ofertas;
        omitidas = salida.omitidas;
      }
    } catch (error) {
      registrarFallo(empresa.id, describirError(error, secretos));
      continue;
    }

    try {
      for (const oferta of ofertas) {
        const { id, creada } = await repo.guardarOferta(
          empresa.id,
          mapearOferta(ats, atsSlug, oferta),
          inicio,
        );
        if (creada) {
          ofertasNuevas++;
          // Se anade antes de cualquier fallo posterior de la empresa: sigue siendo candidata.
          candidatas.push({ ofertaId: id, empresaId: empresa.id, oferta });
        }
      }
    } catch (error) {
      // El error de escritura puede incluir titulo o texto de la oferta: se registra solo el tipo de fallo.
      registrarFallo(empresa.id, mensajeErrorBd(error));
      continue;
    }

    // Interrumpida: se conserva lo guardado, sin marcar desaparecidas ni avisar.
    if (interrumpida()) {
      break;
    }

    if (omitidas > 0) {
      // Las ofertas omitidas existen en el portal pero no se pudieron leer: no marcarlas como desaparecidas.
      // Aviso, no fallo: no cambia el resultado de la pasada.
      const mensaje = `[WARNING] Empresa ${empresa.id}: ${omitidas} ofertas omitidas por fallo de detalle`;
      errores.push({ empresaId: empresa.id, mensaje });
      log.warn(mensaje);
      continue;
    }

    try {
      if (ofertas.length === 0) {
        await avisarSinOfertas(empresa);
      }
      ofertasDesaparecidas += await repo.marcarDesaparecidas(empresa.id, inicio);
    } catch (error) {
      registrarFallo(empresa.id, describirError(error, secretos));
    }
  }

  await puntuarCandidatas();

  if (interrumpida()) {
    errores.push({ empresaId: 0, mensaje: ERROR_EJECUCION_INTERRUMPIDA });
    log.warn(`[WARNING] Pasada ${ejecucionId} interrumpida por el apagado del worker`);
  }
  const resultado = interrumpida() ? "error" : calcularResultado(fallos, empresas.length);
  await repo.finalizarEjecucion(ejecucionId, ahora(), resultado, errores);
  log.info(
    `[INFO] Pasada ${ejecucionId} finalizada: ${resultado}, ${ofertasNuevas} nuevas, ${ofertasPuntuadas} puntuadas, ${ofertasRechazadas} rechazadas por el agente, ${ofertasExtraidas} extraidas, ${ofertasDescartadas} descartadas (${ofertasDescartadasPrevio} en el filtro previo), ${ofertasSinPuntuar} sin puntuar, ${ofertasFallidas} fallidas, ${ofertasDesaparecidas} desaparecidas`,
  );

  return {
    ejecucionId,
    resultado,
    empresas: empresas.length,
    ofertasNuevas,
    ofertasDesaparecidas,
    ofertasPuntuadas,
    ofertasRechazadas,
    ofertasDescartadas,
    ofertasDescartadasPrevio,
    ofertasExtraidas,
    ofertasFallidas,
    ofertasSinPuntuar,
    ofertasPendientes,
    errores,
    claude: { topeAlcanzado: claudeTope, fallos: claudeFallos },
  };
}
