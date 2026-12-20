import type { DetalleEmpresa as DatosDetalleEmpresa } from "@job-radar/db";
import {
  etiquetaResultadoEjecucion,
  formatearFechaEjecucion,
  textoErrorEjecucion,
} from "../lib/ejecuciones/listado";
import {
  ATS_CON_CONECTOR,
  etiquetaAts,
  etiquetaEstadoEmpresa,
  formatearFechaPasada,
  tieneConectorAts,
  urlWebSegura,
} from "../lib/empresas/listado";
import { clasificarPuntuacion, etiquetaEstado } from "../lib/ofertas/listado";
import { AccionesEmpresa, type AccionDecisionEmpresa } from "./acciones-empresa";
import styles from "./detalle-empresa.module.css";
import { EnlaceFila } from "./enlace-fila";

interface PropsDetalleEmpresa {
  empresa: DatosDetalleEmpresa;
  accionDecidir: AccionDecisionEmpresa;
}

function mensajeSinConector(ats: string | null, atsSlug: string | null): string {
  if (!ats) {
    return "No se recogen ofertas: falta configurar el ATS y el slug.";
  }
  if (ATS_CON_CONECTOR.has(ats) && (!atsSlug || atsSlug.trim() === "")) {
    return `No se recogen ofertas: falta configurar el slug de ${etiquetaAts(ats)}.`;
  }
  return `No se recogen ofertas: ${etiquetaAts(ats)} no tiene conector todavia.`;
}

export function DetalleEmpresa({ empresa, accionDecidir }: PropsDetalleEmpresa) {
  const urlPortal = urlWebSegura(empresa.urlEmpleo);
  const aprobadaSinConector =
    empresa.estado === "aprobada" && !tieneConectorAts(empresa.ats, empresa.atsSlug);

  return (
    <article className={styles.articulo}>
      <header className={styles.cabecera}>
        <div className={styles.cabeceraSuperior}>
          <div className={styles.titular}>
            <h1 className={styles.titulo}>{empresa.nombre}</h1>
          </div>
          <div className={styles.insignias}>
            <span className={styles.estado} data-estado={empresa.estado}>
              {etiquetaEstadoEmpresa(empresa.estado)}
            </span>
          </div>
        </div>

        {aprobadaSinConector ? (
          <div className={styles.avisoConector} role="note">
            <span className={styles.avisoConectorTitulo}>Sin conector</span>
            <span>{mensajeSinConector(empresa.ats, empresa.atsSlug)}</span>
          </div>
        ) : null}

        {empresa.estado === "candidata" ? (
          <div className={styles.bloqueAcciones}>
            <AccionesEmpresa
              empresaId={empresa.id}
              nombre={empresa.nombre}
              accion={accionDecidir}
            />
          </div>
        ) : null}

        <dl className={styles.metadatos}>
          <div className={`${styles.dato} ${styles.datoAncho}`}>
            <dt>Portal de empleo</dt>
            <dd>
              {urlPortal ? (
                <a
                  className={styles.enlaceExterno}
                  href={urlPortal}
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  <span>{urlPortal}</span>
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                    <polyline points="15 3 21 3 21 9" />
                    <line x1="10" y1="14" x2="21" y2="3" />
                  </svg>
                </a>
              ) : (
                <span className={styles.valorSecundario}>Sin indicar</span>
              )}
            </dd>
          </div>
          <div className={styles.dato}>
            <dt>ATS</dt>
            <dd className={empresa.ats ? undefined : styles.valorSecundario}>
              {etiquetaAts(empresa.ats)}
            </dd>
          </div>
          <div className={styles.dato}>
            <dt>Slug del ATS</dt>
            <dd className={empresa.atsSlug ? styles.mono : styles.valorSecundario}>
              {empresa.atsSlug ?? "Sin indicar"}
            </dd>
          </div>
          <div className={styles.dato}>
            <dt>Fecha de alta</dt>
            <dd>
              <time dateTime={empresa.creadaEn.toISOString()}>
                {formatearFechaPasada(empresa.creadaEn)}
              </time>
            </dd>
          </div>
          <div className={styles.dato}>
            <dt>Ofertas activas</dt>
            <dd className={styles.mono}>{empresa.ofertasActivas}</dd>
          </div>
        </dl>
      </header>

      <section className={styles.tarjeta} aria-labelledby="ofertas-empresa-titulo">
        <div className={styles.cabeceraSeccion}>
          <h2 id="ofertas-empresa-titulo" className={styles.subtitulo}>
            Ofertas
          </h2>
          <p className={styles.resumenSeccion}>
            {empresa.ofertas.length === 1 ? "1 oferta" : `${empresa.ofertas.length} ofertas`}
          </p>
        </div>

        {empresa.ofertas.length === 0 ? (
          <p className={styles.vacioTexto} role="status">
            Esta empresa todavia no tiene ofertas registradas.
          </p>
        ) : (
          <div className={styles.tablaContenedor}>
            <table className={styles.tabla}>
              <thead>
                <tr>
                  <th scope="col">Puesto</th>
                  <th scope="col">Ubicacion</th>
                  <th scope="col">Sueldo</th>
                  <th scope="col">Puntuacion</th>
                  <th scope="col">Estado</th>
                  <th scope="col">Ultima vez vista</th>
                </tr>
              </thead>
              <tbody>
                {empresa.ofertas.map((oferta) => {
                  const puntuacion = clasificarPuntuacion(oferta.puntuacion);
                  return (
                    <tr key={oferta.id} className={styles.filaOferta}>
                      <td className={styles.celdaTitulo} data-label="Puesto">
                        <div className={styles.bloqueTitulo}>
                          <EnlaceFila
                            className={styles.enlaceOferta}
                            href={`/ofertas/${oferta.id}`}
                          >
                            {oferta.titulo}
                          </EnlaceFila>
                          {oferta.desaparecida ? (
                            <span className={styles.badgeDesaparecida}>Desaparecida</span>
                          ) : null}
                        </div>
                      </td>
                      <td data-label="Ubicacion">
                        <span className={oferta.ubicacion ? undefined : styles.valorSecundario}>
                          {oferta.ubicacion ?? "Sin indicar"}
                        </span>
                      </td>
                      <td data-label="Sueldo">
                        <span className={oferta.sueldo ? undefined : styles.valorSecundario}>
                          {oferta.sueldo ?? "Sin indicar"}
                        </span>
                      </td>
                      <td data-label="Puntuacion">
                        <span className={styles.puntuacion} data-nivel={puntuacion.nivel}>
                          {puntuacion.texto}
                        </span>
                      </td>
                      <td data-label="Estado">
                        <span className={styles.estadoOferta} data-estado={oferta.estado}>
                          {etiquetaEstado(oferta.estado)}
                        </span>
                      </td>
                      <td data-label="Ultima vez vista">
                        <time
                          className={styles.fecha}
                          dateTime={oferta.ultimaVez.toISOString()}
                        >
                          {formatearFechaPasada(oferta.ultimaVez)}
                        </time>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className={styles.tarjeta} aria-labelledby="errores-empresa-titulo">
        <div className={styles.cabeceraSeccion}>
          <h2 id="errores-empresa-titulo" className={styles.subtitulo}>
            Historial de errores
          </h2>
        </div>

        {empresa.erroresRecientes.length === 0 ? (
          <p className={styles.vacioTexto} role="status">
            Sin errores registrados en las ultimas pasadas.
          </p>
        ) : (
          <div className={styles.tablaContenedor}>
            <table className={styles.tabla}>
              <thead>
                <tr>
                  <th scope="col">Pasada</th>
                  <th scope="col">Resultado</th>
                  <th scope="col">Tipo</th>
                  <th scope="col">Detalle</th>
                </tr>
              </thead>
              <tbody>
                {empresa.erroresRecientes.map((error) => {
                  const baseTexto = textoErrorEjecucion(error.codigo);
                  const detalle =
                    error.ocurrencias > 1 ? `${baseTexto} (${error.ocurrencias})` : baseTexto;
                  const estadoResultado = error.resultadoEjecucion ?? "en_curso";

                  return (
                    <tr key={`${error.ejecucionId}-${error.codigo}`}>
                      <td data-label="Pasada">
                        <time className={styles.fecha} dateTime={error.fecha.toISOString()}>
                          {formatearFechaEjecucion(error.fecha)}
                        </time>
                      </td>
                      <td data-label="Resultado">
                        <span className={styles.resultado} data-resultado={estadoResultado}>
                          {etiquetaResultadoEjecucion(error.resultadoEjecucion)}
                        </span>
                      </td>
                      <td data-label="Tipo">
                        <span
                          className={styles.tipoError}
                          data-tipo={error.esAviso ? "aviso" : "error"}
                        >
                          {error.esAviso ? "Aviso" : "Error"}
                        </span>
                      </td>
                      <td data-label="Detalle">{detalle}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </article>
  );
}
