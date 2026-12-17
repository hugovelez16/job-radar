import { pathToFileURL } from "node:url";

export const nombre = "worker";

// Solo arranca el worker cuando este fichero es el punto de entrada (node dist/index.js).
// La importacion dinamica evita cargar @job-radar/db al importar este modulo desde los tests.
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    const { arrancar } = await import("./arranque.js");
    await arrancar();
  } catch (error: unknown) {
    const mensaje = error instanceof Error ? error.message : String(error);
    console.error(mensaje.startsWith("[ERROR]") ? mensaje : `[ERROR] ${mensaje}`);
    process.exit(1);
  }
}
