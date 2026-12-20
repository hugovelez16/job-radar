import { describe, expect, it } from "vitest";
import { parsearChangelog, trocearReferencias, urlReferencia } from "./changelog";

function lineas(...filas: string[]): string {
  return filas.join("\n");
}

describe("parsearChangelog", () => {
  it("devuelve lista vacia con un changelog vacio", () => {
    expect(parsearChangelog("")).toEqual([]);
  });

  it("devuelve lista vacia cuando Unreleased solo tiene encabezados sin entradas", () => {
    const contenido = lineas(
      "# Changelog",
      "",
      "## [Unreleased]",
      "",
      "### Anadido",
      "",
      "### Corregido",
      "",
    );

    expect(parsearChangelog(contenido)).toEqual([]);
  });

  it("lee una entrada con su referencia y el texto sin el guion inicial", () => {
    const contenido = lineas(
      "## [Unreleased]",
      "",
      "### Anadido",
      "",
      "- Pagina de novedades (#204)",
      "",
    );

    expect(parsearChangelog(contenido)).toEqual([
      {
        tipo: "Anadido",
        tipoConocido: true,
        entradas: [{ texto: "Pagina de novedades (#204)", referencias: [204] }],
      },
    ]);
  });

  it("deja referencias vacias y el texto intacto cuando la entrada no tiene (#n)", () => {
    const contenido = lineas("## [Unreleased]", "", "### Cambiado", "", "- Ajuste menor de colores", "");

    expect(parsearChangelog(contenido)).toEqual([
      {
        tipo: "Cambiado",
        tipoConocido: true,
        entradas: [{ texto: "Ajuste menor de colores", referencias: [] }],
      },
    ]);
  });

  it("extrae varias referencias de una misma entrada en orden", () => {
    const contenido = lineas(
      "## [Unreleased]",
      "",
      "### Anadido",
      "",
      "- Filtros por fecha y sueldo (#53, #85 y #93)",
      "",
    );

    const [seccion] = parsearChangelog(contenido);

    expect(seccion!.entradas).toHaveLength(1);
    expect(seccion!.entradas[0]!.referencias).toEqual([53, 85, 93]);
    expect(seccion!.entradas[0]!.texto).toBe("Filtros por fecha y sueldo (#53, #85 y #93)");
  });

  it("no repite una referencia que aparece dos veces en la misma entrada", () => {
    const contenido = lineas(
      "## [Unreleased]",
      "",
      "### Corregido",
      "",
      "- Corrige fallo (#12) y vuelve a tocar el mismo punto (#12)",
      "",
    );

    expect(parsearChangelog(contenido)[0]!.entradas[0]!.referencias).toEqual([12]);
  });

  it("anexa las lineas de continuacion con sangria a la entrada sin abrir otra", () => {
    const contenido = lineas(
      "## [Unreleased]",
      "",
      "### Anadido",
      "",
      "- Primera parte de la entrada",
      "  continuacion con la referencia (#77)",
      "",
    );

    const [seccion] = parsearChangelog(contenido);

    expect(seccion!.entradas).toHaveLength(1);
    expect(seccion!.entradas[0]!.texto).toContain("Primera parte de la entrada");
    expect(seccion!.entradas[0]!.texto).toContain("continuacion con la referencia (#77)");
    expect(seccion!.entradas[0]!.referencias).toEqual([77]);
  });

  it("ignora el texto antes del primer encabezado de tipo dentro de Unreleased", () => {
    const contenido = lineas(
      "## [Unreleased]",
      "",
      "Texto introductorio sin tipo",
      "- Entrada huerfana (#999)",
      "",
      "### Anadido",
      "",
      "- Entrada valida (#1)",
      "",
    );

    expect(parsearChangelog(contenido)).toEqual([
      {
        tipo: "Anadido",
        tipoConocido: true,
        entradas: [{ texto: "Entrada valida (#1)", referencias: [1] }],
      },
    ]);
  });

  it("no lee las secciones de otras versiones", () => {
    const contenido = lineas(
      "## [Unreleased]",
      "",
      "### Anadido",
      "",
      "- Cambio pendiente (#10)",
      "",
      "## [1.2.0] - 2026-11-01",
      "",
      "### Anadido",
      "",
      "- Version antigua (#5)",
      "",
    );

    expect(parsearChangelog(contenido)).toEqual([
      {
        tipo: "Anadido",
        tipoConocido: true,
        entradas: [{ texto: "Cambio pendiente (#10)", referencias: [10] }],
      },
    ]);
  });

  it("conserva los encabezados desconocidos con tipoConocido false", () => {
    const contenido = lineas(
      "## [Unreleased]",
      "",
      "### Varios",
      "",
      "- Cambio suelto (#8)",
      "",
    );

    expect(parsearChangelog(contenido)).toEqual([
      {
        tipo: "Varios",
        tipoConocido: false,
        entradas: [{ texto: "Cambio suelto (#8)", referencias: [8] }],
      },
    ]);
  });

  it("reconoce Anadido, Cambiado, Corregido, Eliminado y Seguridad como tipos conocidos", () => {
    const contenido = lineas(
      "## [Unreleased]",
      "",
      "### Anadido",
      "- a (#1)",
      "### Cambiado",
      "- b (#2)",
      "### Corregido",
      "- c (#3)",
      "### Eliminado",
      "- d (#4)",
      "### Seguridad",
      "- e (#5)",
      "",
    );

    const secciones = parsearChangelog(contenido);

    expect(secciones.map((seccion) => seccion.tipo)).toEqual([
      "Anadido",
      "Cambiado",
      "Corregido",
      "Eliminado",
      "Seguridad",
    ]);
    expect(secciones.every((seccion) => seccion.tipoConocido)).toBe(true);
  });

  it("devuelve las secciones en el orden en que aparecen en el fichero", () => {
    const contenido = lineas(
      "## [Unreleased]",
      "",
      "### Corregido",
      "",
      "- Fix (#2)",
      "",
      "### Anadido",
      "",
      "- Nuevo (#1)",
      "",
    );

    expect(parsearChangelog(contenido).map((seccion) => seccion.tipo)).toEqual([
      "Corregido",
      "Anadido",
    ]);
  });

  it("omite las secciones sin entradas y conserva las que tienen", () => {
    const contenido = lineas(
      "## [Unreleased]",
      "",
      "### Anadido",
      "",
      "### Corregido",
      "",
      "- Fix (#2)",
      "",
    );

    expect(parsearChangelog(contenido).map((seccion) => seccion.tipo)).toEqual(["Corregido"]);
  });

  it("produce el mismo resultado con finales de linea \\r\\n y no deja \\r en los textos", () => {
    const lf = lineas(
      "## [Unreleased]",
      "",
      "### Anadido",
      "",
      "- Pagina de novedades (#204)",
      "- Ajuste menor",
      "",
    );
    const crlf = lf.replace(/\n/g, "\r\n");

    const resultado = parsearChangelog(crlf);

    expect(resultado).toEqual(parsearChangelog(lf));
    for (const seccion of resultado) {
      for (const entrada of seccion.entradas) {
        expect(entrada.texto).not.toContain("\r");
      }
    }
  });
});

describe("urlReferencia", () => {
  it("construye la URL del pull request en el repositorio del proyecto", () => {
    expect(urlReferencia(204)).toBe("https://github.com/hugovelez16/job-radar/pull/204");
  });
});

describe("trocearReferencias", () => {
  it("devuelve un unico trozo sin referencia cuando el texto no tiene #n", () => {
    const trozos = trocearReferencias("Ajuste menor de colores");

    expect(trozos.map((trozo) => trozo.texto).join("")).toBe("Ajuste menor de colores");
    expect(trozos.some((trozo) => trozo.referencia !== undefined)).toBe(false);
  });

  it("cada #n es un trozo propio con la referencia numerica y el resto conserva el texto", () => {
    const original = "Pagina de novedades (#204)";

    const trozos = trocearReferencias(original);

    expect(trozos.map((trozo) => trozo.texto).join("")).toBe(original);
    expect(trozos.find((trozo) => trozo.referencia === 204)?.texto).toBe("#204");
  });

  it("separa cada referencia cuando hay varias en el mismo texto", () => {
    const original = "Filtros (#53, #85 y #93)";

    const trozos = trocearReferencias(original);

    expect(trozos.map((trozo) => trozo.texto).join("")).toBe(original);
    expect(
      trozos.filter((trozo) => trozo.referencia !== undefined).map((trozo) => trozo.referencia),
    ).toEqual([53, 85, 93]);
  });

  it("no trata como referencia un # que no va seguido de digitos", () => {
    const original = "Soporte para C# y el simbolo # suelto";

    const trozos = trocearReferencias(original);

    expect(trozos.map((trozo) => trozo.texto).join("")).toBe(original);
    expect(trozos.some((trozo) => trozo.referencia !== undefined)).toBe(false);
  });

  it("devuelve un texto vacio sin referencias cuando la entrada es vacia", () => {
    const trozos = trocearReferencias("");

    expect(trozos.map((trozo) => trozo.texto).join("")).toBe("");
    expect(trozos.some((trozo) => trozo.referencia !== undefined)).toBe(false);
  });
});
