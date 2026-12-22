import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, describe, it, expect, vi } from "vitest";
import type { OfertaNormalizada } from "../src/connectors/types.js";
import {
  construirArgumentos,
  contabilizarConsumo,
  contabilizarEjecucion,
  ejecutar,
  entornoMinimo,
  leerConfigClaude,
  puntuarLote,
  puntuarOferta,
  TOKENS_ESTIMADOS_SIN_USAGE,
  TopeDiario,
  type ConfigClaude,
  type OpcionesPuntuacion,
  type ResultadoPuntuacion,
} from "../src/scoring/claude.js";
import { cargarPerfil, type Perfil } from "../src/scoring/perfil.js";
import { ESQUEMA_SALIDA_JSON } from "../src/scoring/prompt.js";

const RUTA_PERFIL_REAL = fileURLToPath(
  new URL("../../../config/perfil.yaml", import.meta.url),
);
const perfilReal = cargarPerfil(RUTA_PERFIL_REAL);

const RUTA_FALSO = fileURLToPath(
  new URL("./fixtures/claude-falso.mjs", import.meta.url),
);

const TEXTO_NEUTRO =
  "Equipo de plataforma que mantiene clusters de Kubernetes y modulos de Terraform. Pipelines de CI/CD.";

interface RegistroFalso {
  argv: string[];
  stdin: string;
  envKeys: string[];
}

let dirTemporal = "";

beforeAll(() => {
  dirTemporal = mkdtempSync(join(tmpdir(), "claude-test-"));
});

afterAll(() => {
  rmSync(dirTemporal, { recursive: true, force: true });
});

function oferta(overrides: Partial<OfertaNormalizada> = {}): OfertaNormalizada {
  return {
    ats: "greenhouse",
    slug: "acme-ejemplo",
    idExterno: randomUUID(),
    titulo: "Platform Engineer",
    texto: TEXTO_NEUTRO,
    ubicacion: "Remote - Spain",
    url: "https://boards.greenhouse.io/acme-ejemplo/jobs/0002",
    ...overrides,
  };
}

function configFalsa(overrides: Partial<ConfigClaude> = {}): ConfigClaude {
  return {
    ejecutable: RUTA_FALSO,
    modelo: "sonnet",
    maxLlamadasDia: 30,
    timeoutMs: 5000,
    maxTurnos: 3,
    ...overrides,
  };
}

function rutaRegistro(): string {
  return join(dirTemporal, `${randomUUID()}.json`);
}

interface EntornoFalso {
  entorno: NodeJS.ProcessEnv;
  token: string;
  registro: string;
}

function entornoFalso(modo: string): EntornoFalso {
  const token = randomUUID();
  const registro = rutaRegistro();
  return {
    entorno: {
      PATH: process.env.PATH,
      CLAUDE_CODE_OAUTH_TOKEN: token,
      CLAUDE_FALSO_MODO: modo,
      CLAUDE_FALSO_REGISTRO: registro,
    },
    token,
    registro,
  };
}

function opciones(
  entorno: NodeJS.ProcessEnv,
  overrides: {
    config?: Partial<ConfigClaude>;
    tope?: TopeDiario;
  } = {},
): OpcionesPuntuacion {
  return {
    config: configFalsa(overrides.config),
    tope: overrides.tope ?? new TopeDiario(30),
    entorno,
  };
}

function leerRegistro(ruta: string): RegistroFalso {
  return JSON.parse(readFileSync(ruta, "utf8")) as RegistroFalso;
}

function valorTras(args: string[], flag: string): string | undefined {
  const indice = args.indexOf(flag);
  return indice === -1 ? undefined : args[indice + 1];
}

function detalleDe(resultado: ResultadoPuntuacion): string {
  return resultado.estado === "sin_puntuar" ? resultado.detalle : "";
}

describe("construirArgumentos", () => {
  const args = construirArgumentos({
    modelo: "sonnet",
    maxTurnos: 3,
    promptSistema: "SISTEMA DE PRUEBA con espacios",
  });

  it("incluye -p y la salida en JSON", () => {
    expect(args).toContain("-p");
    expect(valorTras(args, "--output-format")).toBe("json");
  });

  it("pasa el JSON Schema de salida como JSON parseable igual a ESQUEMA_SALIDA_JSON", () => {
    const valor = valorTras(args, "--json-schema");

    expect(valor).toBeDefined();
    expect(JSON.parse(valor ?? "null")).toEqual(ESQUEMA_SALIDA_JSON);
  });

  it("el JSON Schema exige datos_extraidos y valoracion en la raiz", () => {
    const esquema = JSON.parse(valorTras(args, "--json-schema") ?? "null") as {
      required: string[];
    };

    expect(esquema.required).toEqual(expect.arrayContaining(["datos_extraidos", "valoracion"]));
  });

  it("el JSON Schema exige veredicto, motivo_veredicto y resumen dentro de valoracion", () => {
    const esquema = JSON.parse(valorTras(args, "--json-schema") ?? "null") as {
      properties: { valoracion: { required: string[] } };
    };

    expect(esquema.properties.valoracion.required).toEqual(
      expect.arrayContaining(["veredicto", "motivo_veredicto", "resumen"]),
    );
  });

  it("desactiva todas las herramientas integradas con --tools vacio", () => {
    expect(valorTras(args, "--tools")).toBe("");
  });

  it("desactiva los MCP y usa configuracion MCP estricta", () => {
    expect(valorTras(args, "--disallowedTools")).toBe("mcp__*");
    expect(args).toContain("--strict-mcp-config");
  });

  it("no persiste la sesion", () => {
    expect(args).toContain("--no-session-persistence");
  });

  it("limita los turnos al valor recibido", () => {
    expect(valorTras(args, "--max-turns")).toBe("3");
  });

  it("usa el modelo recibido", () => {
    expect(valorTras(args, "--model")).toBe("sonnet");
  });

  it("pasa el prompt de sistema como un unico argumento", () => {
    expect(valorTras(args, "--system-prompt")).toBe(
      "SISTEMA DE PRUEBA con espacios",
    );
  });

  it("nunca incluye --bare, que ignora CLAUDE_CODE_OAUTH_TOKEN", () => {
    expect(args).not.toContain("--bare");
  });
});

describe("leerConfigClaude", () => {
  it("aplica los valores por defecto con el entorno vacio", () => {
    expect(leerConfigClaude({})).toEqual({
      ejecutable: "claude",
      modelo: "sonnet",
      maxLlamadasDia: 60,
      timeoutMs: 120000,
      maxTurnos: 3,
    });
  });

  it("lee los valores del entorno y mantiene maxTurnos fijo a 3", () => {
    const config = leerConfigClaude({
      CLAUDE_EJECUTABLE: "/opt/claude/bin/claude",
      CLAUDE_MODELO: "opus",
      CLAUDE_MAX_LLAMADAS_DIA: "5",
      CLAUDE_TIMEOUT_MS: "1500",
    });

    expect(config).toEqual({
      ejecutable: "/opt/claude/bin/claude",
      modelo: "opus",
      maxLlamadasDia: 5,
      timeoutMs: 1500,
      maxTurnos: 3,
    });
  });

  it("acepta cero llamadas diarias", () => {
    expect(
      leerConfigClaude({ CLAUDE_MAX_LLAMADAS_DIA: "0" }).maxLlamadasDia,
    ).toBe(0);
  });

  it.each(["abc", "-1"])(
    "lanza con el nombre de la variable si CLAUDE_MAX_LLAMADAS_DIA es %s",
    (valor) => {
      expect(() =>
        leerConfigClaude({ CLAUDE_MAX_LLAMADAS_DIA: valor }),
      ).toThrow(/CLAUDE_MAX_LLAMADAS_DIA/);
    },
  );

  it.each(["abc", "0", "-5"])(
    "lanza si CLAUDE_TIMEOUT_MS es %s (debe ser entero > 0)",
    (valor) => {
      expect(() => leerConfigClaude({ CLAUDE_TIMEOUT_MS: valor })).toThrow();
    },
  );

  it("acepta CLAUDE_MAX_LLAMADAS_DIA en el maximo codificado (3000)", () => {
    expect(
      leerConfigClaude({ CLAUDE_MAX_LLAMADAS_DIA: "3000" }).maxLlamadasDia,
    ).toBe(3000);
  });

  it("lanza con el mensaje exacto si CLAUDE_MAX_LLAMADAS_DIA supera el maximo (3001)", () => {
    expect(() =>
      leerConfigClaude({ CLAUDE_MAX_LLAMADAS_DIA: "3001" }),
    ).toThrow(
      "CLAUDE_MAX_LLAMADAS_DIA debe ser un entero entre 0 y 3000",
    );
  });

  it("acepta CLAUDE_TIMEOUT_MS en el maximo codificado (600000)", () => {
    expect(
      leerConfigClaude({ CLAUDE_TIMEOUT_MS: "600000" }).timeoutMs,
    ).toBe(600000);
  });

  it.each(["600001", "2147483647"])(
    "lanza con el nombre de la variable si CLAUDE_TIMEOUT_MS es %s (supera el maximo)",
    (valor) => {
      expect(() => leerConfigClaude({ CLAUDE_TIMEOUT_MS: valor })).toThrow(
        /CLAUDE_TIMEOUT_MS/,
      );
    },
  );
});

describe("leerConfigClaude con CLAUDE_MAX_TOKENS_DIA", () => {
  it("deja maxTokensDia sin definir si la variable no existe o esta vacia", () => {
    expect(leerConfigClaude({}).maxTokensDia).toBeUndefined();
    expect(leerConfigClaude({ CLAUDE_MAX_TOKENS_DIA: "" }).maxTokensDia).toBeUndefined();
  });

  it("lee un entero de tokens diarios", () => {
    expect(leerConfigClaude({ CLAUDE_MAX_TOKENS_DIA: "5000000" }).maxTokensDia).toBe(5000000);
  });

  it("acepta los limites 1 y 100000000", () => {
    expect(leerConfigClaude({ CLAUDE_MAX_TOKENS_DIA: "1" }).maxTokensDia).toBe(1);
    expect(leerConfigClaude({ CLAUDE_MAX_TOKENS_DIA: "100000000" }).maxTokensDia).toBe(100000000);
  });

  it.each(["0", "100000001", "abc", "-5", "1.5"])(
    "lanza con el nombre de la variable si CLAUDE_MAX_TOKENS_DIA es %s",
    (valor) => {
      expect(() => leerConfigClaude({ CLAUDE_MAX_TOKENS_DIA: valor })).toThrow(
        /CLAUDE_MAX_TOKENS_DIA/,
      );
    },
  );
});

describe("entornoMinimo", () => {
  it("conserva PATH, HOME, LANG y CLAUDE_CODE_OAUTH_TOKEN, mas las dos claves fijas", () => {
    const token = randomUUID();
    const minimo = entornoMinimo({
      PATH: "/usr/bin",
      HOME: "/home/prueba",
      LANG: "es_ES.UTF-8",
      CLAUDE_CODE_OAUTH_TOKEN: token,
      DATABASE_URL: "postgres://prueba",
      TELEGRAM_BOT_TOKEN: randomUUID(),
      OTRA_VARIABLE: "valor",
    });

    expect(Object.keys(minimo).sort()).toEqual([
      "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC",
      "CLAUDE_CODE_OAUTH_TOKEN",
      "DISABLE_AUTOUPDATER",
      "HOME",
      "LANG",
      "PATH",
    ]);
    expect(minimo.CLAUDE_CODE_OAUTH_TOKEN).toBe(token);
    expect(minimo.DISABLE_AUTOUPDATER).toBe("1");
    expect(minimo.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC).toBe("1");
  });

  it("descarta DATABASE_URL y TELEGRAM_BOT_TOKEN", () => {
    const minimo = entornoMinimo({
      PATH: "/usr/bin",
      DATABASE_URL: "postgres://prueba",
      TELEGRAM_BOT_TOKEN: randomUUID(),
    });

    expect(minimo).not.toHaveProperty("DATABASE_URL");
    expect(minimo).not.toHaveProperty("TELEGRAM_BOT_TOKEN");
  });

  it("con el origen vacio solo anade las dos claves fijas", () => {
    expect(Object.keys(entornoMinimo({})).sort()).toEqual([
      "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC",
      "DISABLE_AUTOUPDATER",
    ]);
  });
});

describe("TopeDiario", () => {
  const instante = new Date("2026-12-17T10:00:00Z");
  const ahora = () => instante;

  it("consume hasta el maximo y despues devuelve false", () => {
    const tope = new TopeDiario(2, ahora);

    expect(tope.consumir()).toBe(true);
    expect(tope.restantes()).toBe(1);
    expect(tope.consumir()).toBe(true);
    expect(tope.restantes()).toBe(0);
    expect(tope.consumir()).toBe(false);
    expect(tope.restantes()).toBe(0);
  });

  it("con maximo 0 nunca concede llamadas", () => {
    const tope = new TopeDiario(0, ahora);

    expect(tope.consumir()).toBe(false);
    expect(tope.consumir()).toBe(false);
    expect(tope.restantes()).toBe(0);
  });

  it("se reinicia al cambiar el dia UTC", () => {
    let reloj = new Date("2026-12-17T23:59:00Z");
    const tope = new TopeDiario(1, () => reloj);

    expect(tope.consumir()).toBe(true);
    expect(tope.consumir()).toBe(false);

    reloj = new Date("2026-12-18T00:01:00Z");

    expect(tope.restantes()).toBe(1);
    expect(tope.consumir()).toBe(true);
    expect(tope.consumir()).toBe(false);
  });

  it("parte de las llamadas ya usadas hoy si se indican", () => {
    const tope = new TopeDiario(3, ahora, 2);

    expect(tope.restantes()).toBe(1);
    expect(tope.consumir()).toBe(true);
    expect(tope.consumir()).toBe(false);
  });
});

describe("TopeDiario con tokens", () => {
  const instante = new Date("2026-12-17T10:00:00Z");
  const ahora = () => instante;

  it("sin tokens.maximo no limita por tokens aunque se registren muchos", () => {
    const tope = new TopeDiario(2, ahora);

    tope.registrarTokens(1_000_000_000);

    expect(tope.consumir()).toBe(true);
    expect(tope.tokensUsados()).toBe(1_000_000_000);
  });

  it("tokensUsados empieza en 0 y suma lo registrado", () => {
    const tope = new TopeDiario(5, ahora);

    expect(tope.tokensUsados()).toBe(0);
    tope.registrarTokens(40);
    tope.registrarTokens(60);

    expect(tope.tokensUsados()).toBe(100);
  });

  it("consumir devuelve false al alcanzar el maximo de tokens y no gasta una llamada", () => {
    const tope = new TopeDiario(10, ahora, 0, { maximo: 100 });

    tope.registrarTokens(100);

    expect(tope.consumir()).toBe(false);
    expect(tope.restantes()).toBe(10);
    expect(tope.tokensUsados()).toBe(100);
  });

  it("por debajo del maximo de tokens sigue concediendo llamadas", () => {
    const tope = new TopeDiario(10, ahora, 0, { maximo: 100 });

    tope.registrarTokens(99);

    expect(tope.consumir()).toBe(true);
    expect(tope.restantes()).toBe(9);
  });

  it("parte de los tokens ya usados hoy si se indican", () => {
    const tope = new TopeDiario(10, ahora, 0, { maximo: 100, usadosHoy: 100 });

    expect(tope.tokensUsados()).toBe(100);
    expect(tope.consumir()).toBe(false);
  });

  it("aplica el tope de llamadas aunque los tokens esten muy por debajo", () => {
    const tope = new TopeDiario(1, ahora, 0, { maximo: 1_000_000 });

    expect(tope.consumir()).toBe(true);
    expect(tope.consumir()).toBe(false);
  });

  it("los tokens se reinician al cambiar el dia UTC", () => {
    let reloj = new Date("2026-12-17T23:59:00Z");
    const tope = new TopeDiario(10, () => reloj, 0, { maximo: 100 });

    tope.registrarTokens(100);
    expect(tope.consumir()).toBe(false);

    reloj = new Date("2026-12-18T00:01:00Z");

    expect(tope.tokensUsados()).toBe(0);
    expect(tope.consumir()).toBe(true);
  });
});

describe("puntuarOferta y consumo de tokens", () => {
  // Fixture con usage: entrada 1200 + 300 (creacion de cache) + 500 (lectura de cache) = 2000; salida 250.
  const CONSUMO_ESPERADO = { tokensEntrada: 2000, tokensSalida: 250, costeUsd: "0.0123" };
  const AHORA = () => new Date("2026-12-17T10:00:00Z");

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function opcionesConConsumo(
    entorno: NodeJS.ProcessEnv,
    extra: Partial<OpcionesPuntuacion> = {},
  ): OpcionesPuntuacion {
    return { ...opciones(entorno), ...extra };
  }

  it("con usage registra el consumo con la finalidad por defecto extraccion", async () => {
    const { entorno } = entornoFalso("con_usage");
    const registrarConsumo = vi.fn<(finalidad: string, consumo: unknown) => Promise<void>>(async () => undefined);

    const resultado = await puntuarOferta(
      oferta(),
      perfilReal,
      opcionesConConsumo(entorno, { registrarConsumo }),
    );

    expect(resultado.estado).toBe("puntuada");
    expect(registrarConsumo).toHaveBeenCalledTimes(1);
    expect(registrarConsumo).toHaveBeenCalledWith("extraccion", CONSUMO_ESPERADO);
  });

  it("usa la finalidad indicada en las opciones", async () => {
    const { entorno } = entornoFalso("con_usage");
    const registrarConsumo = vi.fn<(finalidad: string, consumo: unknown) => Promise<void>>(async () => undefined);

    await puntuarOferta(
      oferta(),
      perfilReal,
      opcionesConConsumo(entorno, { finalidad: "limpieza", registrarConsumo }),
    );

    expect(registrarConsumo).toHaveBeenCalledWith("limpieza", CONSUMO_ESPERADO);
  });

  it("suma entrada mas salida al tope de tokens del dia", async () => {
    const { entorno } = entornoFalso("con_usage");
    const tope = new TopeDiario(30, AHORA);

    await puntuarOferta(oferta(), perfilReal, opcionesConConsumo(entorno, { tope }));

    expect(tope.tokensUsados()).toBe(2250);
  });

  it("con usage y is_error true registra el consumo igualmente", async () => {
    const { entorno } = entornoFalso("con_usage_error");
    const tope = new TopeDiario(30, AHORA);
    const registrarConsumo = vi.fn<(finalidad: string, consumo: unknown) => Promise<void>>(async () => undefined);

    const resultado = await puntuarOferta(
      oferta(),
      perfilReal,
      opcionesConConsumo(entorno, { tope, registrarConsumo }),
    );

    expect(resultado).toMatchObject({ estado: "sin_puntuar", razon: "error_api" });
    expect(registrarConsumo).toHaveBeenCalledWith("extraccion", CONSUMO_ESPERADO);
    expect(tope.tokensUsados()).toBe(2250);
  });

  it("con usage sin total_cost_usd registra costeUsd null", async () => {
    const { entorno } = entornoFalso("con_usage_sin_coste");
    const registrarConsumo = vi.fn<(finalidad: string, consumo: unknown) => Promise<void>>(async () => undefined);

    await puntuarOferta(oferta(), perfilReal, opcionesConConsumo(entorno, { registrarConsumo }));

    expect(registrarConsumo).toHaveBeenCalledWith("extraccion", {
      ...CONSUMO_ESPERADO,
      costeUsd: null,
    });
  });

  it("sin usage no registra consumo y suma la estimacion TOKENS_ESTIMADOS_SIN_USAGE al tope", async () => {
    const { entorno } = entornoFalso("ok");
    const tope = new TopeDiario(30, AHORA);
    const registrarConsumo = vi.fn<(finalidad: string, consumo: unknown) => Promise<void>>(async () => undefined);
    const avisos = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const resultado = await puntuarOferta(
      oferta(),
      perfilReal,
      opcionesConConsumo(entorno, { tope, registrarConsumo }),
    );

    expect(resultado.estado).toBe("puntuada");
    expect(registrarConsumo).not.toHaveBeenCalled();
    expect(tope.tokensUsados()).toBe(TOKENS_ESTIMADOS_SIN_USAGE);
    expect(avisos).toHaveBeenCalledTimes(1);
  });

  it("usage invalido no registra y suma la estimacion; la puntuacion sigue siendo valida", async () => {
    const { entorno } = entornoFalso("con_usage_invalido");
    const tope = new TopeDiario(30, AHORA);
    const registrarConsumo = vi.fn<(finalidad: string, consumo: unknown) => Promise<void>>(async () => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const resultado = await puntuarOferta(
      oferta(),
      perfilReal,
      opcionesConConsumo(entorno, { tope, registrarConsumo }),
    );

    expect(resultado.estado).toBe("puntuada");
    expect(registrarConsumo).not.toHaveBeenCalled();
    expect(tope.tokensUsados()).toBe(TOKENS_ESTIMADOS_SIN_USAGE);
  });

  it("salida con codigo 0 que no es JSON suma la estimacion al tope sin registrar consumo", async () => {
    const { entorno } = entornoFalso("no_json");
    const tope = new TopeDiario(30, AHORA);
    const registrarConsumo = vi.fn<(finalidad: string, consumo: unknown) => Promise<void>>(async () => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const resultado = await puntuarOferta(
      oferta(),
      perfilReal,
      opcionesConConsumo(entorno, { tope, registrarConsumo }),
    );

    expect(resultado).toMatchObject({ estado: "sin_puntuar", razon: "salida_invalida" });
    expect(tope.tokensUsados()).toBe(TOKENS_ESTIMADOS_SIN_USAGE);
    expect(registrarConsumo).not.toHaveBeenCalled();
  });

  it("is_error sin usage con codigo 0 suma la estimacion al tope", async () => {
    const { entorno } = entornoFalso("is_error");
    const tope = new TopeDiario(30, AHORA);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const resultado = await puntuarOferta(oferta(), perfilReal, opcionesConConsumo(entorno, { tope }));

    expect(resultado).toMatchObject({ estado: "sin_puntuar", razon: "error_api" });
    expect(tope.tokensUsados()).toBe(TOKENS_ESTIMADOS_SIN_USAGE);
  });

  it("el aviso por falta de usage es un mensaje fijo que empieza por [WARNING] y no lleva la oferta", async () => {
    const { entorno, token } = entornoFalso("ok");
    const avisos = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    await puntuarOferta(oferta(), perfilReal, opcionesConConsumo(entorno));

    expect(avisos).toHaveBeenCalledTimes(1);
    const aviso = String(avisos.mock.calls[0]?.[0]);
    expect(aviso.startsWith("[WARNING]")).toBe(true);
    expect(aviso).not.toContain(TEXTO_NEUTRO);
    expect(aviso).not.toContain(token);
  });

  it("agotar el tiempo de espera sin usage suma la estimacion y no registra consumo", async () => {
    const { entorno } = entornoFalso("lento");
    const tope = new TopeDiario(30, AHORA);
    const registrarConsumo = vi.fn<(finalidad: string, consumo: unknown) => Promise<void>>(async () => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const resultado = await puntuarOferta(
      oferta(),
      perfilReal,
      opcionesConConsumo(entorno, { tope, registrarConsumo, config: configFalsa({ timeoutMs: 200 }) }),
    );

    expect(resultado).toMatchObject({ estado: "sin_puntuar", razon: "timeout" });
    expect(tope.tokensUsados()).toBe(TOKENS_ESTIMADOS_SIN_USAGE);
    expect(registrarConsumo).not.toHaveBeenCalled();
  });

  it("agotar el tiempo con usage en la salida suma el usage real y registra el consumo", async () => {
    // El fixture escribe el sobre con usage antes de quedarse colgado; 1500 ms da margen para que llegue.
    const { entorno } = entornoFalso("lento_con_usage");
    const tope = new TopeDiario(30, AHORA);
    const registrarConsumo = vi.fn<(finalidad: string, consumo: unknown) => Promise<void>>(async () => undefined);

    const resultado = await puntuarOferta(
      oferta(),
      perfilReal,
      opcionesConConsumo(entorno, { tope, registrarConsumo, config: configFalsa({ timeoutMs: 1500 }) }),
    );

    expect(resultado).toMatchObject({ estado: "sin_puntuar", razon: "timeout" });
    expect(tope.tokensUsados()).toBe(2250);
    expect(registrarConsumo).toHaveBeenCalledWith("extraccion", CONSUMO_ESPERADO);
  });

  it("un codigo de salida distinto de cero sin usage suma la estimacion y no registra consumo", async () => {
    const { entorno } = entornoFalso("salida_1");
    const tope = new TopeDiario(30, AHORA);
    const registrarConsumo = vi.fn<(finalidad: string, consumo: unknown) => Promise<void>>(async () => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const resultado = await puntuarOferta(
      oferta(),
      perfilReal,
      opcionesConConsumo(entorno, { tope, registrarConsumo }),
    );

    expect(resultado).toMatchObject({ estado: "sin_puntuar", razon: "fallo_ejecucion" });
    expect(tope.tokensUsados()).toBe(TOKENS_ESTIMADOS_SIN_USAGE);
    expect(registrarConsumo).not.toHaveBeenCalled();
  });

  it("un codigo de salida distinto de cero con usage en la salida suma el usage y registra", async () => {
    const { entorno } = entornoFalso("salida_1_con_usage");
    const tope = new TopeDiario(30, AHORA);
    const registrarConsumo = vi.fn<(finalidad: string, consumo: unknown) => Promise<void>>(async () => undefined);

    const resultado = await puntuarOferta(
      oferta(),
      perfilReal,
      opcionesConConsumo(entorno, { tope, registrarConsumo }),
    );

    expect(resultado).toMatchObject({ estado: "sin_puntuar", razon: "fallo_ejecucion" });
    expect(tope.tokensUsados()).toBe(2250);
    expect(registrarConsumo).toHaveBeenCalledWith("extraccion", CONSUMO_ESPERADO);
  });

  it("un ejecutable inexistente no suma tokens ni registra consumo", async () => {
    const tope = new TopeDiario(30, AHORA);
    const registrarConsumo = vi.fn<(finalidad: string, consumo: unknown) => Promise<void>>(async () => undefined);

    const resultado = await puntuarOferta(
      oferta(),
      perfilReal,
      opcionesConConsumo(entornoFalso("ok").entorno, {
        tope,
        registrarConsumo,
        config: configFalsa({ ejecutable: join(dirTemporal, "no-existe", "claude") }),
      }),
    );

    expect(resultado).toMatchObject({ estado: "sin_puntuar", razon: "fallo_ejecucion" });
    expect(tope.tokensUsados()).toBe(0);
    expect(registrarConsumo).not.toHaveBeenCalled();
  });

  it("un registrarConsumo que rechaza no cambia el resultado y los tokens se suman igual", async () => {
    const { entorno } = entornoFalso("con_usage");
    const tope = new TopeDiario(30, AHORA);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const registrarConsumo = vi.fn(async () => {
      throw new Error("sin conexion a la base de datos");
    });

    const resultado = await puntuarOferta(
      oferta(),
      perfilReal,
      opcionesConConsumo(entorno, { tope, registrarConsumo }),
    );

    expect(resultado).toMatchObject({ estado: "puntuada" });
    expect(tope.tokensUsados()).toBe(2250);
  });

  it("un fallo de registrarConsumo no cambia el resultado y el aviso no lleva texto de la oferta ni secretos", async () => {
    const { entorno, token } = entornoFalso("con_usage");
    const avisos = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const registrarConsumo = vi.fn(async () => {
      throw new Error("base de datos no disponible");
    });

    const resultado = await puntuarOferta(
      oferta(),
      perfilReal,
      opcionesConConsumo(entorno, { registrarConsumo }),
    );

    expect(resultado).toMatchObject({ estado: "puntuada", puntuacion: 85 });
    expect(avisos).toHaveBeenCalled();
    const textoAvisos = avisos.mock.calls.flat().map(String).join("\n");
    expect(textoAvisos).not.toContain(TEXTO_NEUTRO);
    expect(textoAvisos).not.toContain(token);
  });

  it("lo que llega a registrarConsumo solo tiene tokensEntrada, tokensSalida y costeUsd", async () => {
    const { entorno } = entornoFalso("con_usage");
    const registrarConsumo = vi.fn<(finalidad: string, consumo: unknown) => Promise<void>>(async () => undefined);

    await puntuarOferta(oferta(), perfilReal, opcionesConConsumo(entorno, { registrarConsumo }));

    const consumo = registrarConsumo.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(Object.keys(consumo).sort()).toEqual(["costeUsd", "tokensEntrada", "tokensSalida"]);
  });

  it("el tope de tokens agotado rechaza la llamada sin lanzar el CLI", async () => {
    const { entorno, registro } = entornoFalso("ok");
    const tope = new TopeDiario(30, AHORA, 0, { maximo: 100, usadosHoy: 100 });

    const resultado = await puntuarOferta(oferta(), perfilReal, opcionesConConsumo(entorno, { tope }));

    expect(resultado).toEqual({
      estado: "sin_puntuar",
      razon: "tope_diario",
      detalle: "Tope diario de llamadas o tokens alcanzado",
    });
    expect(existsSync(registro)).toBe(false);
  });

  it("el consumo de una llamada cuenta contra el tope de tokens de la siguiente", async () => {
    const { entorno } = entornoFalso("con_usage");
    const tope = new TopeDiario(30, AHORA, 0, { maximo: 2000 });
    const opcionesTope = opcionesConConsumo(entorno, { tope });

    const primera = await puntuarOferta(oferta(), perfilReal, opcionesTope);
    const segunda = await puntuarOferta(oferta(), perfilReal, opcionesTope);

    expect(primera.estado).toBe("puntuada");
    expect(segunda).toEqual({
      estado: "sin_puntuar",
      razon: "tope_diario",
      detalle: "Tope diario de llamadas o tokens alcanzado",
    });
  });
});

describe("contabilizarConsumo", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("TOKENS_ESTIMADOS_SIN_USAGE es 50000", () => {
    expect(TOKENS_ESTIMADOS_SIN_USAGE).toBe(50000);
  });

  it("con consumo suma entrada mas salida y registra con la finalidad indicada", async () => {
    const sumar = vi.fn();
    const registrar = vi.fn(async () => undefined);

    await contabilizarConsumo(sumar, "redaccion", { tokensEntrada: 2000, tokensSalida: 250, costeUsd: "0.0123" }, registrar);

    expect(sumar).toHaveBeenCalledWith(2250);
    expect(registrar).toHaveBeenCalledWith("redaccion", { tokensEntrada: 2000, tokensSalida: 250, costeUsd: "0.0123" });
  });

  it("sin consumo suma la estimacion, no registra y avisa con [WARNING] sin datos", async () => {
    const sumar = vi.fn();
    const registrar = vi.fn(async () => undefined);
    const avisos = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    await contabilizarConsumo(sumar, "cribado", null, registrar);

    expect(sumar).toHaveBeenCalledWith(TOKENS_ESTIMADOS_SIN_USAGE);
    expect(registrar).not.toHaveBeenCalled();
    expect(avisos).toHaveBeenCalledTimes(1);
    expect(String(avisos.mock.calls[0]?.[0]).startsWith("[WARNING]")).toBe(true);
  });

  it("sin consumo y sin registrar tambien suma la estimacion", async () => {
    const sumar = vi.fn();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);

    await contabilizarConsumo(sumar, "asistente", null);

    expect(sumar).toHaveBeenCalledWith(TOKENS_ESTIMADOS_SIN_USAGE);
  });

  it("un registrar que rechaza no lanza y el tope ya contiene los tokens", async () => {
    const sumar = vi.fn();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const registrar = vi.fn(async () => {
      throw new Error("fallo de base de datos");
    });

    await expect(
      contabilizarConsumo(sumar, "limpieza", { tokensEntrada: 10, tokensSalida: 5, costeUsd: null }, registrar),
    ).resolves.toBeUndefined();
    expect(sumar).toHaveBeenCalledWith(15);
  });
});

describe("ejecutar: estado, stdout y sinProceso", () => {
  it("una salida con codigo 0 devuelve terminada con el stdout completo", async () => {
    const { entorno } = entornoFalso("ok");

    const r = await ejecutar(RUTA_FALSO, [], "", entorno, 5000);

    expect(r.estado).toBe("terminada");
    if (r.estado === "terminada") {
      expect(JSON.parse(r.stdout)).toMatchObject({ is_error: false });
    }
  });

  it("un ejecutable inexistente devuelve fallo con sinProceso true y stdout vacio", async () => {
    const r = await ejecutar(join(dirTemporal, "no-existe", "claude"), [], "", {}, 5000);

    expect(r).toMatchObject({ estado: "fallo", sinProceso: true, stdout: "" });
  });

  it("un codigo de salida distinto de cero devuelve fallo con sinProceso false y conserva el stdout", async () => {
    const { entorno } = entornoFalso("salida_1_con_usage");

    const r = await ejecutar(RUTA_FALSO, [], "", entorno, 5000);

    expect(r.estado).toBe("fallo");
    if (r.estado === "fallo") {
      expect(r.sinProceso).toBe(false);
      expect(JSON.parse(r.stdout)).toMatchObject({ usage: { output_tokens: 250 } });
    }
  });

  it("el timeout devuelve timeout con el stdout recibido hasta ese momento", async () => {
    const { entorno } = entornoFalso("lento_con_usage");

    const r = await ejecutar(RUTA_FALSO, [], "", entorno, 1500);

    expect(r.estado).toBe("timeout");
    if (r.estado === "timeout") {
      expect(JSON.parse(r.stdout)).toMatchObject({ usage: { output_tokens: 250 } });
    }
  });

  it("el timeout sin salida devuelve timeout con stdout vacio", async () => {
    const { entorno } = entornoFalso("lento");

    const r = await ejecutar(RUTA_FALSO, [], "", entorno, 200);

    expect(r).toEqual({ estado: "timeout", stdout: "" });
  });
});

describe("contabilizarEjecucion", () => {
  const SOBRE_CON_USAGE = JSON.stringify({
    result: "",
    is_error: false,
    usage: { input_tokens: 1200, cache_creation_input_tokens: 300, cache_read_input_tokens: 500, output_tokens: 250 },
    total_cost_usd: 0.0123,
  });
  const CONSUMO_ESPERADO = { tokensEntrada: 2000, tokensSalida: 250, costeUsd: "0.0123" };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("terminada con usage suma entrada mas salida y registra con la finalidad indicada", async () => {
    const sumar = vi.fn();
    const registrar = vi.fn(async () => undefined);

    await contabilizarEjecucion(sumar, "asistente", { estado: "terminada", stdout: SOBRE_CON_USAGE }, registrar);

    expect(sumar).toHaveBeenCalledWith(2250);
    expect(registrar).toHaveBeenCalledWith("asistente", CONSUMO_ESPERADO);
  });

  it("timeout con usage en el stdout suma el usage real y registra", async () => {
    const sumar = vi.fn();
    const registrar = vi.fn(async () => undefined);

    await contabilizarEjecucion(sumar, "cribado", { estado: "timeout", stdout: SOBRE_CON_USAGE }, registrar);

    expect(sumar).toHaveBeenCalledWith(2250);
    expect(registrar).toHaveBeenCalledWith("cribado", CONSUMO_ESPERADO);
  });

  it("fallo con proceso lanzado y usage en el stdout suma y registra", async () => {
    const sumar = vi.fn();
    const registrar = vi.fn(async () => undefined);

    await contabilizarEjecucion(
      sumar,
      "redaccion",
      { estado: "fallo", detalle: "Codigo de salida 1.", stdout: SOBRE_CON_USAGE, sinProceso: false },
      registrar,
    );

    expect(sumar).toHaveBeenCalledWith(2250);
    expect(registrar).toHaveBeenCalledWith("redaccion", CONSUMO_ESPERADO);
  });

  it("timeout sin usage suma la estimacion, no registra y avisa con [WARNING]", async () => {
    const avisos = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const sumar = vi.fn();
    const registrar = vi.fn(async () => undefined);

    await contabilizarEjecucion(sumar, "extraccion", { estado: "timeout", stdout: "" }, registrar);

    expect(sumar).toHaveBeenCalledWith(TOKENS_ESTIMADOS_SIN_USAGE);
    expect(registrar).not.toHaveBeenCalled();
    expect(String(avisos.mock.calls[0]?.[0]).startsWith("[WARNING]")).toBe(true);
  });

  it("fallo con proceso lanzado sin usage suma la estimacion y no registra", async () => {
    const sumar = vi.fn();
    const registrar = vi.fn(async () => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);

    await contabilizarEjecucion(
      sumar,
      "cribado",
      { estado: "fallo", detalle: "Codigo de salida 1.", stdout: "", sinProceso: false },
      registrar,
    );

    expect(sumar).toHaveBeenCalledWith(TOKENS_ESTIMADOS_SIN_USAGE);
    expect(registrar).not.toHaveBeenCalled();
  });

  it("fallo con sinProceso true no suma, no registra y no avisa, aunque el stdout traiga usage", async () => {
    const sumar = vi.fn();
    const registrar = vi.fn(async () => undefined);
    const avisos = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    await contabilizarEjecucion(
      sumar,
      "asistente",
      { estado: "fallo", detalle: "spawn claude ENOENT", stdout: SOBRE_CON_USAGE, sinProceso: true },
      registrar,
    );

    expect(sumar).not.toHaveBeenCalled();
    expect(registrar).not.toHaveBeenCalled();
    expect(avisos).not.toHaveBeenCalled();
  });

  it("sin registrar suma igualmente el usage", async () => {
    const sumar = vi.fn();

    await contabilizarEjecucion(sumar, "extraccion", { estado: "timeout", stdout: SOBRE_CON_USAGE });

    expect(sumar).toHaveBeenCalledWith(2250);
  });

  it("un registrar que rechaza no lanza y los tokens se suman igual", async () => {
    const sumar = vi.fn();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const registrar = vi.fn(async () => {
      throw new Error("base de datos no disponible");
    });

    await expect(
      contabilizarEjecucion(sumar, "extraccion", { estado: "timeout", stdout: SOBRE_CON_USAGE }, registrar),
    ).resolves.toBeUndefined();
    expect(sumar).toHaveBeenCalledWith(2250);
  });
});

describe("puntuarOferta con el ejecutable falso", () => {
  it("modo ok devuelve la puntuacion calculada por el codigo y los motivos del modelo", async () => {
    const { entorno } = entornoFalso("ok");

    const resultado = await puntuarOferta(
      oferta(),
      perfilReal,
      opciones(entorno),
    );

    // Oferta remota en Espana sin ambitos, anos ni sueldo, con el juicio del modo ok:
    // puesto 25 + aprendizaje 20 + ubicacion 20 + ambitos 0 + sueldo sin dato 5
    // + tipo 5 + contrato 5 + experiencia sin anos 5 = 85. Sin penalizaciones.
    expect(resultado).toMatchObject({
      estado: "puntuada",
      puntuacion: 85,
      desglose: expect.objectContaining({ version: 1, prioridad: "aprender", total: 85 }),
      motivos: ["Puesto DevOps", "Remoto en Espana"],
      modelo: "sonnet",
      veredicto: "aceptar",
      motivoVeredicto: "Encaja con el perfil",
      resumen: "Puesto de plataforma en remoto desde Espana, con Kubernetes y Terraform.",
    });
    expect(resultado).not.toHaveProperty("avisoVeredicto");
    expect(resultado).not.toHaveProperty("avisoResumen");
    expect(resultado).toHaveProperty("datosExtraidos.zona_ubicacion", "remoto_espana");
    expect(resultado).toHaveProperty("avisosEvidencia", []);
    expect(resultado).toHaveProperty("filtroDuro.decision", "pasar");
  });

  it("modo ok devuelve un desglose con las ocho variables del baremo y la puntuacion en 0..100", async () => {
    const { entorno } = entornoFalso("ok");

    const resultado = await puntuarOferta(oferta(), perfilReal, opciones(entorno));

    expect(resultado.estado).toBe("puntuada");
    if (resultado.estado !== "puntuada") {
      return;
    }
    expect(resultado.puntuacion).toBeGreaterThanOrEqual(0);
    expect(resultado.puntuacion).toBeLessThanOrEqual(100);
    expect(resultado.desglose.variables.map((v) => v.variable)).toEqual([
      "puesto",
      "aprendizaje",
      "ubicacion",
      "ambitos",
      "sueldo",
      "tipo_empresa",
      "contrato",
      "experiencia",
    ]);
  });

  it("envia la oferta por stdin y no en argv", async () => {
    const { entorno, registro } = entornoFalso("ok");
    const titulo = `Titulo unico ${randomUUID()}`;
    const texto = `Texto unico ${randomUUID()}`;

    await puntuarOferta(
      oferta({ titulo, texto }),
      perfilReal,
      opciones(entorno),
    );

    const datos = leerRegistro(registro);
    expect(datos.stdin).toContain(titulo);
    expect(datos.stdin).toContain(texto);
    expect(datos.argv.join(" ")).not.toContain(titulo);
    expect(datos.argv.join(" ")).not.toContain(texto);
    expect(datos.argv).toContain("-p");
    expect(datos.argv).not.toContain("--bare");
  });

  it("registro.envKeys solo contiene variables que se pasaron al hijo", async () => {
    const { entorno, registro } = entornoFalso("ok");

    await puntuarOferta(oferta(), perfilReal, opciones(entorno));

    const datos = leerRegistro(registro);
    const pasadas = new Set(Object.keys(entorno));
    for (const clave of datos.envKeys) {
      expect(pasadas.has(clave)).toBe(true);
    }
    expect(datos.envKeys).not.toContain("DATABASE_URL");
    expect(datos.envKeys).not.toContain("TELEGRAM_BOT_TOKEN");
  });

  it("modo fuera_rango devuelve salida_invalida", async () => {
    const { entorno } = entornoFalso("fuera_rango");

    const resultado = await puntuarOferta(
      oferta(),
      perfilReal,
      opciones(entorno),
    );

    expect(resultado).toMatchObject({
      estado: "sin_puntuar",
      razon: "salida_invalida",
    });
  });

  it("modo sin_structured devuelve salida_invalida", async () => {
    const { entorno } = entornoFalso("sin_structured");

    const resultado = await puntuarOferta(
      oferta(),
      perfilReal,
      opciones(entorno),
    );

    expect(resultado).toMatchObject({
      estado: "sin_puntuar",
      razon: "salida_invalida",
    });
  });

  it("modo no_json devuelve salida_invalida", async () => {
    const { entorno } = entornoFalso("no_json");

    const resultado = await puntuarOferta(
      oferta(),
      perfilReal,
      opciones(entorno),
    );

    expect(resultado).toMatchObject({
      estado: "sin_puntuar",
      razon: "salida_invalida",
    });
  });

  it("modo is_error devuelve error_api", async () => {
    const { entorno } = entornoFalso("is_error");

    const resultado = await puntuarOferta(
      oferta(),
      perfilReal,
      opciones(entorno),
    );

    expect(resultado).toMatchObject({
      estado: "sin_puntuar",
      razon: "error_api",
    });
  });

  it("modo salida_1 devuelve fallo_ejecucion sin revelar el token en detalle", async () => {
    const { entorno, token } = entornoFalso("salida_1");

    const resultado = await puntuarOferta(
      oferta(),
      perfilReal,
      opciones(entorno),
    );

    expect(resultado).toMatchObject({
      estado: "sin_puntuar",
      razon: "fallo_ejecucion",
    });
    expect(detalleDe(resultado)).not.toContain(token);
    expect(detalleDe(resultado).length).toBeLessThanOrEqual(300);
  });

  it("ejecutable inexistente devuelve fallo_ejecucion", async () => {
    const { entorno } = entornoFalso("ok");

    const resultado = await puntuarOferta(
      oferta(),
      perfilReal,
      opciones(entorno, {
        config: { ejecutable: join(dirTemporal, "no-existe", "claude") },
      }),
    );

    expect(resultado).toMatchObject({
      estado: "sin_puntuar",
      razon: "fallo_ejecucion",
    });
  });

  it("proceso lento con timeoutMs 300 devuelve timeout", async () => {
    const { entorno } = entornoFalso("lento");

    const resultado = await puntuarOferta(
      oferta(),
      perfilReal,
      opciones(entorno, { config: { timeoutMs: 300 } }),
    );

    expect(resultado).toMatchObject({
      estado: "sin_puntuar",
      razon: "timeout",
    });
  });

  it("con el tope agotado devuelve tope_diario sin lanzar el proceso", async () => {
    const { entorno, registro } = entornoFalso("ok");

    const resultado = await puntuarOferta(
      oferta(),
      perfilReal,
      opciones(entorno, { tope: new TopeDiario(0) }),
    );

    expect(resultado).toMatchObject({
      estado: "sin_puntuar",
      razon: "tope_diario",
    });
    expect(existsSync(registro)).toBe(false);
  });
});

describe("puntuarLote", () => {
  it("con tope 2 y 3 ofertas puntua dos y deja la tercera en tope_diario", async () => {
    const { entorno } = entornoFalso("ok");

    const resultados = await puntuarLote(
      [oferta(), oferta(), oferta()],
      perfilReal,
      opciones(entorno, { tope: new TopeDiario(2) }),
    );

    expect(resultados).toHaveLength(3);
    expect(resultados[0]).toMatchObject({ estado: "puntuada", puntuacion: 85 });
    expect(resultados[1]).toMatchObject({ estado: "puntuada", puntuacion: 85 });
    expect(resultados[2]).toMatchObject({
      estado: "sin_puntuar",
      razon: "tope_diario",
    });
  });

  it("nunca lanza aunque todas las ejecuciones fallen", async () => {
    const { entorno } = entornoFalso("salida_1");

    const resultados = await puntuarLote(
      [oferta(), oferta(), oferta()],
      perfilReal,
      opciones(entorno, {
        config: { ejecutable: join(dirTemporal, "no-existe", "claude") },
      }),
    );

    expect(resultados).toHaveLength(3);
    for (const resultado of resultados) {
      expect(resultado).toMatchObject({
        estado: "sin_puntuar",
        razon: "fallo_ejecucion",
      });
    }
  });

  it("devuelve lista vacia para un lote vacio", async () => {
    const { entorno } = entornoFalso("ok");

    const resultados = await puntuarLote(
      [],
      perfilReal,
      opciones(entorno),
    );

    expect(resultados).toEqual([]);
  });
});

describe("puntuarOferta, veredicto del modelo", () => {
  it("modo rechaza devuelve puntuada con veredicto rechazar y su motivo, sin fallar la validacion", async () => {
    const { entorno } = entornoFalso("rechaza");

    const resultado = await puntuarOferta(oferta(), perfilReal, opciones(entorno));

    expect(resultado).toMatchObject({
      estado: "puntuada",
      puntuacion: 85,
      motivos: ["Puesto DevOps", "Remoto en Espana"],
      veredicto: "rechazar",
      motivoVeredicto: "Exige ingles nativo",
    });
    expect(resultado).not.toHaveProperty("avisoVeredicto");
  });

  it("modo sin_veredicto sigue siendo puntuada, con veredicto aceptar, motivo null y aviso", async () => {
    const { entorno } = entornoFalso("sin_veredicto");

    const resultado = await puntuarOferta(oferta(), perfilReal, opciones(entorno));

    expect(resultado).toMatchObject({
      estado: "puntuada",
      puntuacion: 85,
      veredicto: "aceptar",
      motivoVeredicto: null,
    });
    expect(resultado).toHaveProperty("avisoVeredicto", expect.any(String));
  });

  it("modo veredicto_invalido sigue siendo puntuada, con veredicto aceptar y aviso", async () => {
    const { entorno } = entornoFalso("veredicto_invalido");

    const resultado = await puntuarOferta(oferta(), perfilReal, opciones(entorno));

    expect(resultado).toMatchObject({
      estado: "puntuada",
      veredicto: "aceptar",
      motivoVeredicto: null,
    });
    expect(resultado).toHaveProperty("avisoVeredicto", expect.any(String));
  });

  it("un veredicto ausente no convierte la salida en sin_puntuar", async () => {
    const { entorno } = entornoFalso("sin_veredicto");

    const resultado = await puntuarOferta(oferta(), perfilReal, opciones(entorno));

    expect(resultado.estado).toBe("puntuada");
  });
});

describe("puntuarOferta, resumen del modelo", () => {
  it("con un resumen valido devuelve puntuada con resumen string y sin avisoResumen", async () => {
    const { entorno } = entornoFalso("ok");

    const resultado = await puntuarOferta(oferta(), perfilReal, opciones(entorno));

    expect(resultado).toMatchObject({ estado: "puntuada", puntuacion: 85 });
    expect(resultado).toHaveProperty("resumen", expect.any(String));
    expect(resultado).not.toHaveProperty("avisoResumen");
  });

  it("sin el campo resumen sigue siendo puntuada, con resumen null y avisoResumen", async () => {
    const { entorno } = entornoFalso("sin_resumen");

    const resultado = await puntuarOferta(oferta(), perfilReal, opciones(entorno));

    expect(resultado).toMatchObject({
      estado: "puntuada",
      puntuacion: 85,
      veredicto: "aceptar",
      resumen: null,
    });
    expect(resultado).toHaveProperty("avisoResumen", expect.any(String));
  });

  it.each([
    ["vacio o solo espacios", "resumen_vacio"],
    ["que no es texto", "resumen_tipo"],
    ["de mas de 600 caracteres", "resumen_largo"],
  ])("con resumen %s sigue siendo puntuada, con resumen null y avisoResumen", async (_nombre, modo) => {
    const { entorno } = entornoFalso(modo);

    const resultado = await puntuarOferta(oferta(), perfilReal, opciones(entorno));

    expect(resultado).toMatchObject({ estado: "puntuada", puntuacion: 85, resumen: null });
    expect(resultado).toHaveProperty("avisoResumen", expect.any(String));
  });

  it("un resumen invalido no cambia la puntuacion ni el desglose del baremo", async () => {
    const referencia = await puntuarOferta(oferta(), perfilReal, opciones(entornoFalso("ok").entorno));
    const { entorno } = entornoFalso("resumen_tipo");

    const resultado = await puntuarOferta(oferta(), perfilReal, opciones(entorno));

    if (referencia.estado !== "puntuada") {
      throw new Error("[ERROR] la referencia con resumen valido debia puntuarse");
    }
    expect(resultado).toMatchObject({
      estado: "puntuada",
      puntuacion: referencia.puntuacion,
      desglose: referencia.desglose,
    });
  });

  it("el prompt de sistema enviado al CLI pide el resumen", async () => {
    const { entorno, registro } = entornoFalso("ok");

    await puntuarOferta(oferta(), perfilReal, opciones(entorno));

    const argv = leerRegistro(registro).argv;
    expect(valorTras(argv, "--system-prompt")).toMatch(/resumen/);
  });
});

describe("puntuarOferta, extraccion y valoracion en una llamada", () => {
  it("Getafe extraido como espana: la ubicacion usa factores.ubicacion.espana y no desconocida", async () => {
    const { entorno } = entornoFalso("getafe");

    const resultado = await puntuarOferta(
      oferta({ ubicacion: "Getafe (Madrid)" }),
      perfilReal,
      opciones(entorno),
    );

    expect(resultado).toMatchObject({
      estado: "puntuada",
      datosExtraidos: { zona_ubicacion: "espana", ubicacion_normalizada: "Getafe, Madrid" },
      filtroDuro: { decision: "pasar" },
    });
    if (resultado.estado !== "puntuada") {
      return;
    }
    expect(resultado.desglose.variables.find((v) => v.variable === "ubicacion")).toMatchObject({
      factor: perfilReal.baremo.factores.ubicacion.espana,
      detalle: "espana",
    });
  });

  it("una evidencia inventada no descarta la oferta: sigue puntuada con aviso y sin eco de la cita", async () => {
    const { entorno } = entornoFalso("evidencia_inventada");

    const resultado = await puntuarOferta(oferta(), perfilReal, opciones(entorno));

    expect(resultado).toMatchObject({
      estado: "puntuada",
      puntuacion: 85,
      avisosEvidencia: ["evidencia de requisitos no aparece en la oferta"],
    });
    if (resultado.estado !== "puntuada") {
      throw new Error("se esperaba puntuada");
    }
    // El aviso no repite la cita; la cita se conserva en el dato para que la ficha la muestre.
    expect(JSON.stringify(resultado.avisosEvidencia)).not.toContain("COBOL");
  });

  it.each([
    ["una clave extra en datos_extraidos", "campo_extra", "valor-que-no-debe-aparecer"],
    ["un sueldo con min mayor que max", "sueldo_invertido", "40000"],
    ["un sueldo sin moneda", "sueldo_sin_moneda", "28000"],
    ["contrato dentro de valoracion", "contrato_en_valoracion", "indefinido"],
  ])("con %s devuelve salida_invalida con detalle fijo y sin eco del contenido", async (_nombre, modo, eco) => {
    const { entorno } = entornoFalso(modo);

    const resultado = await puntuarOferta(oferta(), perfilReal, opciones(entorno));

    expect(resultado).toEqual({
      estado: "sin_puntuar",
      razon: "salida_invalida",
      detalle: "La salida estructurada no cumple el esquema",
    });
    expect(JSON.stringify(resultado)).not.toContain(eco);
  });

  it("la llamada sigue sin herramientas integradas", async () => {
    const { entorno, registro } = entornoFalso("ok");

    await puntuarOferta(oferta(), perfilReal, opciones(entorno));

    expect(valorTras(leerRegistro(registro).argv, "--tools")).toBe("");
  });
});

// Perfil con el umbral de experiencia y los niveles fijados, independientes del yaml real.
const perfilExperiencia: Perfil = {
  ...perfilReal,
  experiencia_pedida: {
    ...perfilReal.experiencia_pedida,
    descartar_desde_anos: 5,
    niveles_descartados: ["senior", "direccion_tecnica"],
  },
};

describe("puntuarOferta, rechazo por experiencia o nivel", () => {
  it("con 6 anos pedidos devuelve puntuada con rechazoExperiencia que empieza por pide 6 anos", async () => {
    const { entorno } = entornoFalso("experiencia_seis");

    const resultado = await puntuarOferta(oferta(), perfilExperiencia, opciones(entorno));

    expect(resultado).toMatchObject({ estado: "puntuada", datosExtraidos: { experiencia_anos_min: 6 } });
    if (resultado.estado !== "puntuada") {
      throw new Error("se esperaba puntuada");
    }
    expect(resultado.rechazoExperiencia).toMatch(/^pide 6 anos de experiencia/);
  });

  it("con el nivel senior en niveles_descartados devuelve rechazoExperiencia que empieza por nivel senior", async () => {
    const { entorno } = entornoFalso("nivel_senior");

    const resultado = await puntuarOferta(oferta(), perfilExperiencia, opciones(entorno));

    expect(resultado).toMatchObject({ estado: "puntuada", puntuacion: 85, datosExtraidos: { nivel_puesto: "senior" } });
    if (resultado.estado !== "puntuada") {
      throw new Error("se esperaba puntuada");
    }
    expect(resultado.rechazoExperiencia).toMatch(/^nivel senior/);
  });

  it("con nivel desconocido y sin anos pedidos rechazoExperiencia vale null", async () => {
    const { entorno } = entornoFalso("ok");

    const resultado = await puntuarOferta(oferta(), perfilExperiencia, opciones(entorno));

    expect(resultado).toMatchObject({ estado: "puntuada", rechazoExperiencia: null });
  });

  it("con el perfil real y la salida ok rechazoExperiencia vale null", async () => {
    const { entorno } = entornoFalso("ok");

    const resultado = await puntuarOferta(oferta(), perfilReal, opciones(entorno));

    expect(resultado).toMatchObject({ estado: "puntuada", rechazoExperiencia: null });
  });

  it.each([
    ["nivel fuera del enum", "nivel_fuera_de_enum", "trainee"],
    ["nivel_puesto ausente", "nivel_ausente", "nivel_puesto"],
  ])("con %s devuelve salida_invalida sin eco del contenido", async (_nombre, modo, eco) => {
    const { entorno } = entornoFalso(modo);

    const resultado = await puntuarOferta(oferta(), perfilExperiencia, opciones(entorno));

    expect(resultado).toEqual({
      estado: "sin_puntuar",
      razon: "salida_invalida",
      detalle: "La salida estructurada no cumple el esquema",
    });
    expect(JSON.stringify(resultado)).not.toContain(eco);
  });
});

describe("ejecutar con senal de apagado", () => {
  it("al abortar mata el proceso y resuelve enseguida como cancelada", async () => {
    const { entorno } = entornoFalso("lento");
    const apagado = new AbortController();
    setTimeout(() => apagado.abort(), 100);
    const inicio = Date.now();

    const r = await ejecutar(RUTA_FALSO, [], "", entorno, 5000, apagado.signal);

    expect(r).toEqual({
      estado: "fallo",
      detalle: "Cancelada por el apagado",
      stdout: "",
      sinProceso: false,
    });
    // El modo lento tarda 10 s: resolver antes de 3 s demuestra que el proceso se corto.
    expect(Date.now() - inicio).toBeLessThan(3000);
  });

  it("con la senal ya abortada no lanza el proceso", async () => {
    const { entorno, registro } = entornoFalso("ok");
    const apagado = new AbortController();
    apagado.abort();

    const r = await ejecutar(RUTA_FALSO, [], "", entorno, 5000, apagado.signal);

    expect(r).toMatchObject({ estado: "fallo", sinProceso: true, stdout: "" });
    expect(existsSync(registro)).toBe(false);
  });

  it("con una senal que no se aborta la ejecucion termina con normalidad", async () => {
    const { entorno } = entornoFalso("ok");
    const apagado = new AbortController();

    const r = await ejecutar(RUTA_FALSO, [], "", entorno, 5000, apagado.signal);

    expect(r.estado).toBe("terminada");
  });
});

describe("puntuarLote con senal de apagado", () => {
  it("con la senal ya abortada no inicia ninguna llamada", async () => {
    const { entorno, registro } = entornoFalso("ok");
    const apagado = new AbortController();
    apagado.abort();

    const resultados = await puntuarLote(
      [oferta(), oferta()],
      perfilReal,
      { ...opciones(entorno), senal: apagado.signal },
    );

    expect(resultados).toEqual([]);
    expect(existsSync(registro)).toBe(false);
  });

  it("tras abortar no inicia mas llamadas y devuelve solo las completadas", async () => {
    const { entorno } = entornoFalso("con_usage");
    const apagado = new AbortController();
    const resultados = await puntuarLote(
      [oferta(), oferta(), oferta()],
      perfilReal,
      {
        ...opciones(entorno),
        senal: apagado.signal,
        // Se aborta al registrar el consumo de la primera llamada, ya completada.
        registrarConsumo: async () => {
          apagado.abort();
        },
      },
    );

    expect(resultados).toHaveLength(1);
    expect(resultados[0]).toMatchObject({ estado: "puntuada", puntuacion: 85 });
  });

  it("la llamada cancelada en curso no aparece en el array ni cuenta como fallida", async () => {
    const { entorno } = entornoFalso("lento");
    const apagado = new AbortController();
    setTimeout(() => apagado.abort(), 100);

    const resultados = await puntuarLote(
      [oferta(), oferta()],
      perfilReal,
      { ...opciones(entorno), senal: apagado.signal },
    );

    expect(resultados).toEqual([]);
  });
});
