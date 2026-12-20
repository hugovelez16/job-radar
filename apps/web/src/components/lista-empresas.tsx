import type { EstadoEmpresa, FilaListaEmpresas } from "@job-radar/db";
import {
  construirUrlEmpresas,
  ESTADOS_EMPRESA,
  etiquetaAts,
  etiquetaEstadoEmpresa,
  etiquetaResultadoPasada,
  formatearFechaPasada,
  tieneConectorAts,
} from "../lib/empresas/listado";
import { AccionesEmpresa, type AccionDecisionEmpresa } from "./acciones-empresa";
import { EnlaceFila } from "./enlace-fila";
import styles from "./lista-empresas.module.css";

export interface PropsListaEmpresas {
  filas: FilaListaEmpresas[];
  total: number;
  pagina: number;
  porPagina: number;
  estado?: EstadoEmpresa;
  accionDecidir: AccionDecisionEmpresa;
}

function textoTotal(total: number): string {
  return total === 1 ? "1 empresa" : `${total} empresas`;
}

export function ListaEmpresas({
  filas,
  total,
  pagina,
  porPagina,
  estado,
  accionDecidir,
}: PropsListaEmpresas) {
  const hayFiltro = Boolean(estado);
  const totalPaginas = Math.max(1, Math.ceil(total / porPagina));
  const tieneAnterior = pagina > 1;
  const tieneSiguiente = pagina < totalPaginas;
  const inicio = total === 0 ? 0 : (pagina - 1) * porPagina + 1;
  const fin = Math.min(total, inicio + filas.length - 1);

  return (
    <section className={styles.pagina} aria-labelledby="empresas-titulo">
      <div className={styles.cabeceraPagina}>
        <h1 id="empresas-titulo" className={styles.titulo}>
          Empresas
        </h1>
        <p className={styles.resumenTotal}>
          {total === 0
            ? "0 empresas"
            : `Mostrando ${inicio}-${fin} de ${textoTotal(total)}`}
        </p>
      </div>

      <form className={styles.barraFiltros} method="GET" action="/empresas" role="search">
        <div className={styles.campoEstado}>
          <label className={styles.etiqueta} htmlFor="estado">
            Estado
          </label>
          <select id="estado" name="estado" defaultValue={estado ?? ""} className={styles.selector}>
            <option value="">Todas</option>
            {ESTADOS_EMPRESA.map((valor) => (
              <option key={valor} value={valor}>
                {etiquetaEstadoEmpresa(valor)}
              </option>
            ))}
          </select>
        </div>

        <div className={styles.accionesFiltro}>
          <button type="submit" className={styles.botonPrimario}>
            Filtrar
          </button>
          {hayFiltro ? (
            <a href="/empresas" className={styles.botonSecundario}>
              Limpiar
            </a>
          ) : null}
        </div>
      </form>

      {filas.length === 0 ? (
        <div className={styles.vacio} role="status">
          {hayFiltro && estado ? (
            <>
              <h2 className={styles.vacioTitulo}>No hay empresas en este estado</h2>
              <p className={styles.vacioTexto}>
                No hay ninguna empresa en estado {etiquetaEstadoEmpresa(estado).toLowerCase()}.
                Puedes quitar el filtro para revisar todas las empresas registradas.
              </p>
              <div className={styles.vacioAccion}>
                <a href="/empresas" className={styles.botonPrimario}>
                  Ver todas las empresas
                </a>
              </div>
            </>
          ) : (
            <>
              <h2 className={styles.vacioTitulo}>Todavia no hay empresas</h2>
              <p className={styles.vacioTexto}>
                Aun no se han registrado empresas para vigilar. El worker siembra las empresas del
                perfil al arrancar y propone nuevas candidatas cada semana; en entorno local puedes
                cargar los datos de ejemplo.
              </p>
            </>
          )}
        </div>
      ) : (
        <>
          <div className={styles.tablaContenedor}>
            <table className={styles.tabla}>
              <thead>
                <tr>
                  <th scope="col">Empresa</th>
                  <th scope="col">ATS</th>
                  <th scope="col">Estado</th>
                  <th scope="col">Ofertas activas</th>
                  <th scope="col">Ultima pasada</th>
                  <th scope="col">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {filas.map((fila) => {
                  const aprobadaSinConector =
                    fila.estado === "aprobada" && !tieneConectorAts(fila.ats, fila.atsSlug);

                  return (
                    <tr key={fila.id}>
                      <td className={styles.celdaNombre} data-label="Empresa">
                        <div className={styles.bloqueNombre}>
                          <EnlaceFila
                            className={styles.enlaceEmpresa}
                            href={`/empresas/${fila.id}`}
                          >
                            {fila.nombre}
                          </EnlaceFila>
                          {aprobadaSinConector ? (
                            <div
                              className={styles.avisoConector}
                              data-aviso-conector="true"
                              role="note"
                            >
                              <span className={styles.avisoConectorTitulo}>Sin conector</span>
                              <span>
                                {fila.ats
                                  ? `No se recogen ofertas: ${etiquetaAts(fila.ats)} no tiene conector todavia.`
                                  : "No se recogen ofertas: falta configurar el ATS y el slug."}
                              </span>
                            </div>
                          ) : null}
                        </div>
                      </td>
                      <td data-label="ATS">
                        <span
                          className={
                            fila.ats
                              ? styles.valorTexto
                              : `${styles.valorTexto} ${styles.valorSecundario}`
                          }
                        >
                          {etiquetaAts(fila.ats)}
                        </span>
                      </td>
                      <td data-label="Estado">
                        <span className={styles.estado} data-estado={fila.estado}>
                          {etiquetaEstadoEmpresa(fila.estado)}
                        </span>
                      </td>
                      <td data-label="Ofertas activas">
                        <span className={styles.valorNumerico}>{fila.ofertasActivas}</span>
                      </td>
                      <td data-label="Ultima pasada">
                        {aprobadaSinConector && fila.ultimaPasadaResultado !== "error" ? (
                          <span className={styles.valorSecundario}>No operativa</span>
                        ) : fila.ultimaPasadaFecha && fila.ultimaPasadaResultado ? (
                          <div className={styles.bloquePasada}>
                            <span
                              className={styles.resultado}
                              data-resultado={fila.ultimaPasadaResultado}
                            >
                              {etiquetaResultadoPasada(fila.ultimaPasadaResultado)}
                            </span>
                            <time
                              className={styles.fechaPasada}
                              dateTime={fila.ultimaPasadaFecha.toISOString()}
                            >
                              {formatearFechaPasada(fila.ultimaPasadaFecha)}
                            </time>
                          </div>
                        ) : (
                          <span className={styles.valorSecundario}>
                            {etiquetaResultadoPasada(null)}
                          </span>
                        )}
                      </td>
                      <td data-label="Acciones">
                        {fila.estado === "candidata" ? (
                          <AccionesEmpresa
                            empresaId={fila.id}
                            nombre={fila.nombre}
                            accion={accionDecidir}
                          />
                        ) : (
                          <span className={styles.valorSecundario}>Sin acciones</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <nav className={styles.paginacion} aria-label="Paginacion de empresas">
            <p className={styles.paginacionInfo}>
              Pagina {pagina} de {totalPaginas} ({textoTotal(total)})
            </p>
            <div className={styles.paginacionControles}>
              {tieneAnterior ? (
                <a
                  className={styles.botonSecundario}
                  href={construirUrlEmpresas({ estado, pagina: pagina - 1 })}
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
                  href={construirUrlEmpresas({ estado, pagina: pagina + 1 })}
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
