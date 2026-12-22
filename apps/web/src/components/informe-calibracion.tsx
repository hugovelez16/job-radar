import type { OfertaCalibracion } from "@job-radar/db";
import {
  MINIMO_POR_GRUPO,
  UMBRAL_PUNTUACION_ALTA,
  UMBRAL_PUNTUACION_BAJA,
  type Calibracion,
  type VariableCalibracion,
} from "../lib/calibracion/calcular";
import { generarMarkdownCalibracion } from "../lib/calibracion/exportar";
import styles from "./informe-calibracion.module.css";

export interface PropsInformeCalibracion {
  calibracion: Calibracion;
}

// Numeros con como mucho dos decimales; la presentacion no altera los calculos.
const FORMATEADOR_NUMERO = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 2 });

function formatearNumero(valor: number): string {
  return FORMATEADOR_NUMERO.format(valor);
}

function formatearOpcional(valor: number | null): string {
  return valor === null ? "-" : formatearNumero(valor);
}

function textoOfertas(total: number): string {
  return total === 1 ? "1 oferta" : `${formatearNumero(total)} ofertas`;
}

function DesgloseResumido({ oferta }: { oferta: OfertaCalibracion }) {
  const desglose = oferta.desglose;
  if (desglose === null) {
    return <p className={styles.nota}>Sin desglose registrado.</p>;
  }
  return (
    <ul className={styles.desglose} aria-label="Desglose de la puntuacion">
      {desglose.variables.map((variable, indice) => (
        <li key={`variable-${indice}`}>
          <span className={styles.nombreVariable}>{variable.variable}</span>{" "}
          <span className={styles.valorNumerico}>{formatearNumero(variable.puntos)} pts</span>
        </li>
      ))}
      {desglose.penalizaciones.map((penalizacion, indice) => (
        <li key={`penalizacion-${indice}`} className={styles.penalizacion}>
          <span className={styles.nombreVariable}>{penalizacion.variable}</span>{" "}
          <span className={styles.valorNumerico}>{formatearNumero(penalizacion.puntos)} pts</span>
        </li>
      ))}
    </ul>
  );
}

function FilaVariable({ variable }: { variable: VariableCalibracion }) {
  return (
    <tr>
      <th scope="row" className={styles.celdaVariable}>
        {variable.variable}
      </th>
      <td>{variable.positivas ? formatearNumero(variable.positivas.puntos) : "-"}</td>
      <td>{variable.positivas ? formatearNumero(variable.positivas.factor) : "-"}</td>
      <td>{variable.descartadas ? formatearNumero(variable.descartadas.puntos) : "-"}</td>
      <td>{variable.descartadas ? formatearNumero(variable.descartadas.factor) : "-"}</td>
      <td>{formatearOpcional(variable.diferenciaPuntos)}</td>
      <td>{formatearOpcional(variable.diferenciaFactor)}</td>
    </tr>
  );
}

function FilaNota({ oferta }: { oferta: OfertaCalibracion }) {
  return (
    <li className={styles.itemNota}>
      <div className={styles.cabeceraDiscrepancia}>
        <a className={styles.enlaceOferta} href={`/ofertas/${oferta.id}`}>
          {oferta.titulo}
        </a>
        <span className={styles.empresa}>{oferta.empresa}</span>
      </div>
      <div className={styles.metaDiscrepancia}>
        <span>
          Puntuacion <strong className={styles.valorNumerico}>{oferta.puntuacion}</strong>
        </span>
      </div>
      <DesgloseResumido oferta={oferta} />
      <p className={styles.textoNota}>{oferta.nota}</p>
    </li>
  );
}

export function InformeCalibracion({ calibracion }: PropsInformeCalibracion) {
  const sinDatos = calibracion.totalPositivas === 0 && calibracion.totalDescartadas === 0;
  const markdown = generarMarkdownCalibracion(calibracion.decisiones);

  return (
    <section className={styles.pagina} aria-labelledby="calibracion-titulo">
      <div className={styles.cabeceraPagina}>
        <h1 id="calibracion-titulo" className={styles.titulo}>
          Calibracion
        </h1>
        <p className={styles.explicacion}>
          Cruza la puntuacion de cada oferta con el estado que le has dado. Una oferta descartada
          con puntuacion de {UMBRAL_PUNTUACION_ALTA} o mas, o una positiva con {UMBRAL_PUNTUACION_BAJA} o
          menos, es una discrepancia. Solo se usan ofertas sin descartar por reglas.
        </p>
      </div>

      {sinDatos ? (
        <div className={styles.vacio}>
          <h2 className={styles.vacioTitulo}>Sin datos</h2>
          <p className={styles.vacioTexto}>
            Todavia no hay ofertas puntuadas con estado interesa, aplicada, entrevista o
            descartada.
          </p>
        </div>
      ) : (
        <>
          <div className={styles.grupos}>
            <article className={styles.grupo}>
              <h2 className={styles.grupoTitulo}>Positivas</h2>
              <p className={styles.grupoDetalle}>interesa, aplicada y entrevista</p>
              <p className={styles.grupoTotal}>{textoOfertas(calibracion.totalPositivas)}</p>
            </article>
            <article className={styles.grupo}>
              <h2 className={styles.grupoTitulo}>Descartadas</h2>
              <p className={styles.grupoDetalle}>estado descartada</p>
              <p className={styles.grupoTotal}>{textoOfertas(calibracion.totalDescartadas)}</p>
            </article>
          </div>

          {calibracion.pocosDatos ? (
            <p className={styles.aviso} role="status">
              pocos datos: las medias no son fiables hasta tener al menos {MINIMO_POR_GRUPO} ofertas
              en cada grupo.
            </p>
          ) : null}

          {calibracion.sinDesglose > 0 ? (
            <p className={styles.nota}>
              {formatearNumero(calibracion.sinDesglose)} oferta(s) sin desglose: cuentan en los
              totales y en las discrepancias, pero no en las medias.
            </p>
          ) : null}

          <section className={styles.bloque} aria-labelledby="calibracion-variables">
            <h2 id="calibracion-variables" className={styles.bloqueTitulo}>
              Medias por variable
            </h2>
            <p className={styles.nota}>
              Puntos y factor medios de cada variable del baremo. La diferencia es positivas menos
              descartadas: cuanto mayor en valor absoluto, mejor separa la variable los dos grupos.
            </p>
            {calibracion.variables.length === 0 ? (
              <p className={styles.nota}>Ninguna oferta calibrable tiene desglose.</p>
            ) : (
              <div className={styles.tablaContenedor}>
                <table className={styles.tabla}>
                  <thead>
                    <tr>
                      <th scope="col">Variable</th>
                      <th scope="col">Puntos positivas</th>
                      <th scope="col">Factor positivas</th>
                      <th scope="col">Puntos descartadas</th>
                      <th scope="col">Factor descartadas</th>
                      <th scope="col">Diferencia puntos</th>
                      <th scope="col">Diferencia factor</th>
                    </tr>
                  </thead>
                  <tbody>
                    {calibracion.variables.map((variable) => (
                      <FilaVariable key={variable.variable} variable={variable} />
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className={styles.bloque} aria-labelledby="calibracion-discrepancias">
            <h2 id="calibracion-discrepancias" className={styles.bloqueTitulo}>
              Discrepancias
            </h2>
            <p className={styles.nota}>
              Descartadas con puntuacion de {UMBRAL_PUNTUACION_ALTA} o mas y positivas con{" "}
              {UMBRAL_PUNTUACION_BAJA} o menos.
            </p>
            {calibracion.discrepancias.length === 0 ? (
              <p className={styles.nota}>Ninguna discrepancia.</p>
            ) : (
              <ul className={styles.listaDiscrepancias}>
                {calibracion.discrepancias.map((oferta) => (
                  <li key={oferta.id} className={styles.discrepancia}>
                    <div className={styles.cabeceraDiscrepancia}>
                      <a className={styles.enlaceOferta} href={`/ofertas/${oferta.id}`}>
                        {oferta.titulo}
                      </a>
                      <span className={styles.empresa}>{oferta.empresa}</span>
                    </div>
                    <div className={styles.metaDiscrepancia}>
                      <span>
                        Puntuacion <strong className={styles.valorNumerico}>{oferta.puntuacion}</strong>
                      </span>
                      <span className={styles.estado} data-estado={oferta.estado}>
                        {oferta.estado}
                      </span>
                    </div>
                    <DesgloseResumido oferta={oferta} />
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className={styles.bloque} aria-labelledby="calibracion-notas">
            <h2 id="calibracion-notas" className={styles.bloqueTitulo}>
              Notas
            </h2>
            <p className={styles.indicador}>
              {`${formatearNumero(calibracion.conNota)} de ${formatearNumero(calibracion.totalDecisiones)} decisiones con nota`}
            </p>
            {calibracion.notasPorEstado.length === 0 ? (
              <p className={styles.nota}>Ninguna decision tiene nota.</p>
            ) : (
              calibracion.notasPorEstado.map((grupo) => (
                <div key={grupo.estado} className={styles.grupoNotas}>
                  <h3 className={styles.subtituloNotas}>{grupo.estado}</h3>
                  <ul className={styles.listaNotas}>
                    {grupo.ofertas.map((oferta) => (
                      <FilaNota key={oferta.id} oferta={oferta} />
                    ))}
                  </ul>
                </div>
              ))
            )}
            <p className={styles.nota}>Copia el texto para llevarlo a otra herramienta.</p>
            <textarea
              className={styles.exportacion}
              readOnly
              aria-label="Exportacion en Markdown"
              rows={12}
              value={markdown}
            />
          </section>
        </>
      )}
    </section>
  );
}
