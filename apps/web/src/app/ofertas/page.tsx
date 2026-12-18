import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { NOMBRE_COOKIE, obtenerAcceso } from "../../lib/auth/acceso";
import { createDb, estadoOfertaEnum, listarOfertas, type Db } from "@job-radar/db";

export const dynamic = "force-dynamic";

const ESTADOS = estadoOfertaEnum.enumValues;
type Estado = (typeof ESTADOS)[number];

let conexion: Db | undefined;

// Conexion perezosa, reutilizada entre peticiones.
function obtenerDb(): Db {
  if (!conexion) {
    const url = process.env.DATABASE_URL;
    if (!url) {
      throw new Error("[ERROR] DATABASE_URL no esta definida");
    }
    conexion = createDb(url).db;
  }
  return conexion;
}

function estadoValido(valor: string | string[] | undefined): Estado | undefined {
  return ESTADOS.find((estado) => estado === valor);
}

interface Props {
  searchParams: Promise<{ estado?: string | string[] }>;
}

export default async function OfertasPage({ searchParams }: Props) {
  // Defensa en profundidad: el proxy ya filtra, pero la pagina comprueba la sesion antes de la BD.
  const cookie = (await cookies()).get(NOMBRE_COOKIE)?.value;
  if (!obtenerAcceso().estaAutenticado(cookie)) {
    redirect("/login");
  }
  const { estado: estadoParam } = await searchParams;
  const estado = estadoValido(estadoParam);
  const filas = await listarOfertas(obtenerDb(), estado ? { estado } : {});

  return (
    <main>
      <h1>Ofertas</h1>
      <form method="GET" action="/ofertas">
        <label htmlFor="estado">Estado</label>
        <select id="estado" name="estado" defaultValue={estado ?? ""}>
          <option value="">Todos</option>
          {ESTADOS.map((valor) => (
            <option key={valor} value={valor}>
              {valor}
            </option>
          ))}
        </select>
        <button type="submit">Filtrar</button>
      </form>
      {filas.length === 0 ? (
        <p>No hay ofertas.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Puesto</th>
              <th>Empresa</th>
              <th>Ubicacion</th>
              <th>Sueldo</th>
              <th>Puntuacion</th>
              <th>Estado</th>
            </tr>
          </thead>
          <tbody>
            {filas.map((fila) => (
              <tr key={fila.id}>
                <td>{fila.titulo}</td>
                <td>{fila.empresa}</td>
                <td>{fila.ubicacion ?? "-"}</td>
                <td>{fila.sueldo ?? "-"}</td>
                <td>{fila.puntuacion ?? "-"}</td>
                <td>{fila.estado}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </main>
  );
}
