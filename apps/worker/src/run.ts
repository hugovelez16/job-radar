import type { OfertaNormalizada } from "./connectors/types.js";

const PAUSA_POR_DEFECTO_MS = 5000;
const DIAS_CERO_OFERTAS_POR_DEFECTO = 3;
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

export interface RepositorioPasada {
  listarEmpresasAprobadas(): Promise<EmpresaAprobada[]>;
  guardarOferta(
    empresaId: number,
    oferta: OfertaAGuardar,
    visto: Date,
  ): Promise<{ creada: boolean }>;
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
}

export interface ResumenPasada {
  ejecucionId: number;
  resultado: ResultadoPasada;
  empresas: number;
  ofertasNuevas: number;
  ofertasDesaparecidas: number;
  errores: ErrorEjecucion[];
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
 */
export async function ejecutarPasada(deps: DependenciasPasada): Promise<ResumenPasada> {
  const { repositorio: repo, conectores, sleep, ahora } = deps;
  const log = deps.log ?? logPorDefecto;
  const pausaMs = deps.pausaMs ?? PAUSA_POR_DEFECTO_MS;
  const diasCeroOfertas = deps.diasCeroOfertas ?? DIAS_CERO_OFERTAS_POR_DEFECTO;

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
  let fallos = 0;
  let ofertasNuevas = 0;
  let ofertasDesaparecidas = 0;

  function registrarFallo(empresaId: number, mensaje: string): void {
    fallos++;
    errores.push({ empresaId, mensaje });
    log.error(`[ERROR] Empresa ${empresaId}: ${mensaje}`);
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
        const { creada } = await repo.guardarOferta(
          empresa.id,
          mapearOferta(ats, atsSlug, oferta),
          inicio,
        );
        if (creada) {
          ofertasNuevas++;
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

  const resultado = calcularResultado(fallos, empresas.length);
  await repo.finalizarEjecucion(ejecucionId, ahora(), resultado, errores);
  log.info(
    `[INFO] Pasada ${ejecucionId} finalizada: ${resultado}, ${ofertasNuevas} nuevas, ${ofertasDesaparecidas} desaparecidas`,
  );

  return {
    ejecucionId,
    resultado,
    empresas: empresas.length,
    ofertasNuevas,
    ofertasDesaparecidas,
    errores,
  };
}
