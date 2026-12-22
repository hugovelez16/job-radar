import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { TopeDiario, type ConfigClaude, type OpcionesPuntuacion } from "../scoring/claude.js";
import { cargarPerfil } from "../scoring/perfil.js";
import type { DependenciasPuntuacion } from "../run.js";
import { crearGestorCandidaturas } from "./candidaturas.js";
import { iniciarCandidaturas } from "./iniciar.js";
import { redactarCarta, type EntradaRedactor } from "./redactor.js";

// Dobles de las piezas externas: la prueba solo comprueba que iniciar.ts pasa al redactor
// la configuracion, el tope, el entorno y el registro de consumo de la puntuacion.
vi.mock("./redactor.js", () => ({
  redactarCarta: vi.fn(async () => ({ estado: "ok", asunto: "Asunto", cuerpo: "Cuerpo" })),
}));

vi.mock("./candidaturas.js", () => ({
  crearGestorCandidaturas: vi.fn(() => ({ ver: vi.fn(), cerrar: vi.fn() })),
}));

vi.mock("../mail/servicio.js", () => ({
  iniciarServicioCorreo: vi.fn(async () => ({ cerrar: vi.fn() })),
}));

vi.mock("../mail/limites.js", () => ({
  cargarLimitesCandidaturas: vi.fn(() => ({})),
}));

vi.mock("@job-radar/db", () => ({
  actualizarCuerpoBorrador: vi.fn(),
  actualizarEstadoOferta: vi.fn(),
  crearRepositorioEnvios: vi.fn(() => ({})),
  descartarBorrador: vi.fn(),
  fijarMensajeBorrador: vi.fn(),
  consumirVersionBorrador: vi.fn(),
  guardarBorrador: vi.fn(),
  marcarBorradorEnviado: vi.fn(),
  renovarVersionBorrador: vi.fn(),
  marcarEsperandoEdicion: vi.fn(),
  obtenerBorrador: vi.fn(),
  obtenerBorradorEsperandoEdicion: vi.fn(),
  obtenerOfertaParaCandidatura: vi.fn(),
}));

const RUTA_PERFIL_REAL = fileURLToPath(new URL("../../../../config/perfil.yaml", import.meta.url));

let dirTemporal = "";

beforeAll(() => {
  dirTemporal = mkdtempSync(join(tmpdir(), "iniciar-test-"));
});

afterAll(() => {
  rmSync(dirTemporal, { recursive: true, force: true });
});

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

function configFalsa(): ConfigClaude {
  return {
    ejecutable: "claude-inexistente-de-prueba",
    modelo: "sonnet",
    maxLlamadasDia: 30,
    timeoutMs: 5000,
    maxTurnos: 3,
  };
}

// Ruta de un CV de texto de prueba: el nombre es aleatorio y el contenido es ficticio.
function cvDePrueba(): string {
  const ruta = join(dirTemporal, `${randomUUID()}.txt`);
  writeFileSync(ruta, "Experiencia de prueba en plataformas.", "utf8");
  return ruta;
}

function entornoCandidaturas(): NodeJS.ProcessEnv {
  return {
    JOB_RADAR_SMTP_HOST: "smtp.ejemplo.test",
    JOB_RADAR_CV_TEXTO_PATH: cvDePrueba(),
  };
}

function puntuacionDePrueba(
  extra: Partial<OpcionesPuntuacion> = {},
): { puntuacion: DependenciasPuntuacion; opciones: OpcionesPuntuacion; tope: TopeDiario } {
  const tope = new TopeDiario(30);
  const opciones: OpcionesPuntuacion = {
    config: configFalsa(),
    tope,
    entorno: { PATH: "/usr/bin", CLAUDE_CODE_OAUTH_TOKEN: randomUUID() },
    ...extra,
  };
  return {
    puntuacion: { perfil: cargarPerfil(RUTA_PERFIL_REAL), opciones },
    opciones,
    tope,
  };
}

// Captura la opcion `redactor` con la que iniciar.ts construye el gestor de candidaturas.
function redactorCapturado(): (entrada: EntradaRedactor) => Promise<unknown> {
  const gestor = vi.mocked(crearGestorCandidaturas);
  const opciones = gestor.mock.calls[0]?.[0];
  if (opciones === undefined) {
    throw new Error("crearGestorCandidaturas no fue llamado");
  }
  return opciones.redactor as (entrada: EntradaRedactor) => Promise<unknown>;
}

const ENTRADA: EntradaRedactor = {
  titulo: "Platform Engineer",
  empresa: "Acme Ejemplo",
  texto: "Oferta de prueba.",
  perfilYaml: "nombre: Perfil de prueba\n",
  cvTexto: "CV de prueba.",
};

describe("iniciarCandidaturas: redactor", () => {
  it("pasa al redactor el registro de consumo de la puntuacion con finalidad redaccion", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const registrarConsumo = vi.fn(async () => undefined);
    const { puntuacion, opciones } = puntuacionDePrueba({ registrarConsumo });

    const activo = await iniciarCandidaturas({
      env: entornoCandidaturas(),
      db: {} as never,
      cliente: {} as never,
      chatId: "1",
      puntuacion,
    });
    expect(activo).not.toBeNull();

    await redactorCapturado()(ENTRADA);

    expect(redactarCarta).toHaveBeenCalledTimes(1);
    const [entradaRecibida, opcionesRecibidas] = vi.mocked(redactarCarta).mock.calls[0] ?? [];
    expect(entradaRecibida).toEqual(ENTRADA);
    expect(opcionesRecibidas).toMatchObject({
      config: opciones.config,
      tope: opciones.tope,
      entorno: opciones.entorno,
    });
    expect(opcionesRecibidas?.registrarConsumo).toBe(registrarConsumo);
  });

  it("el redactor usa el mismo tope diario que la puntuacion", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const { puntuacion, tope } = puntuacionDePrueba({ registrarConsumo: vi.fn(async () => undefined) });

    await iniciarCandidaturas({
      env: entornoCandidaturas(),
      db: {} as never,
      cliente: {} as never,
      chatId: "1",
      puntuacion,
    });
    await redactorCapturado()(ENTRADA);

    expect(vi.mocked(redactarCarta).mock.calls[0]?.[1].tope).toBe(tope);
  });

  it("sin registrarConsumo en la puntuacion no pasa la opcion al redactor", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const { puntuacion } = puntuacionDePrueba();

    await iniciarCandidaturas({
      env: entornoCandidaturas(),
      db: {} as never,
      cliente: {} as never,
      chatId: "1",
      puntuacion,
    });
    await redactorCapturado()(ENTRADA);

    expect(vi.mocked(redactarCarta).mock.calls[0]?.[1]).not.toHaveProperty("registrarConsumo");
  });
});
