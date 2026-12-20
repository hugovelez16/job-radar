import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, it, expect } from "vitest";
import type { OfertaNormalizada } from "../src/connectors/types.js";
import {
  construirArgumentos,
  entornoMinimo,
  leerConfigClaude,
  puntuarLote,
  puntuarOferta,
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

  it("acepta CLAUDE_MAX_LLAMADAS_DIA en el maximo codificado (1000)", () => {
    expect(
      leerConfigClaude({ CLAUDE_MAX_LLAMADAS_DIA: "1000" }).maxLlamadasDia,
    ).toBe(1000);
  });

  it("lanza con el nombre de la variable si CLAUDE_MAX_LLAMADAS_DIA supera el maximo (1001)", () => {
    expect(() =>
      leerConfigClaude({ CLAUDE_MAX_LLAMADAS_DIA: "1001" }),
    ).toThrow(/CLAUDE_MAX_LLAMADAS_DIA/);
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
