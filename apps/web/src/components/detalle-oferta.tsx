import {
  estadoOfertaEnum,
  type DesglosePuntuacion,
  type DetalleOferta as DatosDetalleOferta,
  type EstadoDetalleOferta as EstadoOferta,
} from "@job-radar/db";
import { MAX_NOTA, separarNotas } from "../lib/ofertas/formulario";
import { clasificarPuntuacion, etiquetaEstado, etiquetaModalidad } from "../lib/ofertas/listado";
import styles from "./detalle-oferta.module.css";

const ESTADOS = estadoOfertaEnum.enumValues;
const ESTADOS_RAPIDOS = ["interesa", "aplicada", "descartada"] as const;

// Etiquetas legibles de las variables y penalizaciones del baremo. Una clave desconocida se muestra tal cual.
const ETIQUETAS_DESGLOSE = new Map<string, string>([
  ["puesto", "Puesto"],
  ["aprendizaje", "Aprendizaje"],
  ["ubicacion", "Ubicacion"],
  ["ambitos", "Ambitos"],
  ["sueldo", "Sueldo"],
  ["tipo_empresa", "Tipo de empresa"],
  ["contrato", "Contrato"],
  ["experiencia", "Experiencia"],
  ["idioma_no_compatible", "Idioma no compatible"],
  ["region_no_compatible", "Region no compatible"],
  ["huso_no_compatible", "Huso no compatible"],
]);

interface Props {
  oferta: DatosDetalleOferta;
  error?: string;
}

// Solo se enlaza la url original si es http o https; cualquier otro esquema se ignora.
function esUrlWeb(url: string): boolean {
  return /^https?:\/\//.test(url);
}

function etiquetaDesglose(clave: string): string {
  return ETIQUETAS_DESGLOSE.get(clave) ?? clave;
}

function porcentaje(factor: number): string {
  return `${Math.round(factor * 100)} %`;
}

interface FormularioRapidoProps {
  ruta: string;
  estado: EstadoOferta;
  etiqueta: string;
  activo: boolean;
  nota: string;
  cvEnviado: string;
}

// Cambio de estado con un clic: POST a la ruta de guardado con el estado y los campos existentes.
function FormularioRapido({ ruta, estado, etiqueta, activo, nota, cvEnviado }: FormularioRapidoProps) {
  return (
    <form className={styles.formRapido} method="POST" action={ruta}>
      <input type="hidden" name="estado" value={estado} />
      <input type="hidden" name="cvEnviado" value={cvEnviado} />
      <input type="hidden" name="nota" value={nota} />
      <button type="submit" className={styles.botonRapido} aria-pressed={activo}>
        {etiqueta}
      </button>
    </form>
  );
}

function SeccionDesglose({ desglose }: { desglose: DesglosePuntuacion }) {
  return (
    <section className={styles.tarjeta} aria-labelledby="desglose-titulo">
      <h2 id="desglose-titulo" className={styles.subtitulo}>
        Desglose de la puntuacion
      </h2>
      <div className={styles.tablaContenedor}>
        <table className={styles.tabla}>
          <thead>
            <tr>
              <th scope="col">Variable</th>
              <th scope="col" className={styles.numero}>
                Peso
              </th>
              <th scope="col" className={styles.numero}>
                Factor
              </th>
              <th scope="col" className={styles.numero}>
                Puntos
              </th>
              <th scope="col">Detalle</th>
            </tr>
          </thead>
          <tbody>
            {desglose.variables.map((variable, indice) => (
              <tr key={`variable-${indice}`}>
                <td>{etiquetaDesglose(variable.variable)}</td>
                <td className={styles.numero}>{variable.peso}</td>
                <td className={styles.numero}>{porcentaje(variable.factor)}</td>
                <td className={styles.numero}>{variable.puntos}</td>
                <td>{variable.detalle}</td>
              </tr>
            ))}
            {desglose.penalizaciones.map((penalizacion, indice) => (
              <tr key={`penalizacion-${indice}`} className={styles.penalizacion}>
                <td>{etiquetaDesglose(penalizacion.variable)}</td>
                <td className={styles.numero} />
                <td className={styles.numero} />
                <td className={styles.numero}>{`-${penalizacion.puntos}`}</td>
                <td>{penalizacion.detalle}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Total</th>
              <td className={styles.numero} />
              <td className={styles.numero} />
              <td className={styles.numero}>{desglose.total}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}

export function DetalleOferta({ oferta, error }: Props) {
  const { nota, cvEnviado } = separarNotas(oferta.notas);
  const puntuacion = clasificarPuntuacion(oferta.puntuacion);
  const textoModalidad = etiquetaModalidad(oferta.modalidad);
  const rutaGuardado = `/api/ofertas/${oferta.id}`;
  // Las filas anteriores al baremo tienen desglose null; una forma inesperada no se pinta.
  const desglose = Array.isArray(oferta.desglose?.variables) ? oferta.desglose : null;

  return (
    <article className={styles.articulo}>
      <header className={styles.cabecera}>
        <div className={styles.cabeceraSuperior}>
          <div className={styles.titular}>
            <h1 className={styles.titulo}>{oferta.titulo}</h1>
            <p className={styles.empresa}>{oferta.empresa}</p>
          </div>
          <div className={styles.insignias}>
            <span className={styles.puntuacion} data-nivel={puntuacion.nivel}>
              {puntuacion.texto}
            </span>
            <span className={styles.estado} data-estado={oferta.estado}>
              {etiquetaEstado(oferta.estado)}
            </span>
          </div>
        </div>

        {oferta.desaparecida ? (
          <p className={styles.avisoDesaparecida} role="status">
            Esta oferta ya no aparece en el portal.
          </p>
        ) : null}

        <dl className={styles.metadatos}>
          <div className={styles.dato}>
            <dt>Ubicacion</dt>
            <dd>
              {oferta.ubicacion ?? "Sin indicar"}
              {textoModalidad ? ` (${textoModalidad})` : ""}
            </dd>
          </div>
          <div className={styles.dato}>
            <dt>Sueldo</dt>
            <dd>{oferta.sueldo ?? "Sin indicar"}</dd>
          </div>
          <div className={styles.dato}>
            <dt>Primera vez vista</dt>
            <dd>{oferta.primeraVez.toISOString().slice(0, 10)}</dd>
          </div>
          <div className={styles.dato}>
            <dt>Ultima vez vista</dt>
            <dd>{oferta.ultimaVez.toISOString().slice(0, 10)}</dd>
          </div>
          <div className={styles.dato}>
            <dt>Puntuacion</dt>
            <dd>{oferta.puntuacion ?? "Sin puntuar"}</dd>
          </div>
          {oferta.motivo !== null ? (
            <div className={`${styles.dato} ${styles.motivo}`}>
              <dt>Motivo</dt>
              <dd>{oferta.motivo}</dd>
            </div>
          ) : null}
        </dl>

        {esUrlWeb(oferta.url) ? (
          <div className={styles.accionesCabecera}>
            <a
              className={styles.enlaceOriginal}
              href={oferta.url}
              rel="noopener noreferrer"
              target="_blank"
            >
              <span>Ver oferta original</span>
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
          </div>
        ) : null}
      </header>

      <div className={styles.cuerpo}>
        <section className={styles.tarjeta} aria-labelledby="descripcion-titulo">
          <h2 id="descripcion-titulo" className={styles.subtitulo}>
            Descripcion
          </h2>
          <pre className={styles.descripcion}>{oferta.texto}</pre>
        </section>

        {desglose !== null ? <SeccionDesglose desglose={desglose} /> : null}

        <aside className={`${styles.tarjeta} ${styles.panelSeguimiento}`} aria-labelledby="seguimiento-titulo">
          <h2 id="seguimiento-titulo" className={styles.subtitulo}>
            Seguimiento
          </h2>

          <div className={styles.bloqueRapido}>
            <p className={styles.etiquetaBloque}>Cambio rapido de estado</p>
            <div className={styles.accionesRapidas}>
              {ESTADOS_RAPIDOS.map((estadoRapido) => (
                <FormularioRapido
                  key={estadoRapido}
                  ruta={rutaGuardado}
                  estado={estadoRapido}
                  etiqueta={etiquetaEstado(estadoRapido)}
                  activo={oferta.estado === estadoRapido}
                  nota={nota}
                  cvEnviado={cvEnviado}
                />
              ))}
            </div>
            {oferta.estado === "rechazada_por_agente" ? (
              <div className={styles.accionesRapidas}>
                <FormularioRapido
                  ruta={rutaGuardado}
                  estado="nueva"
                  etiqueta="Pasar a nueva"
                  activo={false}
                  nota={nota}
                  cvEnviado={cvEnviado}
                />
              </div>
            ) : null}
          </div>

          <form className={styles.formulario} method="POST" action={rutaGuardado}>
            {error ? (
              <p role="alert" className={styles.alerta}>
                {error}
              </p>
            ) : null}

            <div className={styles.campo}>
              <label className={styles.etiqueta} htmlFor="estado">
                Estado
              </label>
              <select
                id="estado"
                name="estado"
                defaultValue={oferta.estado}
                className={styles.control}
              >
                {ESTADOS.map((valor) => (
                  <option key={valor} value={valor}>
                    {etiquetaEstado(valor)}
                  </option>
                ))}
              </select>
            </div>

            <div className={styles.campo}>
              <label className={styles.etiqueta} htmlFor="cvEnviado">
                Fecha de envio del CV
              </label>
              <input
                id="cvEnviado"
                name="cvEnviado"
                type="date"
                defaultValue={cvEnviado}
                className={styles.control}
              />
            </div>

            <div className={styles.campo}>
              <label className={styles.etiqueta} htmlFor="nota">
                Nota
              </label>
              <textarea
                id="nota"
                name="nota"
                maxLength={MAX_NOTA}
                defaultValue={nota}
                className={`${styles.control} ${styles.areaTexto}`}
              />
            </div>

            <button type="submit" className={styles.botonGuardar}>
              Guardar
            </button>
          </form>
        </aside>
      </div>
    </article>
  );
}
