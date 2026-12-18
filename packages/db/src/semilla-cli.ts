// Ejecutable de la siembra de datos ficticios para desarrollo local.
import { ejecutarCliSemilla } from "./semilla.js";

process.exitCode = await ejecutarCliSemilla(process.argv.slice(2), process.env, {
  log: (mensaje) => console.log(mensaje),
  error: (mensaje) => console.error(mensaje),
});
