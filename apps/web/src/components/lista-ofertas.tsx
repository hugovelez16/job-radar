import type { EstadoListaOferta, FilaListaOfertas } from "@job-radar/db";
import {
  clasificarPuntuacion,
  construirUrlOfertas,
  ESTADOS_OFERTA,
  etiquetaEstado,
  MAX_BUSQUEDA,
} from "../lib/ofertas/listado";
import styles from "./lista-ofertas.module.css";

export interface PropsListaOfertas {
  filas: FilaListaOfertas[];
  total: number;
  pagina: number;
  porPagina: number;
  estado?: EstadoListaOferta;
  q: string;
}

function textoTotal(total: number): string {
  return total === 1 ? "1 oferta" : `${total} ofertas`;
}

export function ListaOfertas({
  filas,
  total,
  pagina,
  porPagina,
  estado,
  q,
}: PropsListaOfertas) {
  const hayFiltros = Boolean(estado) || q !== "";
  const totalPaginas = Math.max(1, Math.ceil(total / porPagina));
  const tieneAnterior = pagina > 1;
  const tieneSiguiente = pagina < totalPaginas;
  const inicio = total === 0 ? 0 : (pagina - 1) * porPagina + 1;
  const fin = Math.min(total, inicio + filas.length - 1);

  return (
    <section className={styles.pagina} aria-labelledby="ofertas-titulo">
      <div className={styles.cabeceraPagina}>
        <h1 id="ofertas-titulo" className={styles.titulo}>
          Ofertas
        </h1>
        <p className={styles.resumenTotal}>
          {total === 0
            ? "0 ofertas"
            : `Mostrando ${inicio}-${fin} de ${textoTotal(total)}`}
        </p>
      </div>

      <form className={styles.barraFiltros} method="GET" action="/ofertas" role="search">
        <div className={styles.campoBusqueda}>
          <label className={styles.etiqueta} htmlFor="q">
            Buscar por puesto o empresa
          </label>
          <input
            id="q"
            name="q"
            type="search"
            maxLength={MAX_BUSQUEDA}
            defaultValue={q}
            placeholder="Ej. DevOps, Platform, Airbus..."
            className={styles.entrada}
          />
        </div>

        <div className={styles.campoEstado}>
          <label className={styles.etiqueta} htmlFor="estado">
            Estado
          </label>
          <select id="estado" name="estado" defaultValue={estado ?? ""} className={styles.selector}>
            <option value="">Todos</option>
            {ESTADOS_OFERTA.map((valor) => (
              <option key={valor} value={valor}>
                {etiquetaEstado(valor)}
              </option>
            ))}
          </select>
        </div>

        <div className={styles.accionesFiltro}>
          <button type="submit" className={styles.botonPrimario}>
            Filtrar
          </button>
          {hayFiltros ? (
            <a href="/ofertas" className={styles.botonSecundario}>
              Limpiar
            </a>
          ) : null}
        </div>
      </form>

      {filas.length === 0 ? (
        <div className={styles.vacio} role="status">
          {hayFiltros ? (
            <>
              <h2 className={styles.vacioTitulo}>No hay ofertas que coincidan</h2>
              <p className={styles.vacioTexto}>
                No se han encontrado ofertas para los criterios seleccionados
                {estado ? ` (estado: ${etiquetaEstado(estado)})` : ""}
                {q ? ` con la busqueda "${q}"` : ""}. Prueba a ajustar los filtros o vuelve al
                listado completo.
              </p>
              <div className={styles.vacioAccion}>
                <a href="/ofertas" className={styles.botonPrimario}>
                  Quitar filtros
                </a>
              </div>
            </>
          ) : (
            <>
              <h2 className={styles.vacioTitulo}>Todavia no hay ofertas</h2>
              <p className={styles.vacioTexto}>
                Todavia no ha corrido ninguna pasada o no se han detectado ofertas activas en las
                empresas aprobadas. El worker recoge ofertas automaticamente dos veces al dia; en
                entorno local puedes lanzar una pasada a demanda o cargar los datos de ejemplo.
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
                  <th scope="col">Puesto</th>
                  <th scope="col">Empresa</th>
                  <th scope="col">Ubicacion</th>
                  <th scope="col">Sueldo</th>
                  <th scope="col">Puntuacion</th>
                  <th scope="col">Estado</th>
                </tr>
              </thead>
              <tbody>
                {filas.map((fila) => {
                  const puntuacion = clasificarPuntuacion(fila.puntuacion);
                  return (
                    <tr key={fila.id}>
                      <td className={styles.celdaTitulo} data-label="Puesto">
                        <a className={styles.enlaceOferta} href={`/ofertas/${fila.id}`}>
                          {fila.titulo}
                        </a>
                      </td>
                      <td data-label="Empresa">
                        <span className={styles.valorTexto}>{fila.empresa}</span>
                      </td>
                      <td data-label="Ubicacion">
                        <span
                          className={
                            fila.ubicacion
                              ? styles.valorTexto
                              : `${styles.valorTexto} ${styles.valorSecundario}`
                          }
                        >
                          {fila.ubicacion ?? "Sin indicar"}
                        </span>
                      </td>
                      <td data-label="Sueldo">
                        <span
                          className={
                            fila.sueldo
                              ? styles.valorTexto
                              : `${styles.valorTexto} ${styles.valorSecundario}`
                          }
                        >
                          {fila.sueldo ?? "Sin indicar"}
                        </span>
                      </td>
                      <td data-label="Puntuacion">
                        <span className={styles.puntuacion} data-nivel={puntuacion.nivel}>
                          {puntuacion.texto}
                        </span>
                      </td>
                      <td data-label="Estado">
                        <span className={styles.estado} data-estado={fila.estado}>
                          {etiquetaEstado(fila.estado)}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <nav className={styles.paginacion} aria-label="Paginacion de ofertas">
            <p className={styles.paginacionInfo}>
              Pagina {pagina} de {totalPaginas} ({textoTotal(total)})
            </p>
            <div className={styles.paginacionControles}>
              {tieneAnterior ? (
                <a
                  className={styles.botonSecundario}
                  href={construirUrlOfertas({ estado, q, pagina: pagina - 1 })}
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
                  href={construirUrlOfertas({ estado, q, pagina: pagina + 1 })}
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
