import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  VARIABLES_PERMITIDAS_CLI,
  VARIABLES_PERMITIDAS_SERVIDOR,
  entornoCli,
  entornoServidorHerramientas,
  variablesNoPermitidas,
} from "./entorno.js";

function aleatorio(): string {
  return randomBytes(12).toString("hex");
}

function entornoEntrada() {
  const secretas = {
    TELEGRAM_BOT_TOKEN: aleatorio(),
    TELEGRAM_CHAT_ID: aleatorio(),
    DATABASE_URL: aleatorio(),
    POSTGRES_PASSWORD: aleatorio(),
    JOB_RADAR_SMTP_PASS: aleatorio(),
    JOB_RADAR_CV_PATH: aleatorio(),
    ASISTENTE_SECRETO_INTERNO: aleatorio(),
    OTRA: aleatorio(),
  };
  const permitidas = {
    PATH: `/usr/bin:/${aleatorio()}`,
    LANG: "es_ES.UTF-8",
    CLAUDE_CODE_OAUTH_TOKEN: aleatorio(),
    HOME: `/home/${aleatorio()}`,
  };
  return { secretas, env: { ...secretas, ...permitidas } as NodeJS.ProcessEnv, permitidas };
}

function noContiene(entorno: NodeJS.ProcessEnv, secretas: Record<string, string>): void {
  const claves = Object.keys(entorno);
  const valores = Object.values(entorno);
  for (const [clave, valor] of Object.entries(secretas)) {
    expect(claves).not.toContain(clave);
    expect(valores).not.toContain(valor);
  }
}

describe("entornoCli", () => {
  it("solo contiene la lista blanca y fija los valores propios", () => {
    const { env, secretas, permitidas } = entornoEntrada();
    const home = `/tmp/${aleatorio()}`;
    const resultado = entornoCli(env, home);
    noContiene(resultado, secretas);
    expect(resultado).toEqual({
      PATH: permitidas.PATH,
      LANG: permitidas.LANG,
      CLAUDE_CODE_OAUTH_TOKEN: permitidas.CLAUDE_CODE_OAUTH_TOKEN,
      DISABLE_AUTOUPDATER: "1",
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
      HOME: home,
    });
    expect(variablesNoPermitidas(resultado, VARIABLES_PERMITIDAS_CLI)).toEqual([]);
  });

  it("omite las variables que no existen", () => {
    const resultado = entornoCli({ OTRA: aleatorio() }, "/tmp/x");
    expect(Object.keys(resultado).sort()).toEqual(
      ["CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "DISABLE_AUTOUPDATER", "HOME"].sort(),
    );
  });

  it("el HOME es el temporal, no el del proceso", () => {
    const { env, permitidas } = entornoEntrada();
    expect(entornoCli(env, "/tmp/h").HOME).toBe("/tmp/h");
    expect(entornoCli(env, "/tmp/h").HOME).not.toBe(permitidas.HOME);
  });
});

describe("entornoServidorHerramientas", () => {
  it("solo lleva el socket y el token de turno", () => {
    const socket = `/tmp/${aleatorio()}/herramientas.sock`;
    const token = aleatorio();
    const resultado = entornoServidorHerramientas({ socket, token });
    expect(resultado).toEqual({ ASISTENTE_SOCKET: socket, ASISTENTE_TOKEN_TURNO: token });
    expect(variablesNoPermitidas(resultado, VARIABLES_PERMITIDAS_SERVIDOR)).toEqual([]);
  });

  it("no filtra nada del entorno del proceso", () => {
    const { secretas } = entornoEntrada();
    noContiene(entornoServidorHerramientas({ socket: "/s", token: "t" }), secretas);
  });
});

describe("variablesNoPermitidas", () => {
  it("devuelve las claves fuera de la lista", () => {
    expect(variablesNoPermitidas({ A: "1", B: "2", C: "3" }, ["B"])).toEqual(["A", "C"]);
  });
});
