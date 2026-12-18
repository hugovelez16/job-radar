import { estadoOfertaEnum, type DetalleOferta as DatosDetalleOferta } from "@job-radar/db";
import { MAX_NOTA, separarNotas } from "../lib/ofertas/formulario";

const ESTADOS = estadoOfertaEnum.enumValues;

interface Props {
  oferta: DatosDetalleOferta;
  error?: string;
}

// Solo se enlaza la url original si es http o https; cualquier otro esquema se ignora.
function esUrlWeb(url: string): boolean {
  return /^https?:\/\//.test(url);
}

export function DetalleOferta({ oferta, error }: Props) {
  const { nota, cvEnviado } = separarNotas(oferta.notas);

  return (
    <article>
      <h1>{oferta.titulo}</h1>
      <p>{oferta.empresa}</p>
      {oferta.desaparecida ? <p>Esta oferta ya no aparece en el portal.</p> : null}

      <dl>
        <dt>Ubicacion</dt>
        <dd>{oferta.ubicacion ?? "-"}</dd>
        <dt>Sueldo</dt>
        <dd>{oferta.sueldo ?? "-"}</dd>
        <dt>Primera vez vista</dt>
        <dd>{oferta.primeraVez.toISOString().slice(0, 10)}</dd>
        <dt>Ultima vez vista</dt>
        <dd>{oferta.ultimaVez.toISOString().slice(0, 10)}</dd>
        <dt>Puntuacion</dt>
        <dd>{oferta.puntuacion ?? "Sin puntuar"}</dd>
        {oferta.motivo !== null ? (
          <>
            <dt>Motivo</dt>
            <dd>{oferta.motivo}</dd>
          </>
        ) : null}
      </dl>

      {esUrlWeb(oferta.url) ? (
        <p>
          <a href={oferta.url} rel="noopener noreferrer" target="_blank">
            Ver oferta original
          </a>
        </p>
      ) : null}

      <h2>Descripcion</h2>
      <pre style={{ whiteSpace: "pre-wrap" }}>{oferta.texto}</pre>

      <h2>Seguimiento</h2>
      <form method="POST" action={`/api/ofertas/${oferta.id}`}>
        {error ? <p role="alert">{error}</p> : null}
        <label htmlFor="estado">Estado</label>
        <select id="estado" name="estado" defaultValue={oferta.estado}>
          {ESTADOS.map((valor) => (
            <option key={valor} value={valor}>
              {valor}
            </option>
          ))}
        </select>

        <label htmlFor="cvEnviado">Fecha de envio del CV</label>
        <input id="cvEnviado" name="cvEnviado" type="date" defaultValue={cvEnviado} />

        <label htmlFor="nota">Nota</label>
        <textarea id="nota" name="nota" maxLength={MAX_NOTA} defaultValue={nota} />

        <button type="submit">Guardar</button>
      </form>
    </article>
  );
}
