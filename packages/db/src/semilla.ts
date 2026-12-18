// Siembra de datos ficticios para desarrollo local. Idempotente y bloqueada en produccion.
import { and, eq } from "drizzle-orm";
import { createDb, type Db } from "./client.js";
import { ocultarSecretos, type SalidaCli } from "./migrar.js";
import {
  empresas,
  estadosOferta,
  ofertas,
  puntuaciones,
  type Empresa,
  type EstadoOferta,
} from "./schema.js";

export interface ResultadoSemilla {
  empresasInsertadas: number;
  ofertasInsertadas: number;
  puntuacionesInsertadas: number;
  estadosInsertados: number;
}

interface EmpresaEjemplo {
  nombre: string;
  estado: Empresa["estado"];
  ats: string;
  atsSlug: string;
  urlEmpleo: string;
}

interface OfertaEjemplo {
  empresaAts: string;
  empresaSlug: string;
  idExterno: string;
  titulo: string;
  texto: string;
  ubicacion: string | null;
  sueldo: string | null;
  url: string;
  desaparecida: boolean;
  puntuacion: { valor: number; motivo: string; modelo: string } | null;
  estado: EstadoOferta["estado"];
  notas: string | null;
}

const EMPRESAS_EJEMPLO: readonly EmpresaEjemplo[] = [
  {
    nombre: "NubeSur Sistemas",
    estado: "aprobada",
    ats: "greenhouse",
    atsSlug: "nubesur-demo",
    urlEmpleo: "https://nubesur.example/empleo",
  },
  {
    nombre: "Alhambra Cloud Lab",
    estado: "aprobada",
    ats: "lever",
    atsSlug: "alhambra-cloud-demo",
    urlEmpleo: "https://alhambra-cloud.example/careers",
  },
  {
    nombre: "SierraTech Infra",
    estado: "aprobada",
    ats: "ashby",
    atsSlug: "sierratech-demo",
    urlEmpleo: "https://sierratech.example/jobs",
  },
  {
    nombre: "Vega Redes Iberia",
    estado: "candidata",
    ats: "workday",
    atsSlug: "vegaredes.wd3/demo",
    urlEmpleo: "https://vegaredes.example/empleo",
  },
];

const OFERTAS_EJEMPLO: readonly OfertaEjemplo[] = [
  {
    empresaAts: "greenhouse",
    empresaSlug: "nubesur-demo",
    idExterno: "demo-1",
    titulo: "Ingeniero DevOps Junior (AWS y Terraform)",
    texto:
      "Buscamos una persona para automatizar infraestructura en AWS con Terraform, Docker y pipelines CI/CD en GitHub Actions. Entorno colaborativo con formacion continua en Kubernetes y redes cloud. Modalidad hibrida en Granada.",
    ubicacion: "Granada (hibrido)",
    sueldo: "28.000 - 34.000 EUR",
    url: "https://nubesur.example/ofertas/demo-1",
    desaparecida: false,
    puntuacion: {
      valor: 92,
      motivo:
        "Encaje alto: puesto DevOps en Granada hibrido, AWS, Terraform, Docker y CI/CD por encima del sueldo minimo.",
      modelo: "ejemplo-semilla",
    },
    estado: "nueva",
    notas: null,
  },
  {
    empresaAts: "lever",
    empresaSlug: "alhambra-cloud-demo",
    idExterno: "demo-2",
    titulo: "Cloud Engineer (Kubernetes y Redes)",
    texto:
      "Operacion y mejora de plataformas cloud sobre Kubernetes, Linux, VLAN, VPN y cortafuegos. Se valora experiencia previa en redes avanzadas, Terraform y automatizacion en Python o TypeScript. Trabajo 100% remoto desde Espana.",
    ubicacion: "Remoto (Espana)",
    sueldo: "30.000 - 36.000 EUR",
    url: "https://alhambra-cloud.example/ofertas/demo-2",
    desaparecida: false,
    puntuacion: {
      valor: 88,
      motivo:
        "Encaje alto: puesto Cloud Engineer remoto en Espana con foco en Kubernetes, redes y Linux.",
      modelo: "ejemplo-semilla",
    },
    estado: "interesa",
    notas: "Revisar arquitectura de red antes de enviar candidatura.",
  },
  {
    empresaAts: "ashby",
    empresaSlug: "sierratech-demo",
    idExterno: "demo-3",
    titulo: "Platform Engineer (Terraform y CI/CD)",
    texto:
      "Diseno de modulos Terraform para entornos de datos y microservicios, gestion de despliegues continuos y observabilidad en Linux. Contrato indefinido en remoto dentro de la Union Europea.",
    ubicacion: "Remoto (UE)",
    sueldo: "32.000 - 38.000 EUR",
    url: "https://sierratech.example/ofertas/demo-3",
    desaparecida: false,
    puntuacion: {
      valor: 85,
      motivo:
        "Buen encaje: Platform Engineer con Terraform y CI/CD; experiencia pedida asumible.",
      modelo: "ejemplo-semilla",
    },
    estado: "aplicada",
    notas: "CV enviado: 2026-12-10\nCandidatura enviada por el portal de la empresa.",
  },
  {
    empresaAts: "greenhouse",
    empresaSlug: "nubesur-demo",
    idExterno: "demo-4",
    titulo: "Site Reliability Engineer (Linux y Observabilidad)",
    texto:
      "Mantenimiento de servicios criticos sobre Linux, contenedores Docker, balanceo de carga, NAT y monitorizacion con Prometheus. Guardia ligera rotativa compensada y trabajo remoto en Espana.",
    ubicacion: "Remoto (Espana)",
    sueldo: "29.000 - 35.000 EUR",
    url: "https://nubesur.example/ofertas/demo-4",
    desaparecida: false,
    puntuacion: {
      valor: 81,
      motivo: "Encaje bueno: SRE remoto en Espana con foco en Linux, Docker y redes.",
      modelo: "ejemplo-semilla",
    },
    estado: "entrevista",
    notas: "CV enviado: 2026-12-05\nPrimera entrevista tecnica programada.",
  },
  {
    empresaAts: "lever",
    empresaSlug: "alhambra-cloud-demo",
    idExterno: "demo-5",
    titulo: "Administrador de Sistemas Linux",
    texto:
      "Administracion de servidores Linux, virtualizacion con Proxmox, copias de seguridad y soporte de segundo nivel a equipos internos. Trabajo presencial en Granada, jornada completa.",
    ubicacion: "Granada (presencial)",
    sueldo: null,
    url: "https://alhambra-cloud.example/ofertas/demo-5",
    desaparecida: false,
    puntuacion: {
      valor: 64,
      motivo:
        "Encaje medio: administracion Linux y Proxmox en Granada, sin sueldo publicado y menos foco en cloud.",
      modelo: "ejemplo-semilla",
    },
    estado: "descartada",
    notas: "Demasiada carga de soporte interno frente a automatizacion cloud.",
  },
  {
    empresaAts: "ashby",
    empresaSlug: "sierratech-demo",
    idExterno: "demo-6",
    titulo: "Network Engineer (VLAN, VPN y Firewalls)",
    texto:
      "Gestion de redes corporativas, segmentacion VLAN, tuneles VPN site-to-site, reglas de firewall y automatizacion de configuraciones con Python. Posibilidad de trabajo remoto desde Espana.",
    ubicacion: "Remoto (Espana)",
    sueldo: "26.000 - 31.000 EUR",
    url: "https://sierratech.example/ofertas/demo-6",
    desaparecida: false,
    puntuacion: null,
    estado: "nueva",
    notas: null,
  },
  {
    empresaAts: "greenhouse",
    empresaSlug: "nubesur-demo",
    idExterno: "demo-7",
    titulo: "Consultor Cloud Junior (oferta cerrada)",
    texto:
      "Puesto de consultoria cloud para migraciones iniciales a AWS, automatizacion basica con Terraform y documentacion tecnica. Vacante cerrada de ejemplo para comprobar ofertas desaparecidas.",
    ubicacion: "Remoto (Espana)",
    sueldo: "25.000 - 29.000 EUR",
    url: "https://nubesur.example/ofertas/demo-7",
    desaparecida: true,
    puntuacion: {
      valor: 76,
      motivo: "Encaje razonable: consultoria cloud junior en remoto dentro de Espana.",
      modelo: "ejemplo-semilla",
    },
    estado: "aplicada",
    notas: "CV enviado: 2026-12-01\nLa vacante cerro tras enviar el CV.",
  },
];

/**
 * Inserta empresas y ofertas ficticias para desarrollo local.
 * Es idempotente y respeta los datos o estados ya modificados manualmente.
 */
export async function sembrarDatosEjemplo(db: Db): Promise<ResultadoSemilla> {
  return db.transaction(async (tx) => {
    let empresasInsertadas = 0;
    let ofertasInsertadas = 0;
    let puntuacionesInsertadas = 0;
    let estadosInsertados = 0;

    const idsEmpresas = new Map<string, number>();

    for (const empresa of EMPRESAS_EJEMPLO) {
      const insertada = await tx
        .insert(empresas)
        .values(empresa)
        .onConflictDoNothing({ target: [empresas.ats, empresas.atsSlug] })
        .returning({ id: empresas.id });

      let empresaId = insertada[0]?.id;
      if (empresaId !== undefined) {
        empresasInsertadas++;
      } else {
        const [existente] = await tx
          .select({ id: empresas.id })
          .from(empresas)
          .where(and(eq(empresas.ats, empresa.ats), eq(empresas.atsSlug, empresa.atsSlug)))
          .limit(1);
        empresaId = existente?.id;
      }

      if (empresaId === undefined) {
        throw new Error(`[ERROR] no se pudo resolver la empresa ${empresa.nombre}`);
      }
      idsEmpresas.set(`${empresa.ats}:${empresa.atsSlug}`, empresaId);
    }

    for (const oferta of OFERTAS_EJEMPLO) {
      const empresaId = idsEmpresas.get(`${oferta.empresaAts}:${oferta.empresaSlug}`);
      if (empresaId === undefined) {
        throw new Error(`[ERROR] empresa no encontrada para ${oferta.idExterno}`);
      }

      const insertada = await tx
        .insert(ofertas)
        .values({
          empresaId,
          ats: oferta.empresaAts,
          atsSlug: oferta.empresaSlug,
          idExterno: oferta.idExterno,
          titulo: oferta.titulo,
          texto: oferta.texto,
          ubicacion: oferta.ubicacion,
          sueldo: oferta.sueldo,
          url: oferta.url,
          desaparecida: oferta.desaparecida,
        })
        .onConflictDoNothing({
          target: [ofertas.ats, ofertas.atsSlug, ofertas.idExterno],
        })
        .returning({ id: ofertas.id });

      let ofertaId = insertada[0]?.id;
      if (ofertaId !== undefined) {
        ofertasInsertadas++;
      } else {
        const [existente] = await tx
          .select({ id: ofertas.id })
          .from(ofertas)
          .where(
            and(
              eq(ofertas.ats, oferta.empresaAts),
              eq(ofertas.atsSlug, oferta.empresaSlug),
              eq(ofertas.idExterno, oferta.idExterno),
            ),
          )
          .limit(1);
        ofertaId = existente?.id;
      }

      if (ofertaId === undefined) {
        throw new Error(`[ERROR] no se pudo resolver la oferta ${oferta.idExterno}`);
      }

      if (oferta.puntuacion !== null) {
        const [puntuacionExistente] = await tx
          .select({ id: puntuaciones.id })
          .from(puntuaciones)
          .where(eq(puntuaciones.ofertaId, ofertaId))
          .limit(1);

        if (!puntuacionExistente) {
          await tx.insert(puntuaciones).values({
            ofertaId,
            puntuacion: oferta.puntuacion.valor,
            motivo: oferta.puntuacion.motivo,
            modelo: oferta.puntuacion.modelo,
          });
          puntuacionesInsertadas++;
        }
      }

      const estadoInsertado = await tx
        .insert(estadosOferta)
        .values({
          ofertaId,
          estado: oferta.estado,
          notas: oferta.notas,
        })
        .onConflictDoNothing({ target: estadosOferta.ofertaId })
        .returning({ id: estadosOferta.id });

      if (estadoInsertado[0] !== undefined) {
        estadosInsertados++;
      }
    }

    return {
      empresasInsertadas,
      ofertasInsertadas,
      puntuacionesInsertadas,
      estadosInsertados,
    };
  });
}

function describirErrorSemilla(error: unknown): string {
  if (error instanceof Error) {
    return error.message || "error sin mensaje";
  }
  return String(error);
}

/**
 * Punto de entrada de la CLI de siembra. Rechaza ejecutarse en produccion.
 */
export async function ejecutarCliSemilla(
  argv: string[],
  env: NodeJS.ProcessEnv,
  salida: SalidaCli,
): Promise<number> {
  if (env.NODE_ENV === "production") {
    salida.error("[ERROR] la siembra de datos de ejemplo no puede ejecutarse en produccion");
    return 1;
  }

  if (argv.length > 0) {
    salida.error("[ERROR] argumentos no validos; uso: semilla");
    return 1;
  }

  const url = env.DATABASE_URL;
  if (!url) {
    salida.error("[ERROR] DATABASE_URL no esta definida");
    return 1;
  }

  const { db, pool } = createDb(url);
  try {
    const res = await sembrarDatosEjemplo(db);
    salida.log(
      `[INFO] Siembra completada: ${res.empresasInsertadas} empresas, ` +
        `${res.ofertasInsertadas} ofertas, ${res.puntuacionesInsertadas} puntuaciones, ` +
        `${res.estadosInsertados} estados nuevos`,
    );
    return 0;
  } catch (error) {
    salida.error(`[ERROR] ${ocultarSecretos(describirErrorSemilla(error), url)}`);
    return 1;
  } finally {
    await pool.end().catch(() => undefined);
  }
}
