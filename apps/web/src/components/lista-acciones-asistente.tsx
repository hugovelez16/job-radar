import type { AsistenteAccion } from "@job-radar/db";
import styles from "./lista-acciones-asistente.module.css";

export const TEXTO_SIN_ACCIONES = "Todavia no hay acciones del asistente.";

const RUTA_ACCIONES = "/asistente/acciones";

const TEXTOS_TIPO: Record<AsistenteAccion["tipo"], string> = {
  cambiar_estado: "Cambiar estado",
  recalcular_puntuacion: "Recalcular puntuacion",
};

const TEXTOS_ESTADO: Record<AsistenteAccion["estado"], string> = {
  propuesta: "Pendiente",
  confirmada: "Confirmada",
  ejecutada: "Ejecutada",
  fallida: "Fallida",
  cancelada: "Cancelada",
  caducada: "Caducada",
  obsoleta: "Obsoleta",
};

const FORMATEADOR_FECHA_MADRID = new Intl.DateTimeFormat("es-ES", {
  timeZone: "Europe/Madrid",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

export function textoEstadoAccion(estado: AsistenteAccion["estado"]): string {
  return TEXTOS_ESTADO[estado];
}

// Los campos jsonb llegan como `unknown`: se leen sin asumir su forma.
function leerEstado(valor: unknown): string {
  if (typeof valor === "object" && valor !== null && !Array.isArray(valor)) {
    const estado = (valor as Record<string, unknown>).estado;
    if (typeof estado === "string" && estado !== "") {
      return estado;
    }
  }
  return "-";
}

export function detalleAccion(accion: AsistenteAccion): string {
  if (accion.tipo === "cambiar_estado") {
    return `${leerEstado(accion.estadoActual)} -> ${leerEstado(accion.parametros)}`;
  }
  return "-";
}

function urlPagina(pagina: number): string {
  return pagina <= 1 ? RUTA_ACCIONES : `${RUTA_ACCIONES}?pagina=${pagina}`;
}

interface Props {
  acciones: AsistenteAccion[];
  pagina: number;
  haySiguiente: boolean;
}

export function ListaAccionesAsistente({ acciones, pagina, haySiguiente }: Props) {
  return (
    <section className={styles.pagina} aria-labelledby="acciones-titulo">
      <header className={styles.cabecera}>
        <h1 id="acciones-titulo" className={styles.titulo}>
          Historial de acciones
        </h1>
        <a className={styles.enlaceVolver} href="/asistente">
          Volver al asistente
        </a>
      </header>

      {acciones.length === 0 ? (
        <p className={styles.vacio}>{TEXTO_SIN_ACCIONES}</p>
      ) : (
        <div className={styles.tablaContenedor}>
          <table className={styles.tabla}>
            <caption className={styles.soloLector}>Acciones propuestas por el asistente</caption>
            <thead>
              <tr>
                <th scope="col">Fecha</th>
                <th scope="col">Tipo</th>
                <th scope="col">Oferta</th>
                <th scope="col">Detalle</th>
                <th scope="col">Propuesta por</th>
                <th scope="col">Resultado</th>
              </tr>
            </thead>
            <tbody>
              {acciones.map((accion) => (
                <tr key={accion.id}>
                  <td>
                    <time dateTime={accion.creadaEn.toISOString()}>
                      {FORMATEADOR_FECHA_MADRID.format(accion.creadaEn)}
                    </time>
                  </td>
                  <td>{TEXTOS_TIPO[accion.tipo]}</td>
                  <td>
                    {accion.ofertaId === null ? (
                      accion.ofertaTitulo
                    ) : (
                      <a className={styles.enlace} href={`/ofertas/${accion.ofertaId}`}>
                        #{accion.ofertaId} {accion.ofertaTitulo}
                      </a>
                    )}
                  </td>
                  <td>{detalleAccion(accion)}</td>
                  <td>Asistente</td>
                  <td>
                    <span className={styles.estado}>{textoEstadoAccion(accion.estado)}</span>
                    {accion.resultado !== null && accion.resultado !== "" ? (
                      <p className={styles.resultado}>{accion.resultado}</p>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <nav className={styles.paginacion} aria-label="Paginacion de acciones">
        <p className={styles.paginacionInfo}>Pagina {pagina}</p>
        <div className={styles.paginacionControles}>
          {pagina > 1 ? (
            <a className={styles.botonSecundario} href={urlPagina(pagina - 1)} rel="prev">
              Anterior
            </a>
          ) : (
            <span className={styles.paginaDeshabilitada} aria-disabled="true">
              Anterior
            </span>
          )}
          {haySiguiente ? (
            <a className={styles.botonSecundario} href={urlPagina(pagina + 1)} rel="next">
              Siguiente
            </a>
          ) : (
            <span className={styles.paginaDeshabilitada} aria-disabled="true">
              Siguiente
            </span>
          )}
        </div>
      </nav>
    </section>
  );
}
