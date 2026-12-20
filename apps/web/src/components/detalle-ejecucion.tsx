import type {
  DetalleEjecucion as DatosDetalleEjecucion,
  ErrorDetalleEjecucion,
} from "@job-radar/db";
import {
  etiquetaResultadoEjecucion,
  formatearDuracion,
  formatearFechaEjecucion,
  textoErrorEjecucion,
} from "../lib/ejecuciones/listado";
import { clasificarPuntuacion, etiquetaEstado } from "../lib/ofertas/listado";
import { EnlaceFila } from "./enlace-fila";
import styles from "./detalle-ejecucion.module.css";

interface Props {
  ejecucion: DatosDetalleEjecucion;
}

function etiquetaEmpresaError(error: ErrorDetalleEjecucion): string {
  if (error.empresaNombre) {
    return error.empresaNombre;
  }
  if (error.empresaId === 0) {
    return "General";
  }
  return `Empresa #${error.empresaId}`;
}

export function DetalleEjecucion({ ejecucion }: Props) {
  const estadoResultado = ejecucion.resultado ?? "en_curso";
  const totalErrores = ejecucion.errores.filter((error) => !error.esAviso).length;
  const totalAvisos = ejecucion.errores.filter((error) => error.esAviso).length;
  const hayRecorteOfertas = ejecucion.ofertasNuevasTotal > ejecucion.ofertasNuevas.length;

  return (
    <article className={styles.articulo} aria-labelledby="ejecucion-titulo">
      <header className={styles.cabecera}>
        <div className={styles.cabeceraSuperior}>
          <div className={styles.titular}>
            <h1 id="ejecucion-titulo" className={styles.titulo}>
              Ejecucion #{ejecucion.id}
            </h1>
          </div>
          <div className={styles.insignias}>
            <span className={styles.resultado} data-resultado={estadoResultado}>
              {etiquetaResultadoEjecucion(ejecucion.resultado)}
            </span>
          </div>
        </div>

        <dl className={styles.metadatos}>
          <div className={styles.dato}>
            <dt className={styles.datoEtiqueta}>Inicio</dt>
            <dd className={styles.datoValor}>
              <time className={styles.fecha} dateTime={ejecucion.inicio.toISOString()}>
                {formatearFechaEjecucion(ejecucion.inicio)}
              </time>
            </dd>
          </div>

          <div className={styles.dato}>
            <dt className={styles.datoEtiqueta}>Fin</dt>
            <dd className={styles.datoValor}>
              {ejecucion.fin ? (
                <time className={styles.fecha} dateTime={ejecucion.fin.toISOString()}>
                  {formatearFechaEjecucion(ejecucion.fin)}
                </time>
              ) : (
                <span className={styles.valorSecundario}>En curso</span>
              )}
            </dd>
          </div>

          <div className={styles.dato}>
            <dt className={styles.datoEtiqueta}>Duracion</dt>
            <dd className={styles.datoValor}>
              <span className={styles.valorNumerico}>
                {formatearDuracion(ejecucion.duracionMs)}
              </span>
            </dd>
          </div>

          <div className={styles.dato}>
            <dt className={styles.datoEtiqueta}>Resultado</dt>
            <dd className={styles.datoValor}>{etiquetaResultadoEjecucion(ejecucion.resultado)}</dd>
          </div>
        </dl>
      </header>

      <section className={styles.tarjeta} aria-labelledby="resumen-pasada-titulo">
        <h2 id="resumen-pasada-titulo" className={styles.subtitulo}>
          Resumen de la pasada
        </h2>

        <dl className={styles.contadores}>
          <div className={styles.contador}>
            <dt className={styles.datoEtiqueta}>Ofertas nuevas</dt>
            <dd className={styles.contadorValor}>{ejecucion.ofertasNuevasTotal}</dd>
          </div>
          <div className={styles.contador}>
            <dt className={styles.datoEtiqueta}>Puntuadas en la pasada</dt>
            <dd className={styles.contadorValor}>{ejecucion.puntuacion.puntuadas}</dd>
          </div>
          <div className={styles.contador}>
            <dt className={styles.datoEtiqueta}>Rechazadas por el agente</dt>
            <dd className={styles.contadorValor}>{ejecucion.puntuacion.rechazadasPorAgente}</dd>
          </div>
          <div className={styles.contador}>
            <dt className={styles.datoEtiqueta}>Nuevas sin puntuar</dt>
            <dd className={styles.contadorValor}>{ejecucion.puntuacion.nuevasSinPuntuar}</dd>
          </div>
          <div className={styles.contador}>
            <dt className={styles.datoEtiqueta}>Errores</dt>
            <dd className={styles.contadorValor}>{totalErrores}</dd>
          </div>
          <div className={styles.contador}>
            <dt className={styles.datoEtiqueta}>Avisos</dt>
            <dd className={styles.contadorValor}>{totalAvisos}</dd>
          </div>
        </dl>

        <p className={styles.notaAlcance}>
          Las ofertas desaparecidas y las descartadas por reglas deterministas no se registran
          todavia por ejecucion.
        </p>
      </section>

      <section className={styles.tarjeta} aria-labelledby="errores-titulo">
        <h2 id="errores-titulo" className={styles.subtitulo}>
          Errores y avisos ({ejecucion.errores.length})
        </h2>

        {ejecucion.errores.length === 0 ? (
          <p className={styles.vacioTexto}>
            No se registraron errores ni avisos en esta ejecucion.
          </p>
        ) : (
          <div className={styles.tablaContenedor}>
            <table className={styles.tabla}>
              <thead>
                <tr>
                  <th scope="col">Empresa</th>
                  <th scope="col">Tipo</th>
                  <th scope="col">Mensaje</th>
                </tr>
              </thead>
              <tbody>
                {ejecucion.errores.map((error, indice) => (
                  <tr key={`${error.empresaId}-${error.codigo}-${indice}`}>
                    <td data-label="Empresa">
                      <span className={styles.empresaError}>{etiquetaEmpresaError(error)}</span>
                    </td>
                    <td data-label="Tipo">
                      <span
                        className={styles.tipoError}
                        data-tipo={error.esAviso ? "aviso" : "error"}
                      >
                        {textoErrorEjecucion(error.codigo)}
                      </span>
                    </td>
                    <td data-label="Mensaje">
                      <span className={styles.mensajeError}>{error.mensaje}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className={styles.tarjeta} aria-labelledby="ofertas-nuevas-titulo">
        <h2 id="ofertas-nuevas-titulo" className={styles.subtitulo}>
          Ofertas nuevas ({ejecucion.ofertasNuevasTotal})
        </h2>

        {ejecucion.ofertasNuevas.length === 0 ? (
          <p className={styles.vacioTexto}>
            No se detectaron ofertas nuevas en esta ejecucion.
          </p>
        ) : (
          <>
            {hayRecorteOfertas ? (
              <p className={styles.notaAlcance}>
                Mostrando las {ejecucion.ofertasNuevas.length} primeras de{" "}
                {ejecucion.ofertasNuevasTotal} ofertas nuevas.
              </p>
            ) : null}

            <div className={styles.tablaContenedor}>
              <table className={styles.tablaOfertas}>
                <thead>
                  <tr>
                    <th scope="col">Puesto</th>
                    <th scope="col">Empresa</th>
                    <th scope="col">Ubicacion</th>
                    <th scope="col">Puntuacion</th>
                    <th scope="col">Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {ejecucion.ofertasNuevas.map((oferta) => {
                    const puntuacion = clasificarPuntuacion(oferta.puntuacion);
                    return (
                      <tr key={oferta.id}>
                        <td className={styles.celdaTitulo} data-label="Puesto">
                          <EnlaceFila
                            className={styles.enlaceOferta}
                            href={`/ofertas/${oferta.id}`}
                          >
                            {oferta.titulo}
                          </EnlaceFila>
                          {oferta.desaparecida ? (
                            <span className={styles.etiquetaDesaparecida}>Desaparecida</span>
                          ) : null}
                        </td>
                        <td data-label="Empresa">{oferta.empresaNombre}</td>
                        <td data-label="Ubicacion">
                          <span
                            className={oferta.ubicacion ? undefined : styles.valorSecundario}
                          >
                            {oferta.ubicacion ?? "Sin indicar"}
                          </span>
                        </td>
                        <td data-label="Puntuacion">
                          <span className={styles.puntuacion} data-nivel={puntuacion.nivel}>
                            {puntuacion.texto}
                          </span>
                        </td>
                        <td data-label="Estado">
                          <span className={styles.estado} data-estado={oferta.estado}>
                            {etiquetaEstado(oferta.estado)}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </article>
  );
}
