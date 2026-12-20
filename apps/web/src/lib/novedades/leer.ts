import { readFileSync } from "node:fs";
import { resolve } from "node:path";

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
  for (const ruta of rutasCandidatas()) {
    try {
      return readFileSync(ruta, "utf8");
    } catch {
      // Ruta inexistente o no legible: se prueba la siguiente.
    }
  }
  return "";
}
