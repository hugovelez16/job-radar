import type {
  FilaListaOfertas,
  ModalidadFiltrable,
  OrdenOfertas,
  ZonaUbicacion,
} from "@job-radar/db";
import {
  acortarResumen,
  clasificarPuntuacion,
  construirUrlOfertas,
  ESTADO_FILTRO_TODAS,
  ESTADOS_OFERTA,
  ETIQUETA_FILTRO_POR_DEFECTO,
  etiquetaEstado,
  etiquetaFiltroEstado,
  etiquetaModalidad,
  etiquetaOrden,
  etiquetaZona,
  formatearCifra,
  formatearSueldoEstructurado,
  MAX_BUSQUEDA,
  MAX_SUELDO_MINIMO,
  MODALIDADES_OFERTA,
  ORDEN_POR_DEFECTO,
  ORDENES_LISTA,
  ZONAS_LISTA,
  type FiltroEstadoOfertas,
} from "../lib/ofertas/listado";
import { EnlaceFila } from "./enlace-fila";
import styles from "./lista-ofertas.module.css";
import { Selector } from "./selector";

export interface PropsListaOfertas {
  filas: FilaListaOfertas[];
  total: number;
  pagina: number;
  porPagina: number;
  estado?: FiltroEstadoOfertas;
  q: string;
  modalidad?: ModalidadFiltrable;
  zona?: ZonaUbicacion;
  sueldoMinimo?: number;
  orden?: OrdenOfertas;
  ofertasOcultas?: number;
}

function textoTotal(total: number): string {
  return total === 1 ? "1 oferta" : `${total} ofertas`;
}

function textoOcultas(cantidad: number): string {
  return cantidad === 1
    ? "1 oferta descartada o rechazada"
    : `${cantidad} ofertas descartadas o rechazadas`;
}

function descripcionFiltrosActivos(opciones: {
  estado?: FiltroEstadoOfertas;
  modalidad?: ModalidadFiltrable;
  zona?: ZonaUbicacion;
  sueldoMinimo?: number;
  q: string;
}): string {
  const partes: string[] = [];
  if (opciones.estado) {
    partes.push(`(estado: ${etiquetaFiltroEstado(opciones.estado)})`);
  }
  if (opciones.modalidad) {
    const etiqueta = etiquetaModalidad(opciones.modalidad);
    if (etiqueta) {
      partes.push(`(modalidad: ${etiqueta})`);
    }
  }
  if (opciones.zona) {
    const etiqueta = etiquetaZona(opciones.zona);
    if (etiqueta) {
      partes.push(`(zona: ${etiqueta})`);
    }
  }
  if (opciones.sueldoMinimo) {
    partes.push(`(sueldo minimo: ${formatearCifra(opciones.sueldoMinimo)} EUR)`);
  }
  if (opciones.q !== "") {
    partes.push(`con la busqueda "${opciones.q}"`);
  }
  return partes.length > 0 ? ` ${partes.join(" ")}` : "";
}

export function ListaOfertas({
  filas,
  total,
  pagina,
  porPagina,
  estado,
  q,
  modalidad,
  zona,
  sueldoMinimo,
  orden = ORDEN_POR_DEFECTO,
  ofertasOcultas = 0,
}: PropsListaOfertas) {
  const hayFiltros =
    Boolean(estado) || q !== "" || Boolean(modalidad) || Boolean(zona) || Boolean(sueldoMinimo);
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
          <Selector
            id="estado"
            name="estado"
            etiqueta="Estado"
            defaultValue={estado ?? ""}
            opciones={[
              { valor: "", etiqueta: ETIQUETA_FILTRO_POR_DEFECTO },
              ...ESTADOS_OFERTA.map((valor) => ({ valor, etiqueta: etiquetaEstado(valor) })),
              {
                valor: ESTADO_FILTRO_TODAS,
                etiqueta: etiquetaFiltroEstado(ESTADO_FILTRO_TODAS),
              },
            ]}
          />
        </div>

        <div className={styles.campoModalidad}>
          <label className={styles.etiqueta} htmlFor="modalidad">
            Modalidad
          </label>
          <Selector
            id="modalidad"
            name="modalidad"
            etiqueta="Modalidad"
            defaultValue={modalidad ?? ""}
            opciones={[
              { valor: "", etiqueta: "Todas" },
              ...MODALIDADES_OFERTA.map((valor) => ({
                valor,
                etiqueta: etiquetaModalidad(valor) ?? valor,
              })),
            ]}
          />
        </div>

        <div className={styles.campoZona}>
          <label className={styles.etiqueta} htmlFor="zona">
            Zona
          </label>
          <Selector
            id="zona"
            name="zona"
            etiqueta="Zona"
            defaultValue={zona ?? ""}
            opciones={[
              { valor: "", etiqueta: "Todas" },
              ...ZONAS_LISTA.map((valor) => ({ valor, etiqueta: etiquetaZona(valor) ?? valor })),
            ]}
          />
        </div>

        <div className={styles.campoSueldo}>
          <label className={styles.etiqueta} htmlFor="sueldo">
            Sueldo anual minimo (EUR)
          </label>
          <input
            id="sueldo"
            name="sueldo"
            type="number"
            min={1}
            max={MAX_SUELDO_MINIMO}
            step={1}
            {...{ inputmode: "numeric" }}
            defaultValue={sueldoMinimo ?? ""}
            placeholder="Ej. 40000"
            className={styles.entrada}
          />
        </div>

        <div className={styles.campoOrden}>
          <label className={styles.etiqueta} htmlFor="orden">
            Ordenar por
          </label>
          <Selector
            id="orden"
            name="orden"
            etiqueta="Ordenar por"
            defaultValue={orden}
            opciones={ORDENES_LISTA.map((valor) => ({ valor, etiqueta: etiquetaOrden(valor) }))}
          />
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
          {!hayFiltros && ofertasOcultas > 0 ? (
            <>
              <h2 className={styles.vacioTitulo}>Solo hay ofertas descartadas o rechazadas</h2>
              <p className={styles.vacioTexto}>
                Hay {textoOcultas(ofertasOcultas)} que se{" "}
                {ofertasOcultas === 1 ? "oculta" : "ocultan"} por defecto. Puedes abrir ese
                filtro para {ofertasOcultas === 1 ? "revisarla" : "revisarlas"} o cambiar su
                estado.
              </p>
              <div className={styles.vacioAccion}>
                <a
                  href={construirUrlOfertas({ estado: ESTADO_FILTRO_TODAS })}
                  className={styles.botonPrimario}
                >
                  Ver descartadas y rechazadas
                </a>
              </div>
            </>
          ) : hayFiltros && !estado && ofertasOcultas > 0 ? (
            <>
              <h2 className={styles.vacioTitulo}>No hay ofertas que coincidan</h2>
              <p className={styles.vacioTexto}>
                No se han encontrado ofertas activas
                {descripcionFiltrosActivos({ modalidad, zona, sueldoMinimo, q })},
                pero hay {textoOcultas(ofertasOcultas)} que{" "}
                {ofertasOcultas === 1
                  ? "coincide y se oculta"
                  : "coinciden y se ocultan"}{" "}
                por defecto.
              </p>
              <div className={styles.vacioAccion}>
                <a
                  href={construirUrlOfertas({
                    estado: ESTADO_FILTRO_TODAS,
                    q,
                    modalidad,
                    zona,
                    sueldoMinimo,
                    orden,
                  })}
                  className={styles.botonPrimario}
                >
                  Ver descartadas y rechazadas
                </a>
                <a href="/ofertas" className={styles.botonSecundario}>
                  Quitar filtros
                </a>
              </div>
            </>
          ) : hayFiltros ? (
            <>
              <h2 className={styles.vacioTitulo}>No hay ofertas que coincidan</h2>
              <p className={styles.vacioTexto}>
                No se han encontrado ofertas para los criterios seleccionados
                {descripcionFiltrosActivos({ estado, modalidad, zona, sueldoMinimo, q })}. Prueba a ajustar los filtros
                o vuelve al listado principal.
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
                empresas aprobadas. El worker recoge ofertas automaticamente a las horas programadas; en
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
                  const textoModalidad = etiquetaModalidad(fila.modalidad);
                  const resumen = acortarResumen(fila.resumen);
                  const textoZona = etiquetaZona(fila.zonaUbicacion);
                  const sueldoEstructurado = formatearSueldoEstructurado(fila);
                  const textoSueldo = sueldoEstructurado ?? fila.sueldo;
                  return (
                    <tr key={fila.id}>
                      <td className={styles.celdaTitulo} data-label="Puesto">
                        <EnlaceFila className={styles.enlaceOferta} href={`/ofertas/${fila.id}`}>
                          {fila.titulo}
                        </EnlaceFila>
                        {resumen ? <p className={styles.resumen}>{resumen}</p> : null}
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
                        {textoModalidad ? (
                          <span className={styles.modalidad} data-modalidad={fila.modalidad}>
                            {textoModalidad}
                          </span>
                        ) : null}
                        {textoZona ? (
                          <span className={styles.zona} data-zona={fila.zonaUbicacion}>
                            {textoZona}
                          </span>
                        ) : null}
                      </td>
                      <td data-label="Sueldo">
                        <span
                          className={
                            textoSueldo
                              ? styles.valorTexto
                              : `${styles.valorTexto} ${styles.valorSecundario}`
                          }
                        >
                          {textoSueldo ?? "Sin indicar"}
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
                  href={construirUrlOfertas({
                    estado,
                    q,
                    modalidad,
                    zona,
                    sueldoMinimo,
                    orden,
                    pagina: pagina - 1,
                  })}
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
                  href={construirUrlOfertas({
                    estado,
                    q,
                    modalidad,
                    zona,
                    sueldoMinimo,
                    orden,
                    pagina: pagina + 1,
                  })}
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
