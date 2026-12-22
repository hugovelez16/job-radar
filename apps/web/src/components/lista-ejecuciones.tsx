import type { ErrorEjecucionListado, FilaListaEjecuciones } from "@job-radar/db";
import {
  construirUrlEjecuciones,
  etiquetaResultadoEjecucion,
  formatearDuracion,
  formatearFechaEjecucion,
  textoErrorEjecucion,
} from "../lib/ejecuciones/listado";
import { EnlaceFila } from "./enlace-fila";
import styles from "./lista-ejecuciones.module.css";

export interface PropsListaEjecuciones {
  filas: FilaListaEjecuciones[];
  total: number;
  pagina: number;
  porPagina: number;
}

function textoTotal(total: number): string {
  return total === 1 ? "1 ejecucion" : `${total} ejecuciones`;
}

function etiquetaEmpresaError(error: ErrorEjecucionListado): string {
  if (error.empresaNombre) {
    return error.empresaNombre;
  }
  if (error.empresaId === 0) {
    return "General";
  }
  return `Empresa #${error.empresaId}`;
}

function descripcionError(error: ErrorEjecucionListado): string {
  const base = textoErrorEjecucion(error.codigo);
  return error.ocurrencias > 1 ? `${base} (${error.ocurrencias})` : base;
}

export function ListaEjecuciones({
  filas,
  total,
  pagina,
  porPagina,
}: PropsListaEjecuciones) {
  const totalPaginas = Math.max(1, Math.ceil(total / porPagina));
  const tieneAnterior = pagina > 1;
  const tieneSiguiente = pagina < totalPaginas;
  const inicio = total === 0 ? 0 : (pagina - 1) * porPagina + 1;
  const fin = Math.min(total, inicio + filas.length - 1);

  return (
    <section className={styles.pagina} aria-labelledby="ejecuciones-titulo">
      <div className={styles.cabeceraPagina}>
        <h1 id="ejecuciones-titulo" className={styles.titulo}>
          Ejecuciones
        </h1>
        <p className={styles.resumenTotal}>
          {total === 0
            ? "0 ejecuciones"
            : `Mostrando ${inicio}-${fin} de ${textoTotal(total)}`}
        </p>
      </div>

      {filas.length === 0 ? (
        <div className={styles.vacio} role="status">
          <h2 className={styles.vacioTitulo}>Todavia no hay ejecuciones</h2>
          <p className={styles.vacioTexto}>
            Todavia no se ha registrado ninguna pasada del worker. El worker revisa las empresas
            aprobadas automaticamente a las horas programadas; en entorno local puedes lanzar una pasada a
            demanda para comprobar que el sistema esta recogiendo ofertas.
          </p>
        </div>
      ) : (
        <>
          <div className={styles.tablaContenedor}>
            <table className={styles.tabla}>
              <thead>
                <tr>
                  <th scope="col">Inicio</th>
                  <th scope="col">Duracion</th>
                  <th scope="col">Resultado</th>
                  <th scope="col">Ofertas nuevas</th>
                  <th scope="col">Errores por empresa</th>
                </tr>
              </thead>
              <tbody>
                {filas.map((fila) => {
                  const estadoResultado = fila.resultado ?? "en_curso";
                  return (
                    <tr key={fila.id}>
                      <td className={styles.celdaInicio} data-label="Inicio">
                        <EnlaceFila
                          className={styles.enlaceEjecucion}
                          href={`/ejecuciones/${fila.id}`}
                        >
                          <time
                            className={styles.fechaInicio}
                            dateTime={fila.inicio.toISOString()}
                          >
                            {formatearFechaEjecucion(fila.inicio)}
                          </time>
                        </EnlaceFila>
                      </td>
                      <td data-label="Duracion">
                        <span className={styles.valorNumerico}>
                          {formatearDuracion(fila.duracionMs)}
                        </span>
                      </td>
                      <td data-label="Resultado">
                        <span className={styles.resultado} data-resultado={estadoResultado}>
                          {etiquetaResultadoEjecucion(fila.resultado)}
                        </span>
                      </td>
                      <td data-label="Ofertas nuevas">
                        <span className={styles.valorNumerico}>{fila.ofertasNuevas}</span>
                      </td>
                      <td className={styles.celdaErrores} data-label="Errores por empresa">
                        {fila.errores.length === 0 ? (
                          <span className={styles.valorSecundario}>Sin errores</span>
                        ) : (
                          <ul className={styles.listaErrores}>
                            {fila.errores.map((error) => (
                              <li
                                key={`${error.empresaId}-${error.codigo}`}
                                className={styles.itemError}
                              >
                                <span className={styles.empresaError}>
                                  {etiquetaEmpresaError(error)}:
                                </span>
                                <span
                                  className={styles.textoError}
                                  data-tipo={error.esAviso ? "aviso" : "error"}
                                >
                                  {descripcionError(error)}
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <nav className={styles.paginacion} aria-label="Paginacion de ejecuciones">
            <p className={styles.paginacionInfo}>
              Pagina {pagina} de {totalPaginas} ({textoTotal(total)})
            </p>
            <div className={styles.paginacionControles}>
              {tieneAnterior ? (
                <a
                  className={styles.botonSecundario}
                  href={construirUrlEjecuciones(pagina - 1)}
                  rel="prev"
                >
                  Anterior
                </a>
              ) : (
                <span className={styles.paginaDeshabilitada} aria-disabled="true">
                  Anterior
                </span>
              )}

              {tieneSiguiente ? (
                <a
                  className={styles.botonSecundario}
                  href={construirUrlEjecuciones(pagina + 1)}
                  rel="next"
                >
                  Siguiente
                </a>
              ) : (
                <span className={styles.paginaDeshabilitada} aria-disabled="true">
                  Siguiente
                </span>
              )}
            </div>
          </nav>
        </>
      )}
    </section>
  );
}
