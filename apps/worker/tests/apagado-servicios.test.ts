import { randomUUID } from "node:crypto";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { redactarCarta } from "../src/applications/redactor.js";
import { ejecutarCli } from "../src/asistente/ejecutar-cli.js";
import { descubrirEmpresas } from "../src/discovery/descubrir.js";
import { crearServicioEjecuciones } from "../src/ejecuciones-manuales.js";
import { crearCandado } from "../src/pasada-a-demanda.js";
import { TopeDiario } from "../src/scoring/claude.js";

let dir = "";
let marca = "";
let durmiente = "";

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "apagado-test-"));
  marca = join(dir, "lanzado");
  durmiente = join(dir, "durmiente.cjs");
  await writeFile(
    durmiente,
    `#!${process.execPath}\nrequire("node:fs").writeFileSync(${JSON.stringify(marca)}, "");\nsetTimeout(() => {}, 30000);\n`,
  );
  await chmod(durmiente, 0o755);
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function abortada(): AbortSignal {
  return AbortSignal.abort();
}

describe("descubrimiento durante el apagado", () => {
  function montar(controlador: AbortController) {
    const empresas = ["Uno Demo", "Dos Demo"].map((nombre) => ({
      nombre,
      slugFuente: nombre.toLowerCase().replace(" ", "-"),
      urlFuente: "https://example.invalid/empresa",
    }));
    return {
      terminos: ["devops"],
      senal: controlador.signal,
      buscar: vi.fn(async () => ({ empresas, errores: [] })),
      sondear: vi.fn(async () => null),
      repositorio: {
        listarNombresEmpresas: vi.fn(async () => []),
        insertarCandidata: vi.fn(async () => true),
      },
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    };
  }

  it("con la senal abortada no busca", async () => {
    const controlador = new AbortController();
    controlador.abort();
    const deps = montar(controlador);

    await descubrirEmpresas(deps);

    expect(deps.buscar).not.toHaveBeenCalled();
  });

  it("si se aborta durante un sondeo no inserta ni sondea la siguiente", async () => {
    const controlador = new AbortController();
    const deps = montar(controlador);
    deps.sondear.mockImplementation(async () => {
      controlador.abort();
      return null;
    });

    await descubrirEmpresas(deps);

    expect(deps.sondear).toHaveBeenCalledTimes(1);
    expect(deps.repositorio.insertarCandidata).not.toHaveBeenCalled();
  });
});

describe("claude -p durante el apagado", () => {
  function ejecutar(senal: AbortSignal) {
    return ejecutarCli({
      ejecutable: durmiente,
      argumentos: [],
      entrada: "",
      entorno: {},
      cwd: dir,
      timeoutMs: 20_000,
      senal,
    });
  }

  it("el CLI del asistente no se lanza con la senal abortada", async () => {
    await rm(marca, { force: true });

    await expect(ejecutar(abortada())).resolves.toMatchObject({
      estado: "fallo",
      sinProceso: true,
    });

    await expect(chmod(marca, 0o600)).rejects.toThrow();
  });

  it("el CLI del asistente en curso se mata al abortar", async () => {
    const controlador = new AbortController();
    setTimeout(() => controlador.abort(), 100);

    await expect(ejecutar(controlador.signal)).resolves.toMatchObject({
      estado: "fallo",
      sinProceso: false,
    });
  });

  it("el redactor de cartas no lanza la llamada", async () => {
    await rm(marca, { force: true });

    const resultado = await redactarCarta(
      { titulo: "t", empresa: "e", texto: "x", perfilYaml: "a: 1", cvTexto: "cv" },
      {
        config: {
          ejecutable: durmiente,
          modelo: "sonnet",
          maxLlamadasDia: 5,
          timeoutMs: 20_000,
          maxTurnos: 3,
        },
        tope: new TopeDiario(5),
        entorno: { CLAUDE_CODE_OAUTH_TOKEN: randomUUID() },
        senal: abortada(),
      },
    );

    expect(resultado).toMatchObject({ estado: "error", razon: "fallo_ejecucion" });
    await expect(chmod(marca, 0o600)).rejects.toThrow();
  });
});

describe("ejecuciones a mano durante el apagado", () => {
  it.each(["pasadaCompleta", "puntuarPendientes"] as const)(
    "%s responde 503 no_disponible y no ejecuta nada",
    async (operacion) => {
      const ejecutar = vi.fn(async () => undefined);
      const candado = crearCandado();
      const servicio = crearServicioEjecuciones({
        candado,
        senal: abortada(),
        contarEjecucionesDesde: vi.fn(async () => 0),
        ahora: () => new Date("2026-12-18T10:00:00Z"),
        maximoPasadas: 2,
        ejecutarPasadaCompleta: ejecutar,
        ejecutarPuntuarPendientes: ejecutar,
        log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      });

      await expect(servicio[operacion]()).resolves.toEqual({
        estado: 503,
        cuerpo: { resultado: "no_disponible" },
      });
      expect(ejecutar).not.toHaveBeenCalled();
      expect(candado.adquirir()).not.toBeNull();
    },
  );
});
