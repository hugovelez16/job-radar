import { count, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { listarCandidaturas } from "../src/queries/candidaturas";
import { obtenerDetalleOferta } from "../src/queries/detalle-oferta";
import { listarOfertas } from "../src/queries/lista-ofertas";
import {
  ejecuciones,
  empresas,
  envios,
  estadosOferta,
  ofertas,
  puntuaciones,
} from "../src/schema";
import { ejecutarCliSemilla, sembrarDatosEjemplo } from "../src/semilla";
import { openTestDb, truncateTables, type TestDb } from "./helpers";

interface Salida {
  log: (mensaje: string) => void;
  error: (mensaje: string) => void;
  lineas: string[];
  errores: string[];
}

function crearSalida(): Salida {
  const lineas: string[] = [];
  const errores: string[] = [];
  return {
    lineas,
    errores,
    log: (mensaje) => lineas.push(mensaje),
    error: (mensaje) => errores.push(mensaje),
  };
}

describe("ejecutarCliSemilla sin base de datos", () => {
  it("falla si falta DATABASE_URL", async () => {
    const salida = crearSalida();

    const codigo = await ejecutarCliSemilla([], { NODE_ENV: "development" }, salida);

    expect(codigo).not.toBe(0);
    expect(salida.errores.join("\n")).toContain("[ERROR] DATABASE_URL no esta definida");
  });

  it("rechaza ejecutarse cuando NODE_ENV es production", async () => {
    const salida = crearSalida();

    const codigo = await ejecutarCliSemilla(
      [],
      { NODE_ENV: "production", DATABASE_URL: "postgresql://x@localhost:5432/y" },
      salida,
    );

    expect(codigo).not.toBe(0);
    expect(salida.errores.join("\n")).toContain("[ERROR]");
    expect(salida.errores.join("\n")).toContain("produccion");
  });

  it("rechaza argumentos desconocidos", async () => {
    const salida = crearSalida();

    const codigo = await ejecutarCliSemilla(
      ["--extra"],
      { NODE_ENV: "development", DATABASE_URL: "postgresql://x@localhost:5432/y" },
      salida,
    );

    expect(codigo).not.toBe(0);
    expect(salida.errores.join("\n")).toContain("[ERROR]");
  });

  it("oculta la URL y la contrasena si falla la conexion", async () => {
    const clave = `clave_${Math.random().toString(36).slice(2)}`;
    const url = `postgresql://radar:${clave}@127.0.0.1:1/radar_inexistente`;
    const salida = crearSalida();

    const codigo = await ejecutarCliSemilla([], { NODE_ENV: "development", DATABASE_URL: url }, salida);

    expect(codigo).not.toBe(0);
    const errores = salida.errores.join("\n");
    expect(errores).toContain("[ERROR]");
    expect(errores).not.toContain(url);
    expect(errores).not.toContain(clave);
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("sembrarDatosEjemplo", () => {
  const url = process.env.TEST_DATABASE_URL ?? "";
  let base: TestDb;

  beforeAll(async () => {
    base = await openTestDb();
  }, 60_000);

  afterAll(async () => {
    await base.close();
  });

  beforeEach(async () => {
    await truncateTables(base.db);
  });

  it("inserta empresas y ofertas ficticias suficientes para tabla, filtros, detalle y exportacion", async () => {
    const resultado = await sembrarDatosEjemplo(base.db);

    expect(resultado.empresasInsertadas).toBeGreaterThanOrEqual(4);
    expect(resultado.ofertasInsertadas).toBeGreaterThanOrEqual(7);
    expect(resultado.puntuacionesInsertadas).toBeGreaterThanOrEqual(5);
    expect(resultado.estadosInsertados).toBeGreaterThanOrEqual(6);

    const filasEmpresas = await base.db.select().from(empresas);
    for (const emp of filasEmpresas) {
      if (emp.urlEmpleo) {
        expect(emp.urlEmpleo).toContain(".example");
      }
    }

    const filasOfertas = await base.db.select().from(ofertas);
    for (const ofe of filasOfertas) {
      expect(ofe.url).toContain(".example");
    }
    expect(filasOfertas.some((o) => o.desaparecida)).toBe(true);
    expect(filasOfertas.some((o) => o.sueldo === null)).toBe(true);

    // Tabla sin filtros (omite desaparecidas y descartadas), todas incluidas descartadas y filtros por cada estado.
    const visibles = await listarOfertas(base.db);
    expect(visibles.length).toBeGreaterThanOrEqual(5);
    expect(visibles.every((o) => o.estado !== "descartada")).toBe(true);
    expect(visibles.some((o) => o.puntuacion === null)).toBe(true);

    const todas = await listarOfertas(base.db, { incluirDescartadas: true });
    expect(todas.length).toBeGreaterThanOrEqual(6);

    for (const estado of ["nueva", "interesa", "aplicada", "entrevista", "descartada"] as const) {
      const filtradas = await listarOfertas(base.db, { estado });
      expect(filtradas.length).toBeGreaterThanOrEqual(1);
    }

    // Detalle de una oferta.
    const primera = visibles[0];
    expect(primera).toBeDefined();
    if (primera) {
      const detalle = await obtenerDetalleOferta(base.db, primera.id);
      expect(detalle).not.toBeNull();
      expect(detalle?.texto.length).toBeGreaterThan(20);
    }

    // Candidaturas exportables (aplicada o entrevista, nunca descartada).
    const candidaturas = await listarCandidaturas(base.db);
    expect(candidaturas.length).toBeGreaterThanOrEqual(2);
    expect(candidaturas.every((c) => c.estado === "aplicada" || c.estado === "entrevista")).toBe(
      true,
    );
    expect(candidaturas.some((c) => c.notas?.startsWith("CV enviado: "))).toBe(true);
  });

  it("es idempotente y respeta cambios manuales previos", async () => {
    await sembrarDatosEjemplo(base.db);

    const [unaOferta] = await base.db.select().from(ofertas).limit(1);
    expect(unaOferta).toBeDefined();
    if (unaOferta) {
      await base.db
        .update(estadosOferta)
        .set({ estado: "entrevista", notas: "Nota manual" })
        .where(eq(estadosOferta.ofertaId, unaOferta.id));
    }

    const [empresasAntes] = await base.db.select({ n: count() }).from(empresas);
    const [ofertasAntes] = await base.db.select({ n: count() }).from(ofertas);
    const [puntuacionesAntes] = await base.db.select({ n: count() }).from(puntuaciones);
    const [estadosAntes] = await base.db.select({ n: count() }).from(estadosOferta);

    const segunda = await sembrarDatosEjemplo(base.db);

    expect(segunda).toEqual({
      empresasInsertadas: 0,
      ofertasInsertadas: 0,
      puntuacionesInsertadas: 0,
      estadosInsertados: 0,
    });
    expect(await base.db.select({ n: count() }).from(empresas)).toEqual([empresasAntes]);
    expect(await base.db.select({ n: count() }).from(ofertas)).toEqual([ofertasAntes]);
    expect(await base.db.select({ n: count() }).from(puntuaciones)).toEqual([puntuacionesAntes]);
    expect(await base.db.select({ n: count() }).from(estadosOferta)).toEqual([estadosAntes]);

    if (unaOferta) {
      const detalle = await obtenerDetalleOferta(base.db, unaOferta.id);
      expect(detalle?.estado).toBe("entrevista");
      expect(detalle?.notas).toBe("Nota manual");
    }
  });

  it("no escribe fuera de empresas, ofertas, puntuaciones y estados_oferta", async () => {
    await sembrarDatosEjemplo(base.db);

    const [numEjecuciones] = await base.db.select({ n: count() }).from(ejecuciones);
    const [numEnvios] = await base.db.select({ n: count() }).from(envios);

    expect(numEjecuciones?.n).toBe(0);
    expect(numEnvios?.n).toBe(0);
  });

  it("ejecutarCliSemilla siembra y es idempotente desde CLI", async () => {
    const primera = crearSalida();
    expect(
      await ejecutarCliSemilla([], { NODE_ENV: "development", DATABASE_URL: url }, primera),
    ).toBe(0);
    expect(primera.lineas.join("\n")).toContain("[INFO]");
    expect(primera.errores).toEqual([]);

    const segunda = crearSalida();
    expect(
      await ejecutarCliSemilla([], { NODE_ENV: "development", DATABASE_URL: url }, segunda),
    ).toBe(0);
    expect(segunda.lineas.join("\n")).toContain("[INFO]");
    expect(segunda.errores).toEqual([]);
  });
});
