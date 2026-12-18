// Ejecutable del migrador: node packages/db/dist/migrar-cli.js [--registrar-hasta <etiqueta>]
import { ejecutarCli } from "./migrar.js";

process.exitCode = await ejecutarCli(process.argv.slice(2), process.env, {
  log: (mensaje) => console.log(mensaje),
  error: (mensaje) => console.error(mensaje),
});
