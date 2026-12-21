import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// Devuelve el contenido de la primera ruta legible, o cadena vacia si ninguna se puede leer.
function leerPrimeraRutaLegible(rutas: string[]): string {
  for (const ruta of rutas) {
    try {
      return readFileSync(ruta, "utf8");
    } catch {
      // Ruta inexistente o no legible: se prueba la siguiente.
    }
  }
  return "";
}

// Rutas candidatas, en orden: en dev el cwd es apps/web o la raiz; en la imagen
// el cwd es /app/apps/web y el changelog se copia a /app/CHANGELOG.md.
// El turbopackIgnore evita que el build trace todo el proyecto por esta lectura dinamica.
function rutasCandidatas(): string[] {
  const base = process.cwd();
  const rutas: string[] = [];
  const configurada = process.env.CHANGELOG_PATH?.trim();
  if (configurada) {
    rutas.push(resolve(/*turbopackIgnore: true*/ base, configurada));
  }
  rutas.push(resolve(/*turbopackIgnore: true*/ base, "../../CHANGELOG.md"));
  rutas.push(resolve(/*turbopackIgnore: true*/ base, "CHANGELOG.md"));
  return rutas;
}

// Devuelve el contenido del changelog, o cadena vacia si no se encuentra ninguno.
export function leerChangelog(): string {
  return leerPrimeraRutaLegible(rutasCandidatas());
}

// Mismo criterio de rutas que el changelog: NOVEDADES_PATH primero, luego la raiz y apps/web.
// El turbopackIgnore evita que el build trace el proyecto por esta lectura dinamica.
function rutasNovedadesJson(): string[] {
  const base = process.cwd();
  const rutas: string[] = [];
  const configurada = process.env.NOVEDADES_PATH?.trim();
  if (configurada) {
    rutas.push(resolve(/*turbopackIgnore: true*/ base, configurada));
  }
  rutas.push(resolve(/*turbopackIgnore: true*/ base, "../../novedades.json"));
  rutas.push(resolve(/*turbopackIgnore: true*/ base, "novedades.json"));
  return rutas;
}

// Devuelve el contenido de novedades.json, o cadena vacia si no se encuentra ninguno.
export function leerNovedadesJson(): string {
  return leerPrimeraRutaLegible(rutasNovedadesJson());
}
