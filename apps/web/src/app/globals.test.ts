import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const RUTA_GLOBALS = fileURLToPath(new URL("./globals.css", import.meta.url));
const RAIZ_SRC = fileURLToPath(new URL("../", import.meta.url));

interface Regla {
  selectores: string[];
  declaraciones: Map<string, string>;
  cuerpo: string;
  contexto: string[];
}

function sinComentarios(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

function encontrarCierre(css: string, apertura: number): number {
  let profundidad = 0;
  for (let j = apertura; j < css.length; j++) {
    if (css[j] === "{") profundidad++;
    else if (css[j] === "}") {
      profundidad--;
      if (profundidad === 0) return j;
    }
  }
  throw new Error("llave sin cerrar en globals.css");
}

function parsearDeclaraciones(cuerpo: string): Map<string, string> {
  const mapa = new Map<string, string>();
  for (const parte of cuerpo.split(";")) {
    const separador = parte.indexOf(":");
    if (separador === -1) continue;
    mapa.set(parte.slice(0, separador).trim(), parte.slice(separador + 1).trim());
  }
  return mapa;
}

function parsearReglas(css: string, contexto: string[] = []): Regla[] {
  const reglas: Regla[] = [];
  let inicio = 0;
  let i = 0;
  while (i < css.length) {
    const caracter = css[i];
    if (caracter === ";") {
      inicio = i + 1;
      i++;
      continue;
    }
    if (caracter === "{") {
      const prelude = css.slice(inicio, i).trim();
      const cierre = encontrarCierre(css, i);
      const cuerpo = css.slice(i + 1, cierre);
      if (prelude.startsWith("@")) {
        reglas.push(...parsearReglas(cuerpo, [...contexto, prelude]));
      } else {
        reglas.push({
          selectores: prelude.split(",").map((s) => s.trim()),
          declaraciones: parsearDeclaraciones(cuerpo),
          cuerpo,
          contexto,
        });
      }
      i = cierre + 1;
      inicio = i;
      continue;
    }
    i++;
  }
  return reglas;
}

const css = sinComentarios(readFileSync(RUTA_GLOBALS, "utf8"));
const reglas = parsearReglas(css);

const RAIZ_SIN_CONTEXTO = (r: Regla) => r.contexto.length === 0;
const EN_SUPPORTS_SCROLLBAR = (r: Regla) =>
  r.contexto.some((c) => /^@supports\s+not\s+\(scrollbar-color:\s*auto\)$/.test(c));

function reglaCon(
  selector: string,
  filtro: (r: Regla) => boolean = () => true,
): Map<string, string> | undefined {
  return reglas.find((r) => r.selectores.includes(selector) && filtro(r))?.declaraciones;
}

describe("variables de scrollbar en :root", () => {
  it("--scrollbar-thumb usa var(--muted-foreground), directo o dentro de color-mix", () => {
    const raiz = reglaCon(":root", RAIZ_SIN_CONTEXTO);

    expect(raiz?.get("--scrollbar-thumb")).toContain("var(--muted-foreground)");
  });

  it("--scrollbar-thumb-hover usa var(--muted-foreground)", () => {
    const raiz = reglaCon(":root", RAIZ_SIN_CONTEXTO);

    expect(raiz?.get("--scrollbar-thumb-hover")).toBe("var(--muted-foreground)");
  });
});

describe("estilo global de scrollbar", () => {
  it("el selector universal * declara scrollbar-width: thin", () => {
    const universal = reglaCon("*", (r) => RAIZ_SIN_CONTEXTO(r) && r.declaraciones.has("scrollbar-width"));

    expect(universal?.get("scrollbar-width")).toBe("thin");
  });

  it("el selector universal * declara scrollbar-color: var(--scrollbar-thumb) transparent", () => {
    const universal = reglaCon("*", (r) => RAIZ_SIN_CONTEXTO(r) && r.declaraciones.has("scrollbar-color"));

    expect(universal?.get("scrollbar-color")).toBe("var(--scrollbar-thumb) transparent");
  });
});

describe("fallback en @supports not (scrollbar-color: auto)", () => {
  it("resetea scrollbar-width a auto en *", () => {
    const reset = reglaCon("*", (r) => EN_SUPPORTS_SCROLLBAR(r) && r.declaraciones.has("scrollbar-width"));

    expect(reset?.get("scrollbar-width")).toBe("auto");
  });

  it("::-webkit-scrollbar tiene width 8px y height 8px", () => {
    const barra = reglaCon("::-webkit-scrollbar", EN_SUPPORTS_SCROLLBAR);

    expect(barra?.get("width")).toBe("8px");
    expect(barra?.get("height")).toBe("8px");
  });

  it("::-webkit-scrollbar-track es transparent", () => {
    const pista = reglaCon("::-webkit-scrollbar-track", EN_SUPPORTS_SCROLLBAR);
    const fondo = pista?.get("background") ?? pista?.get("background-color");

    expect(fondo).toBe("transparent");
  });

  it("::-webkit-scrollbar-thumb tiene border-radius y fondo var(--scrollbar-thumb)", () => {
    const pulgar = reglaCon("::-webkit-scrollbar-thumb", EN_SUPPORTS_SCROLLBAR);
    const fondo = pulgar?.get("background") ?? pulgar?.get("background-color");

    expect(pulgar?.get("border-radius")).toBeDefined();
    expect(fondo).toBe("var(--scrollbar-thumb)");
  });

  it("::-webkit-scrollbar-thumb:hover usa var(--scrollbar-thumb-hover)", () => {
    const hover = reglaCon("::-webkit-scrollbar-thumb:hover", EN_SUPPORTS_SCROLLBAR);
    const fondo = hover?.get("background") ?? hover?.get("background-color");

    expect(fondo).toBe("var(--scrollbar-thumb-hover)");
  });
});

describe("scrollbar sin ocultar", () => {
  it("no declara scrollbar-width: none en ninguna regla", () => {
    expect(css).not.toMatch(/scrollbar-width\s*:\s*none/);
  });

  it("ninguna regla de scrollbar usa display: none", () => {
    const reglasScrollbar = reglas.filter(
      (r) => r.cuerpo.includes("scrollbar") || r.selectores.some((s) => s.includes("scrollbar")),
    );
    const ocultas = reglasScrollbar.filter((r) => r.declaraciones.get("display") === "none");

    expect(ocultas.map((r) => r.selectores.join(", "))).toEqual([]);
  });
});

describe("alcance del estilo de scrollbar", () => {
  it("ningun otro .css de apps/web/src contiene scrollbar", () => {
    const ficheros = (readdirSync(RAIZ_SRC, { recursive: true }) as string[])
      .filter((rel) => rel.endsWith(".css"))
      .map((rel) => join(RAIZ_SRC, rel))
      .filter((ruta) => ruta !== RUTA_GLOBALS);

    expect(ficheros.length).toBeGreaterThan(0);

    const con = ficheros.filter((ruta) => /scrollbar/i.test(readFileSync(ruta, "utf8")));

    expect(con).toEqual([]);
  });
});
