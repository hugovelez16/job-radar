import { randomBytes } from "node:crypto";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buscarOfertasAsistente,
  contarLlamadasAsistenteDesde,
  contarOfertasAsistente,
  obtenerDetalleOferta,
  obtenerPuntuacionAsistente,
  type Db,
} from "@job-radar/db";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from "vitest";
import { TopeDiario, type OpcionesPuntuacion } from "../scoring/claude.js";
import { cargarPerfil, type Perfil } from "../scoring/perfil.js";
import { construirArgumentosCli } from "./ejecutar-cli.js";
import { crearVerificador, firmarPeticion } from "./firma.js";
import {
  comprobarArgumentosCli,
  crearLecturasReales,
  crearRecalculo,
  iniciarAsistente,
  leerVersionCli,
  verificarHerramientasMcp,
} from "./iniciar.js";
import { iniciarServidorInterno, type ServidorInterno } from "./servidor.js";
import { rutaServidorHerramientas } from "./servicio.js";
import { HERRAMIENTAS_ASISTENTE, VERSION_CLI_PROBADA } from "./tipos.js";

vi.mock("@job-radar/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@job-radar/db")>()),
  buscarOfertasAsistente: vi.fn(async () => []),
  contarLlamadasAsistenteDesde: vi.fn(async () => 0),
  contarOfertasAsistente: vi.fn(async () => []),
  obtenerDetalleOferta: vi.fn(async () => null),
  obtenerPuntuacionAsistente: vi.fn(async () => ({ existeOferta: false, puntuacion: null })),
}));

const AHORA = new Date("2026-03-15T10:00:00Z");
const db = {} as Db;
const perfil = {
  ubicacion: { ciudad: "Granada" },
  candidato: { nombre: "No debe salir" },
} as unknown as Perfil;

// Cableado real: crearRecalculo usa puntuarOferta de verdad. Con un ejecutable que siempre falla,
// la llamada consume el tope y no llega a puntuar; asi se mide el consumo sin lanzar claude.
describe("crearRecalculo con puntuarOferta real", () => {
  it("un recalculo consume exactamente una llamada del TopeDiario", async () => {
    const tope = new TopeDiario(3, () => AHORA, 0);
    const opciones: OpcionesPuntuacion = {
      config: { ejecutable: "/bin/false", modelo: "sonnet", maxLlamadasDia: 3, timeoutMs: 5000, maxTurnos: 1 },
      tope,
    };
    // El perfil real: el prompt de puntuacion necesita sus secciones.
    const perfilReal = cargarPerfil(fileURLToPath(new URL("../../../../config/perfil.yaml", import.meta.url)));
    const recalculo = crearRecalculo(opciones, perfilReal);
    expect(tope.restantes()).toBe(3);

    const resultado = await recalculo.puntuar({
      id: 1,
      ats: "greenhouse",
      atsSlug: "acme",
      idExterno: "1",
      titulo: "Backend",
      texto: "Texto de la oferta",
      ubicacion: null,
      sueldo: null,
      url: "https://example.com/ofertas/1",
      empresa: "Acme",
    });

    expect(resultado.estado).toBe("sin_puntuar");
    expect(tope.restantes()).toBe(2);
  });
});

let tmp = "";

beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), "iniciar-asistente-"));
});

afterAll(() => {
  rmSync(tmp, { recursive: true, force: true });
});

function entornoActivo(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    ASISTENTE_ACTIVO: "1",
    ASISTENTE_SECRETO_INTERNO: randomBytes(32).toString("hex"),
    CLAUDE_CODE_OAUTH_TOKEN: randomBytes(16).toString("hex"),
    PATH: process.env.PATH,
    ...extra,
  };
}

// Escribe un servidor MCP falso que anuncia las herramientas indicadas.
function servidorFalso(nombres: string[], silencioso = false): { comando: string; argumentos: string[] } {
  const ruta = join(tmp, `servidor-${randomBytes(4).toString("hex")}.mjs`);
  const codigo = `
import { createInterface } from "node:readline";
const nombres = ${JSON.stringify(nombres)};
const silencioso = ${JSON.stringify(silencioso)};
const rl = createInterface({ input: process.stdin });
rl.on("line", (linea) => {
  if (silencioso) return;
  const p = JSON.parse(linea);
  if (p.id === undefined) return;
  const salir = (result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: p.id, result }) + "\\n");
  if (p.method === "initialize") {
    salir({ protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "falso", version: "1" } });
  } else if (p.method === "tools/list") {
    salir({ tools: nombres.map((name) => ({ name, description: "d", inputSchema: { type: "object" } })) });
  }
});
`;
  writeFileSync(ruta, codigo, "utf8");
  return { comando: process.execPath, argumentos: [ruta] };
}

describe("comprobarArgumentosCli", () => {
  const validos = construirArgumentosCli({
    modelo: "m",
    maxTurnos: 1,
    promptSistema: "p",
    configMcp: "{}",
  });

  function con(argumentos: string[], opcion: string, valor: string): string[] {
    const copia = [...argumentos];
    copia[copia.indexOf(opcion) + 1] = valor;
    return copia;
  }

  it("acepta los argumentos fijos del worker", () => {
    expect(comprobarArgumentosCli(validos)).toBeNull();
  });

  it("rechaza un comodin o una herramienta de mas en --allowedTools", () => {
    expect(comprobarArgumentosCli(con(validos, "--allowedTools", "mcp__asistente__*"))).not.toBeNull();
    const actuales = validos[validos.indexOf("--allowedTools") + 1] ?? "";
    expect(comprobarArgumentosCli(con(validos, "--allowedTools", `${actuales},Bash`))).not.toBeNull();
  });

  it("rechaza una herramienta que falta en --allowedTools", () => {
    const actuales = (validos[validos.indexOf("--allowedTools") + 1] ?? "").split(",");
    expect(comprobarArgumentosCli(con(validos, "--allowedTools", actuales.slice(1).join(",")))).not.toBeNull();
  });

  it("rechaza un solape entre --allowedTools y --disallowedTools", () => {
    const permitida = (validos[validos.indexOf("--allowedTools") + 1] ?? "").split(",")[0] ?? "";
    expect(comprobarArgumentosCli(con(validos, "--disallowedTools", `Bash,${permitida}`))).not.toBeNull();
  });

  it("rechaza --tools con valor, --dangerously-skip-permissions y --bare", () => {
    expect(comprobarArgumentosCli(con(validos, "--tools", "Bash"))).not.toBeNull();
    expect(comprobarArgumentosCli([...validos, "--dangerously-skip-permissions"])).not.toBeNull();
    expect(comprobarArgumentosCli([...validos, "--bare"])).not.toBeNull();
    expect(comprobarArgumentosCli(validos.filter((a) => a !== "--strict-mcp-config"))).not.toBeNull();
  });
});

describe("verificarHerramientasMcp", () => {
  it("el servidor real anuncia exactamente las seis herramientas", async () => {
    const r = await verificarHerramientasMcp(rutaServidorHerramientas());

    expect(r).toEqual({ ok: true });
  });

  it("un servidor falso con las mismas herramientas pasa", async () => {
    const r = await verificarHerramientasMcp(servidorFalso([...HERRAMIENTAS_ASISTENTE]));

    expect(r).toEqual({ ok: true });
  });

  it("falla si el servidor anuncia una herramienta de mas", async () => {
    const r = await verificarHerramientasMcp(servidorFalso([...HERRAMIENTAS_ASISTENTE, "ejecutar_sql"]));

    expect(r.ok).toBe(false);
  });

  it("falla si falta una herramienta", async () => {
    const r = await verificarHerramientasMcp(servidorFalso(HERRAMIENTAS_ASISTENTE.slice(1)));

    expect(r.ok).toBe(false);
  });

  it("falla si el comando no existe", async () => {
    const r = await verificarHerramientasMcp({
      comando: join(tmp, "no-existe"),
      argumentos: [],
    });

    expect(r.ok).toBe(false);
  });

  it("falla por timeout si el servidor no responde", async () => {
    const r = await verificarHerramientasMcp(servidorFalso([], true), 300);

    expect(r.ok).toBe(false);
  });
});

describe("leerVersionCli", () => {
  it("devuelve la salida de --version con entorno minimo", async () => {
    const version = await leerVersionCli(process.execPath, { PATH: process.env.PATH });

    expect(version).toMatch(/^v\d+\./);
  });

  it("devuelve null si el ejecutable no existe", async () => {
    expect(await leerVersionCli(join(tmp, "no-existe"), { PATH: process.env.PATH })).toBeNull();
  });
});

describe("crearLecturasReales", () => {
  it("delega en las consultas de db con los filtros adaptados", async () => {
    const lecturas = crearLecturasReales(db, perfil);
    const desde = new Date("2026-03-01T00:00:00Z");
    vi.mocked(buscarOfertasAsistente).mockResolvedValueOnce([
      {
        id: 1,
        titulo: "T",
        empresa: "E",
        ubicacion: null,
        modalidad: "remoto",
        estado: "nueva",
        puntuacion: 50,
        vistaPrimeraVez: desde,
      },
    ]);

    const filas = await lecturas.buscarOfertas({
      texto: "backend",
      estado: "interesa",
      puntuacionMin: 10,
      puntuacionMax: 90,
      modalidad: "remoto",
      desde,
      orden: "fecha",
      limite: 5,
    });

    expect(buscarOfertasAsistente).toHaveBeenCalledWith(db, {
      texto: "backend",
      estado: "interesa",
      puntuacionMin: 10,
      puntuacionMax: 90,
      modalidad: "remoto",
      desde,
      orden: "fecha",
      limite: 5,
    });
    expect(filas).toHaveLength(1);
    expect(filas[0]?.vistaPrimeraVez).toBe(desde);

    await lecturas.buscarOfertas({ orden: "puntuacion", limite: 10 });
    expect(vi.mocked(buscarOfertasAsistente).mock.calls.at(-1)?.[1]).toEqual({
      orden: "puntuacion",
      limite: 10,
    });

    await lecturas.obtenerDetalle(4);
    expect(obtenerDetalleOferta).toHaveBeenCalledWith(db, 4);
    await lecturas.obtenerPuntuacion(5);
    expect(obtenerPuntuacionAsistente).toHaveBeenCalledWith(db, 5);
    await lecturas.contarOfertas({ agruparPor: "estado", desde });
    expect(contarOfertasAsistente).toHaveBeenCalledWith(db, { agruparPor: "estado", desde });
    await lecturas.contarOfertas({ agruparPor: "modalidad" });
    expect(vi.mocked(contarOfertasAsistente).mock.calls.at(-1)?.[1]).toEqual({
      agruparPor: "modalidad",
    });
  });

  it("el perfil de busqueda no incluye el candidato", () => {
    const lecturas = crearLecturasReales(db, perfil);

    expect(lecturas.perfilBusqueda()).toEqual({ ubicacion: { ciudad: "Granada" } });
  });
});

describe("iniciarAsistente", () => {
  let log: MockInstance<typeof console.log>;
  let aviso: MockInstance<typeof console.warn>;
  let error: MockInstance<typeof console.error>;

  beforeEach(() => {
    log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    aviso = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function salida(): string {
    return [log, aviso, error].flatMap((e) => e.mock.calls.map((c) => c.map(String).join(" "))).join("\n");
  }

  function sustitutos(sobre: Record<string, unknown> = {}) {
    const servidor: ServidorInterno = { puerto: 4321, cerrar: vi.fn(async () => undefined) };
    return {
      servidor,
      sustituir: {
        verificarHerramientas: vi.fn(async () => ({ ok: true as const })),
        leerVersion: vi.fn(async () => `${VERSION_CLI_PROBADA} (Claude Code)`),
        iniciarServidor: vi.fn<typeof iniciarServidorInterno>(async () => servidor),
        borrarMensajesAntiguos: vi.fn(async () => 0),
        ...sobre,
      },
    };
  }

  function llamar(env: NodeJS.ProcessEnv, sustituir: object = sustitutos().sustituir) {
    return iniciarAsistente({
      env,
      db,
      perfil,
      tope: new TopeDiario(60),
      ahora: () => AHORA,
      sustituir,
    });
  }

  it("apagado: devuelve null sin imprimir nada", async () => {
    const { sustituir } = sustitutos();

    const r = await llamar({ ASISTENTE_ACTIVO: "0" }, sustituir);

    expect(r).toBeNull();
    expect(salida()).toBe("");
    expect(sustituir.iniciarServidor).not.toHaveBeenCalled();
  });

  it("secreto corto: null y el error no contiene el secreto", async () => {
    const corto = randomBytes(4).toString("hex");

    const r = await llamar(entornoActivo({ ASISTENTE_SECRETO_INTERNO: corto }));

    expect(r).toBeNull();
    expect(error).toHaveBeenCalled();
    expect(salida()).toMatch(/\[ERROR\]/);
    expect(salida()).not.toContain(corto);
  });

  it("sin token de Claude: null con [ERROR]", async () => {
    const { sustituir } = sustitutos();
    const env = entornoActivo();
    delete env.CLAUDE_CODE_OAUTH_TOKEN;

    const r = await llamar(env, sustituir);

    expect(r).toBeNull();
    expect(error.mock.calls.map((c) => String(c[0])).join("\n")).toMatch(/\[ERROR\].*CLAUDE_CODE_OAUTH_TOKEN/);
    expect(sustituir.iniciarServidor).not.toHaveBeenCalled();
  });

  it("imprime los avisos de la configuracion y sigue", async () => {
    const r = await llamar(entornoActivo({ ASISTENTE_MAX_TURNOS: "99" }));

    expect(r).not.toBeNull();
    expect(aviso.mock.calls.map((c) => String(c[0])).join("\n")).toMatch(/ASISTENTE_MAX_TURNOS/);
    await r?.detener();
  });

  it("si no se garantizan las herramientas: null, [ERROR] y no arranca el servidor", async () => {
    const { sustituir } = sustitutos({
      verificarHerramientas: vi.fn(async () => ({ ok: false as const, motivo: "herramienta de mas" })),
    });

    const r = await llamar(entornoActivo(), sustituir);

    expect(r).toBeNull();
    expect(salida()).toMatch(/\[ERROR\].*herramienta de mas/);
    expect(sustituir.iniciarServidor).not.toHaveBeenCalled();
  });

  it("verifica con el servidor de herramientas real por defecto", async () => {
    const { sustituir } = sustitutos();
    delete (sustituir as Record<string, unknown>).verificarHerramientas;

    const r = await llamar(entornoActivo(), sustituir);

    expect(r).not.toBeNull();
    await r?.detener();
  });

  it("registra la version del CLI", async () => {
    const r = await llamar(entornoActivo());

    expect(log.mock.calls.map((c) => String(c[0]))).toContain(
      `[INFO] Asistente: CLI ${VERSION_CLI_PROBADA} (Claude Code)`,
    );
    expect(salida()).not.toMatch(/\[WARNING\].*version/i);
    await r?.detener();
  });

  it("version distinta de la probada: [WARNING] y sigue activo", async () => {
    const { sustituir } = sustitutos({ leerVersion: vi.fn(async () => "9.9.9 (Claude Code)") });

    const r = await llamar(entornoActivo(), sustituir);

    expect(r).not.toBeNull();
    expect(aviso.mock.calls.map((c) => String(c[0])).join("\n")).toMatch(/\[WARNING\].*9\.9\.9/);
    await r?.detener();
  });

  it("no se puede ejecutar el CLI: null con [ERROR]", async () => {
    const { sustituir } = sustitutos({ leerVersion: vi.fn(async () => null) });

    const r = await llamar(entornoActivo(), sustituir);

    expect(r).toBeNull();
    expect(error.mock.calls.map((c) => String(c[0])).join("\n")).toMatch(/\[ERROR\]/);
    expect(sustituir.iniciarServidor).not.toHaveBeenCalled();
  });

  it("arranca el servidor con el verificador del secreto y registra el puerto sin el secreto", async () => {
    const env = entornoActivo();
    const secreto = env.ASISTENTE_SECRETO_INTERNO ?? "";
    const { sustituir, servidor } = sustitutos();

    const r = await llamar(env, sustituir);

    expect(r).not.toBeNull();
    expect(log.mock.calls.map((c) => String(c[0]))).toContain("[INFO] Asistente activo en el puerto 4321");
    expect(salida()).not.toContain(secreto);
    expect(salida()).not.toContain(env.CLAUDE_CODE_OAUTH_TOKEN ?? "");

    const llamada = vi.mocked(sustituir.iniciarServidor).mock.calls[0]?.[0] as unknown as {
      config: { puerto: number };
      verificador: ReturnType<typeof crearVerificador>;
    };
    expect(llamada.config.puerto).toBe(8081);
    const cabeceras = firmarPeticion(secreto, {
      metodo: "GET",
      rutaConConsulta: "/interno/asistente/estado",
      cuerpo: "",
    });
    expect(
      llamada.verificador.verificar({
        cabeceras,
        metodo: "GET",
        rutaConConsulta: "/interno/asistente/estado",
        cuerpo: "",
      }),
    ).toEqual({ ok: true });

    await r?.detener();
    expect(servidor.cerrar).toHaveBeenCalledTimes(1);
  });

  it("el servicio usa los topes con las llamadas del dia UTC", async () => {
    vi.mocked(contarLlamadasAsistenteDesde).mockResolvedValue(7);
    const { sustituir } = sustitutos();

    const r = await llamar(entornoActivo({ ASISTENTE_MAX_MENSAJES_DIA: "20" }), sustituir);
    const { servicio } = vi.mocked(sustituir.iniciarServidor).mock.calls[0]?.[0] as unknown as {
      servicio: { obtenerEstado(s: string | null): Promise<{ cuerpo: object }> };
    };
    const estado = await servicio.obtenerEstado(null);

    expect(estado.cuerpo).toMatchObject({ activo: true, mensajesRestantesDia: 13 });
    expect(contarLlamadasAsistenteDesde).toHaveBeenCalledWith(db, new Date("2026-03-15T00:00:00.000Z"));
    await r?.detener();
  });

  it("puerto ocupado u otro fallo al arrancar el servidor: null con [ERROR]", async () => {
    const { sustituir } = sustitutos({
      iniciarServidor: vi.fn(async () => {
        throw new Error("EADDRINUSE");
      }),
    });

    const r = await llamar(entornoActivo(), sustituir);

    expect(r).toBeNull();
    expect(error.mock.calls.map((c) => String(c[0])).join("\n")).toMatch(/\[ERROR\]/);
  });

  it("nunca lanza, aunque falle una comprobacion", async () => {
    const { sustituir } = sustitutos({
      verificarHerramientas: vi.fn(async () => {
        throw new Error("boom");
      }),
    });

    await expect(llamar(entornoActivo(), sustituir)).resolves.toBeNull();
    expect(salida()).toMatch(/\[ERROR\]/);
  });

  it("borra los mensajes de mas de 30 dias al arrancar y cada 24 horas", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const { sustituir } = sustitutos();

    const r = await llamar(entornoActivo(), sustituir);

    expect(sustituir.borrarMensajesAntiguos).toHaveBeenCalledTimes(1);
    expect(sustituir.borrarMensajesAntiguos).toHaveBeenLastCalledWith(
      new Date(AHORA.getTime() - 30 * 24 * 60 * 60 * 1000),
    );

    await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);
    expect(sustituir.borrarMensajesAntiguos).toHaveBeenCalledTimes(2);

    await r?.detener();
    await vi.advanceTimersByTimeAsync(48 * 60 * 60 * 1000);
    expect(sustituir.borrarMensajesAntiguos).toHaveBeenCalledTimes(2);
  });

  it("un fallo al borrar solo se registra y no impide arrancar", async () => {
    const { sustituir } = sustitutos({
      borrarMensajesAntiguos: vi.fn(async () => {
        throw new Error("sin conexion");
      }),
    });

    const r = await llamar(entornoActivo(), sustituir);

    expect(r).not.toBeNull();
    expect(error.mock.calls.map((c) => String(c[0])).join("\n")).toMatch(/\[ERROR\]/);
    await r?.detener();
  });

  // Los errores impresos no llevan la consulta, sus parametros ni secretos (regla 8).
  const CONSULTA = "insert into mensajes_asistente (texto) values ($1)";

  function errorDeConsulta(texto: string): DrizzleQueryError {
    return new DrizzleQueryError(CONSULTA, [texto], new Error("fallo de insercion"));
  }

  it("un fallo al arrancar con error de base de datos no imprime la consulta ni los parametros", async () => {
    const texto = `Mensaje ${randomBytes(8).toString("hex")}`;
    const { sustituir } = sustitutos({
      iniciarServidor: vi.fn(async () => {
        throw errorDeConsulta(texto);
      }),
    });

    const r = await llamar(entornoActivo(), sustituir);

    expect(r).toBeNull();
    expect(salida()).toMatch(/\[ERROR\] Asistente desactivado/);
    expect(salida()).not.toContain("Failed query");
    expect(salida()).not.toContain(CONSULTA);
    expect(salida()).not.toContain(texto);
  });

  it("la contrasena de DATABASE_URL no sale aunque el error la cite", async () => {
    const contrasena = randomBytes(12).toString("hex");
    const url = `postgres://job_radar:${contrasena}@db.invalid:5432/job_radar_prueba`;
    const { sustituir } = sustitutos({
      iniciarServidor: vi.fn(async () => {
        throw new Error(`conexion a ${url} rechazada`);
      }),
    });

    const r = await llamar(entornoActivo({ DATABASE_URL: url }), sustituir);

    expect(r).toBeNull();
    expect(salida()).not.toContain(contrasena);
  });

  it("un fallo al borrar mensajes antiguos con error de base de datos no imprime la consulta", async () => {
    const texto = `Mensaje ${randomBytes(8).toString("hex")}`;
    const { sustituir } = sustitutos({
      borrarMensajesAntiguos: vi.fn(async () => {
        throw errorDeConsulta(texto);
      }),
    });

    const r = await llamar(entornoActivo(), sustituir);

    expect(r).not.toBeNull();
    expect(salida()).toContain("no se pudieron borrar los mensajes antiguos");
    expect(salida()).not.toContain("Failed query");
    expect(salida()).not.toContain(CONSULTA);
    expect(salida()).not.toContain(texto);
    await r?.detener();
  });
});
