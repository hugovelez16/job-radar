import { randomBytes } from "node:crypto";
import { chmod, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  construirArgumentosCli,
  construirConfigMcp,
  crearEspacioTemporal,
  ejecutarCli,
  interpretarSalidaCli,
} from "./ejecutar-cli.js";
import { MAX_CARACTERES_RESPUESTA } from "./tipos.js";

const ESPERADOS_ALLOWED =
  "mcp__asistente__buscar_ofertas,mcp__asistente__ver_oferta,mcp__asistente__ver_puntuacion," +
  "mcp__asistente__contar_ofertas,mcp__asistente__ver_perfil,mcp__asistente__proponer_cambio_estado," +
  "mcp__asistente__proponer_recalculo";

describe("construirConfigMcp", () => {
  it("genera el unico servidor stdio", () => {
    const json = construirConfigMcp({
      comando: "node",
      argumentos: ["servidor.js"],
      entorno: { ASISTENTE_SOCKET: "/s", ASISTENTE_TOKEN_TURNO: "t" },
    });
    expect(JSON.parse(json)).toEqual({
      mcpServers: {
        asistente: {
          type: "stdio",
          command: "node",
          args: ["servidor.js"],
          env: { ASISTENTE_SOCKET: "/s", ASISTENTE_TOKEN_TURNO: "t" },
        },
      },
    });
  });
});

describe("construirArgumentosCli", () => {
  const args = construirArgumentosCli({
    modelo: "sonnet",
    maxTurnos: 8,
    promptSistema: "sistema",
    configMcp: '{"mcpServers":{}}',
  });

  it("devuelve la lista fija en orden", () => {
    expect(args).toEqual([
      "-p",
      "--output-format",
      "json",
      "--tools",
      "",
      "--mcp-config",
      '{"mcpServers":{}}',
      "--strict-mcp-config",
      "--allowedTools",
      ESPERADOS_ALLOWED,
      "--disallowedTools",
      "Bash,Read,Write,Edit,Glob,Grep,WebFetch,WebSearch,NotebookEdit,Task,Agent",
      "--no-session-persistence",
      "--max-turns",
      "8",
      "--model",
      "sonnet",
      "--system-prompt",
      "sistema",
    ]);
  });

  it("no usa comodines en allowedTools ni opciones prohibidas", () => {
    const permitidas = args[args.indexOf("--allowedTools") + 1] ?? "";
    expect(permitidas).not.toContain("*");
    expect(permitidas.split(",")).toHaveLength(7);
    expect(args).not.toContain("--dangerously-skip-permissions");
    expect(args).not.toContain("--bare");
  });
});

describe("crearEspacioTemporal", () => {
  it("crea la raiz con modo 0700 y la borra, de forma idempotente", async () => {
    const espacio = await crearEspacioTemporal();
    const modo = (await stat(espacio.raiz)).mode & 0o777;
    expect(modo).toBe(0o700);
    expect((await stat(espacio.home)).isDirectory()).toBe(true);
    expect((await stat(espacio.cwd)).isDirectory()).toBe(true);
    expect(espacio.rutaSocket).toBe(join(espacio.raiz, "herramientas.sock"));
    expect(espacio.raiz.startsWith(tmpdir())).toBe(true);

    await espacio.limpiar();
    await expect(stat(espacio.raiz)).rejects.toThrow();
    await expect(espacio.limpiar()).resolves.toBeUndefined();
  });
});

describe("ejecutarCli", () => {
  let dir = "";
  let volcado = "";
  let falso = "";
  let durmiente = "";
  let basura = "";
  let fallo = "";
  let parcial = "";
  let falloConSalida = "";

  async function script(nombre: string, cuerpo: string): Promise<string> {
    const ruta = join(dir, nombre);
    await writeFile(ruta, `#!${process.execPath}\n${cuerpo}\n`);
    await chmod(ruta, 0o755);
    return ruta;
  }

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "asistente-test-"));
    volcado = join(dir, "volcado.json");
    falso = await script(
      "falso.cjs",
      `const fs = require("node:fs");
let entrada = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (t) => { entrada += t; });
process.stdin.on("end", () => {
  fs.writeFileSync(process.argv[2], JSON.stringify({
    env: process.env, argv: process.argv.slice(3), cwd: process.cwd(), entrada,
  }));
  process.stdout.write(JSON.stringify({ result: "hola", is_error: false, num_turns: 2 }));
});`,
    );
    durmiente = await script("durmiente.cjs", "setTimeout(() => {}, 30000);");
    basura = await script("basura.cjs", 'process.stdout.write("esto no es json");');
    fallo = await script("fallo.cjs", 'process.stderr.write("roto"); process.exit(3);');
    parcial = await script(
      "parcial.cjs",
      'process.stdout.write(JSON.stringify({ result: "parcial", is_error: false, usage: { input_tokens: 7 } }));' +
        " setTimeout(() => {}, 30000);",
    );
    falloConSalida = await script(
      "fallo-con-salida.cjs",
      'process.stdout.write(JSON.stringify({ result: "error", is_error: true, usage: { input_tokens: 7 } })); process.exit(3);',
    );
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("pasa el entorno exacto, el cwd temporal, los argumentos y la entrada", async () => {
    const espacio = await crearEspacioTemporal();
    try {
      const marca = randomBytes(8).toString("hex");
      const entorno = { PATH: process.env.PATH ?? "", PRUEBA: marca };
      const r = await ejecutarCli({
        ejecutable: falso,
        argumentos: [volcado, "-p", "--x"],
        entrada: "mensaje de prueba",
        entorno,
        cwd: espacio.cwd,
        timeoutMs: 10000,
      });
      expect(r.estado).toBe("terminada");
      const datos = JSON.parse(await readFile(volcado, "utf8")) as {
        env: Record<string, string>;
        argv: string[];
        cwd: string;
        entrada: string;
      };
      const visto = { ...datos.env };
      // Node puede anadir variables propias (p. ej. PWD no, pero si algunas del runtime): se comprueba
      // que las nuestras estan y que no se ha colado nada del proceso padre.
      expect(visto.PRUEBA).toBe(marca);
      expect(Object.keys(visto).filter((k) => !(k in entorno))).toEqual([]);
      expect(datos.argv).toEqual(["-p", "--x"]);
      expect(datos.entrada).toBe("mensaje de prueba");
      expect(await realpath(datos.cwd)).toBe(await realpath(espacio.cwd));
      if (r.estado === "terminada") {
        expect(JSON.parse(r.stdout)).toMatchObject({ result: "hola" });
      }
    } finally {
      await espacio.limpiar();
    }
  });

  it("mata el proceso al agotar el tiempo", async () => {
    const inicio = Date.now();
    const r = await ejecutarCli({
      ejecutable: durmiente,
      argumentos: [],
      entrada: "",
      entorno: { PATH: process.env.PATH ?? "" },
      cwd: dir,
      timeoutMs: 300,
    });
    expect(r).toEqual({ estado: "timeout", stdout: "" });
    expect(Date.now() - inicio).toBeLessThan(10000);
  });

  it("el timeout conserva el stdout recibido hasta ese momento", async () => {
    const r = await ejecutarCli({
      ejecutable: parcial,
      argumentos: [],
      entrada: "",
      entorno: { PATH: process.env.PATH ?? "" },
      cwd: dir,
      timeoutMs: 1500,
    });
    expect(r.estado).toBe("timeout");
    if (r.estado === "timeout") {
      expect(JSON.parse(r.stdout)).toMatchObject({ usage: { input_tokens: 7 } });
    }
  });

  it("devuelve fallo con sinProceso true si el ejecutable no existe, sin rechazar", async () => {
    const r = await ejecutarCli({
      ejecutable: join(dir, "no-existe"),
      argumentos: [],
      entrada: "",
      entorno: {},
      cwd: dir,
      timeoutMs: 5000,
    });
    expect(r).toMatchObject({ estado: "fallo", sinProceso: true, stdout: "" });
  });

  it("devuelve fallo con codigo de salida distinto de cero, con sinProceso false y stdout vacio", async () => {
    const r = await ejecutarCli({
      ejecutable: fallo,
      argumentos: [],
      entrada: "",
      entorno: { PATH: process.env.PATH ?? "" },
      cwd: dir,
      timeoutMs: 5000,
    });
    expect(r.estado).toBe("fallo");
    if (r.estado === "fallo") {
      expect(r.detalle).toContain("3");
      expect(r.sinProceso).toBe(false);
      expect(r.stdout).toBe("");
    }
  });

  it("un codigo de salida distinto de cero conserva el stdout para contar el consumo", async () => {
    const r = await ejecutarCli({
      ejecutable: falloConSalida,
      argumentos: [],
      entrada: "",
      entorno: { PATH: process.env.PATH ?? "" },
      cwd: dir,
      timeoutMs: 5000,
    });
    expect(r.estado).toBe("fallo");
    if (r.estado === "fallo") {
      expect(r.sinProceso).toBe(false);
      expect(JSON.parse(r.stdout)).toMatchObject({ usage: { input_tokens: 7 } });
    }
  });

  it("devuelve la salida no JSON tal cual para que se interprete despues", async () => {
    const r = await ejecutarCli({
      ejecutable: basura,
      argumentos: [],
      entrada: "",
      entorno: { PATH: process.env.PATH ?? "" },
      cwd: dir,
      timeoutMs: 5000,
    });
    expect(r).toEqual({ estado: "terminada", stdout: "esto no es json" });
    expect(interpretarSalidaCli("esto no es json", [])).toMatchObject({
      ok: false,
      razon: "salida_invalida",
    });
  });
});

describe("interpretarSalidaCli", () => {
  it("interpreta un sobre valido", () => {
    const sobre = JSON.stringify({
      result: "respuesta",
      is_error: false,
      num_turns: 3,
      usage: { input_tokens: 10 },
      total_cost_usd: 0.0123,
    });
    expect(interpretarSalidaCli(sobre, [])).toEqual({
      ok: true,
      texto: "respuesta",
      turnos: 3,
      usage: { input_tokens: 10 },
      totalCostUsd: "0.0123",
      consumo: { tokensEntrada: 10, tokensSalida: 0, costeUsd: "0.0123" },
    });
  });

  it("en la rama ok devuelve consumo con los tokens del uso completo", () => {
    const sobre = JSON.stringify({
      result: "respuesta",
      usage: { input_tokens: 10, cache_read_input_tokens: 4, output_tokens: 5 },
      total_cost_usd: 0.5,
    });

    expect(interpretarSalidaCli(sobre, [])).toMatchObject({
      ok: true,
      consumo: { tokensEntrada: 14, tokensSalida: 5, costeUsd: "0.5" },
    });
  });

  it("en la rama ok consumo es null si el uso no es valido, y la respuesta sigue siendo ok", () => {
    const sobre = JSON.stringify({ result: "respuesta", usage: { input_tokens: -1 } });

    expect(interpretarSalidaCli(sobre, [])).toMatchObject({ ok: true, texto: "respuesta", consumo: null });
  });

  it("recorta el texto al maximo", () => {
    const sobre = JSON.stringify({ result: "x".repeat(MAX_CARACTERES_RESPUESTA + 500) });
    const r = interpretarSalidaCli(sobre, []);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.texto).toHaveLength(MAX_CARACTERES_RESPUESTA);
      expect(r.totalCostUsd).toBeNull();
      expect(r.turnos).toBe(0);
    }
  });

  it("is_error es error_api y redacta los secretos en el detalle", () => {
    const secreto = randomBytes(16).toString("hex");
    const sobre = JSON.stringify({ result: `fallo con ${secreto} dentro`, is_error: true });
    const r = interpretarSalidaCli(sobre, [secreto, ""]);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.razon).toBe("error_api");
      expect(r.detalle).not.toContain(secreto);
      expect(r.detalle).toContain("[redactado]");
    }
  });

  it("recorta el detalle a 300 caracteres", () => {
    const r = interpretarSalidaCli(JSON.stringify({ result: "y".repeat(900), is_error: true }), []);
    if (!r.ok) {
      expect(r.detalle.length).toBeLessThanOrEqual(300);
    }
  });

  it("rechaza lo que no es un objeto o no tiene result de texto", () => {
    expect(interpretarSalidaCli("[1]", [])).toMatchObject({ ok: false, razon: "salida_invalida" });
    expect(interpretarSalidaCli("null", [])).toMatchObject({ ok: false, razon: "salida_invalida" });
    expect(interpretarSalidaCli(JSON.stringify({ result: 5 }), [])).toMatchObject({
      ok: false,
      razon: "salida_invalida",
    });
    expect(interpretarSalidaCli("", [])).toMatchObject({ ok: false, razon: "salida_invalida" });
  });
});
