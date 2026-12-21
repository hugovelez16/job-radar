import type { FinalidadConsumo, ResumenConsumo } from "@job-radar/db";
import styles from "./consumo-dia.module.css";

export interface PropsConsumoDia {
  resumen: ResumenConsumo;
}

const ORDEN_FINALIDADES: readonly FinalidadConsumo[] = [
  "extraccion",
  "cribado",
  "asistente",
  "limpieza",
  "redaccion",
];

const ETIQUETAS_FINALIDAD: Record<FinalidadConsumo, string> = {
  extraccion: "Extraccion",
  cribado: "Cribado",
  asistente: "Asistente",
  limpieza: "Limpieza",
  redaccion: "Redaccion",
};

const FORMATEADOR_NUMERO = new Intl.NumberFormat("es-ES");

function formatearNumero(valor: number): string {
  return FORMATEADOR_NUMERO.format(valor);
}

export function ConsumoDia({ resumen }: PropsConsumoDia) {
  const totales = [
    { etiqueta: "Llamadas", valor: resumen.llamadas },
    { etiqueta: "Tokens de entrada", valor: resumen.tokensEntrada },
    { etiqueta: "Tokens de salida", valor: resumen.tokensSalida },
    { etiqueta: "Tokens totales", valor: resumen.tokensTotales },
  ];

  return (
    <section className={styles.bloque} aria-labelledby="consumo-dia-titulo">
      <h2 id="consumo-dia-titulo" className={styles.titulo}>
        Consumo de Claude hoy (dia UTC)
      </h2>

      <dl className={styles.totales}>
        {totales.map((total) => (
          <div key={total.etiqueta} className={styles.total}>
            <dt className={styles.etiqueta}>{total.etiqueta}</dt>
            <dd className={styles.valor}>{formatearNumero(total.valor)}</dd>
          </div>
        ))}
      </dl>

      <div className={styles.tablaContenedor}>
        <table className={styles.tabla}>
          <thead>
            <tr>
              <th scope="col">Finalidad</th>
              <th scope="col">Llamadas</th>
              <th scope="col">Tokens de entrada</th>
              <th scope="col">Tokens de salida</th>
            </tr>
          </thead>
          <tbody>
            {ORDEN_FINALIDADES.map((finalidad) => {
              const fila = resumen.porFinalidad[finalidad];
              return (
                <tr key={finalidad}>
                  <th scope="row">{ETIQUETAS_FINALIDAD[finalidad]}</th>
                  <td>{formatearNumero(fila.llamadas)}</td>
                  <td>{formatearNumero(fila.tokensEntrada)}</td>
                  <td>{formatearNumero(fila.tokensSalida)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
