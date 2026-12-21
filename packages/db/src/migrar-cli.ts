// Ejecutable del migrador: node packages/db/dist/migrar-cli.js [--registrar-hasta <etiqueta>]
import { avisarMigracionFallida } from "./avisar-migracion.js";
import { registrarMigracionFallida } from "./registrar-migracion.js";
import { ejecutarCli } from "./migrar.js";

process.exitCode = await ejecutarCli(
  process.argv.slice(2),
  process.env,
  {
    log: (mensaje) => console.log(mensaje),
    error: (mensaje) => console.error(mensaje),
  },
  {
    avisar: async (error) => {
      await Promise.all([
        avisarMigracionFallida(process.env),
        registrarMigracionFallida(process.env, error),
      ]);
    },
  },
);
