import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { leerNovedadesJson } from "./leer";

const CONTENIDO_CONFIGURADO = '{"versiones":[]}';
const CONTENIDO_RAIZ = '{"versiones":[{"sha":"raiz123"}]}';
const CONTENIDO_APPS_WEB = '{"versiones":[{"sha":"webapp1"}]}';
const CONTENIDO_LOCAL = '{"versiones":[{"sha":"local12"}]}';

describe("leerNovedadesJson", () => {
  let directorio: string;
  let novedadesPathPrevio: string | undefined;

  beforeEach(() => {
    directorio = mkdtempSync(join(tmpdir(), "novedades-leer-"));
    mkdirSync(join(directorio, "apps", "web"), { recursive: true });
    novedadesPathPrevio = process.env.NOVEDADES_PATH;
    delete process.env.NOVEDADES_PATH;
  });

  afterEach(() => {
    if (novedadesPathPrevio === undefined) {
      delete process.env.NOVEDADES_PATH;
    } else {
      process.env.NOVEDADES_PATH = novedadesPathPrevio;
    }
    vi.restoreAllMocks();
    rmSync(directorio, { recursive: true, force: true });
  });

  function situarCwd(ruta: string) {
    vi.spyOn(process, "cwd").mockReturnValue(ruta);
  }

  it("devuelve cadena vacia cuando no existe ningun novedades.json", () => {
    situarCwd(join(directorio, "apps", "web"));

    expect(leerNovedadesJson()).toBe("");
  });

  it("lee la ruta de NOVEDADES_PATH relativa al cwd", () => {
    writeFileSync(join(directorio, "apps", "web", "config.json"), CONTENIDO_CONFIGURADO);
    process.env.NOVEDADES_PATH = "config.json";
    situarCwd(join(directorio, "apps", "web"));

    expect(leerNovedadesJson()).toBe(CONTENIDO_CONFIGURADO);
  });

  it("prefiere NOVEDADES_PATH aunque existan los ficheros por defecto", () => {
    writeFileSync(join(directorio, "novedades.json"), CONTENIDO_LOCAL);
    writeFileSync(join(directorio, "config.json"), CONTENIDO_CONFIGURADO);
    process.env.NOVEDADES_PATH = "config.json";
    situarCwd(directorio);

    expect(leerNovedadesJson()).toBe(CONTENIDO_CONFIGURADO);
  });

  it("cae a las rutas por defecto cuando NOVEDADES_PATH no existe", () => {
    writeFileSync(join(directorio, "novedades.json"), CONTENIDO_LOCAL);
    process.env.NOVEDADES_PATH = "no-existe.json";
    situarCwd(directorio);

    expect(leerNovedadesJson()).toBe(CONTENIDO_LOCAL);
  });

  it("lee ../../novedades.json desde apps/web sin NOVEDADES_PATH", () => {
    writeFileSync(join(directorio, "novedades.json"), CONTENIDO_RAIZ);
    situarCwd(join(directorio, "apps", "web"));

    expect(leerNovedadesJson()).toBe(CONTENIDO_RAIZ);
  });

  it("prefiere ../../novedades.json a novedades.json del propio cwd", () => {
    writeFileSync(join(directorio, "novedades.json"), CONTENIDO_RAIZ);
    writeFileSync(join(directorio, "apps", "web", "novedades.json"), CONTENIDO_APPS_WEB);
    situarCwd(join(directorio, "apps", "web"));

    expect(leerNovedadesJson()).toBe(CONTENIDO_RAIZ);
  });

  it("lee novedades.json del cwd cuando no hay otra ruta", () => {
    writeFileSync(join(directorio, "apps", "web", "novedades.json"), CONTENIDO_APPS_WEB);
    situarCwd(join(directorio, "apps", "web"));

    expect(leerNovedadesJson()).toBe(CONTENIDO_APPS_WEB);
  });
});
