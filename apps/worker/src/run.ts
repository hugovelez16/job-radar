import type { DesglosePuntuacion } from "@job-radar/db";
import type { Ats, OfertaNormalizada } from "./connectors/types.js";
import { puntuarLote, type OpcionesPuntuacion, type ResultadoPuntuacion } from "./scoring/claude.js";
import type { Perfil } from "./scoring/perfil.js";
import { evaluarOferta } from "./scoring/reglas.js";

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

// Oferta activa sin puntuacion, leida de la base de datos en una pasada anterior.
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

export type Conector = (atsSlug: string) => Promise<OfertaNormalizada[]>;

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
}

const logPorDefecto: Logger = {
  info: (mensaje) => console.log(mensaje),
  warn: (mensaje) => console.warn(mensaje),
  error: (mensaje) => console.error(mensaje),
};

function mensajeDe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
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
function pendienteAOferta(pendiente: PendientePuntuar): OfertaNormalizada {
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
 * Si se indica `puntuacion`, al terminar el bucle puntua en una sola llamada al lote las
 * ofertas nuevas y las pendientes (sin puntuacion, creadas en los ultimos `diasPendientes`
 * dias antes del inicio) que pasan las reglas del perfil. Las nuevas van primero. Los
 * fallos de puntuacion se registran como errores, pero no cambian el resultado de la pasada.
 */
export async function ejecutarPasada(deps: DependenciasPasada): Promise<ResumenPasada> {
  const { repositorio: repo, conectores, sleep, ahora } = deps;
  const log = deps.log ?? logPorDefecto;
  const pausaMs = deps.pausaMs ?? PAUSA_POR_DEFECTO_MS;
  const diasCeroOfertas = deps.diasCeroOfertas ?? DIAS_CERO_OFERTAS_POR_DEFECTO;
  const diasPendientes = deps.diasPendientes ?? DIAS_PENDIENTES_POR_DEFECTO;

  const inicio = ahora();
  const ejecucionId = await repo.iniciarEjecucion(inicio);

  let empresas: EmpresaAprobada[];
  try {
    empresas = await repo.listarEmpresasAprobadas();
  } catch (error) {
    // Se cierra la ejecucion para no dejarla abierta y se relanza el error original.
    const mensaje = mensajeDe(error);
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
      registrarErrorPuntuacion(0, `Pendientes sin consultar: ${mensajeDe(error)}`);
      return [];
    }

    const idsNuevas = new Set(candidatas.map((candidata) => candidata.ofertaId));
    const sinDuplicar = filas.filter((fila) => !idsNuevas.has(fila.id));
    ofertasPendientes = sinDuplicar.length;
    return sinDuplicar.map((fila) => ({
      ofertaId: fila.id,
      empresaId: fila.empresaId,
      oferta: pendienteAOferta(fila),
    }));
  }

  // Puntua las candidatas: reglas, una sola llamada al lote y guardado por oferta.
  async function puntuarCandidatas(): Promise<void> {
    const dependencias = deps.puntuacion;
    if (dependencias === undefined) {
      ofertasSinPuntuar += candidatas.length;
      return;
    }

    const { perfil, opciones } = dependencias;
    const funcionLote = dependencias.puntuarLote ?? puntuarLote;

    const pendientes = await cargarPendientes();
    const lista = [...candidatas, ...pendientes];

    const pasan: CandidataPuntuar[] = [];
    for (const candidata of lista) {
      try {
        const { decision } = evaluarOferta(candidata.oferta, perfil);
        if (decision === "descartar") {
          ofertasDescartadas++;
        } else {
          pasan.push(candidata);
        }
      } catch (error) {
        ofertasSinPuntuar++;
        registrarErrorPuntuacion(
          candidata.empresaId,
          `Oferta ${candidata.ofertaId} sin reglas evaluadas: ${mensajeDe(error)}`,
        );
      }
    }

    if (pasan.length === 0) {
      return;
    }

    let resultados: ResultadoPuntuacion[];
    try {
      resultados = await funcionLote(
        pasan.map((candidata) => candidata.oferta),
        perfil,
        opciones,
      );
    } catch (error) {
      for (const candidata of pasan) {
        ofertasSinPuntuar++;
        claudeFallos++;
        registrarErrorPuntuacion(
          candidata.empresaId,
          `Oferta ${candidata.ofertaId} sin puntuar: ${mensajeDe(error)}`,
        );
      }
      return;
    }

    let topeAlcanzado = 0;
    for (const [indice, candidata] of pasan.entries()) {
      const resultado = resultados[indice];
      if (resultado === undefined) {
        ofertasSinPuntuar++;
        log.warn(`[WARNING] Oferta ${candidata.ofertaId} sin resultado de puntuacion`);
        continue;
      }

      if (resultado.estado === "puntuada") {
        const rechazada = resultado.veredicto === "rechazar";
        const motivos = resultado.motivos.join("; ");
        const motivo = rechazada
          ? `Rechazada por el agente: ${resultado.motivoVeredicto ?? "sin motivo indicado"}; ${motivos}`
          : motivos;
        try {
          await repo.guardarPuntuacion(candidata.ofertaId, {
            puntuacion: resultado.puntuacion,
            motivo,
            modelo: resultado.modelo,
            desglose: resultado.desglose,
            ...(rechazada ? { rechazada: true } : {}),
            ...(resultado.resumen !== undefined ? { resumen: resultado.resumen } : {}),
          });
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
            `Oferta ${candidata.ofertaId} no se pudo guardar la puntuacion: ${mensajeDe(error)}`,
          );
        }
        continue;
      }

      ofertasSinPuntuar++;
      if (resultado.razon === "tope_diario") {
        topeAlcanzado++;
        claudeTope++;
        continue;
      }
      claudeFallos++;
      const mensaje = `[WARNING] Oferta ${candidata.ofertaId} sin puntuar (${resultado.razon}): ${resultado.detalle}`;
      errores.push({ empresaId: candidata.empresaId, mensaje });
      log.warn(mensaje);
    }

    if (topeAlcanzado > 0) {
      const mensaje = `[WARNING] Tope diario de claude -p alcanzado: ${topeAlcanzado} ofertas sin puntuar`;
      errores.push({ empresaId: 0, mensaje });
      log.warn(mensaje);
    }
  }

  log.info(`[INFO] Pasada ${ejecucionId} iniciada: ${empresas.length} empresas`);

  for (const [indice, empresa] of empresas.entries()) {
    if (indice > 0) {
      await sleep(pausaMs);
    }

    const { ats, atsSlug } = empresa;
    const conector = ats && atsSlug ? conectores[ats] : undefined;
    if (!ats || !atsSlug || !conector) {
      registrarFallo(empresa.id, `Sin conector para ats "${ats ?? "ninguno"}"`);
      continue;
    }

    try {
      const ofertas = await conector(atsSlug);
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
      if (ofertas.length === 0) {
        await avisarSinOfertas(empresa);
      }
      ofertasDesaparecidas += await repo.marcarDesaparecidas(empresa.id, inicio);
    } catch (error) {
      registrarFallo(empresa.id, mensajeDe(error));
    }
  }

  await puntuarCandidatas();

  const resultado = calcularResultado(fallos, empresas.length);
  await repo.finalizarEjecucion(ejecucionId, ahora(), resultado, errores);
  log.info(
    `[INFO] Pasada ${ejecucionId} finalizada: ${resultado}, ${ofertasNuevas} nuevas, ${ofertasPuntuadas} puntuadas, ${ofertasRechazadas} rechazadas por el agente, ${ofertasDescartadas} descartadas, ${ofertasSinPuntuar} sin puntuar, ${ofertasDesaparecidas} desaparecidas`,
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
    ofertasSinPuntuar,
    ofertasPendientes,
    errores,
    claude: { topeAlcanzado: claudeTope, fallos: claudeFallos },
  };
}
