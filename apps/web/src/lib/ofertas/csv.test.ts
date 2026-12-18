import type { Candidatura } from "@job-radar/db";
import { describe, expect, it } from "vitest";
import { construirFilaCsv, escaparCampo, generarCsv, type FilaCsv } from "./csv";

const CABECERA = "empresa,puesto,fecha,estado,nota,enlace";

function fila(sobrescribir: Partial<FilaCsv> = {}): FilaCsv {
  return {
    empresa: "Acme",
    puesto: "Ingeniero backend",
    fecha: "2026-03-05",
    estado: "aplicada",
    nota: "Hablado con RRHH",
    enlace: "https://example.com/ofertas/1",
    ...sobrescribir,
  };
}

function candidatura(sobrescribir: Partial<Candidatura> = {}): Candidatura {
  return {
    id: 1,
    empresa: "Acme",
    titulo: "Ingeniero backend",
    url: "https://example.com/ofertas/1",
    estado: "aplicada",
    notas: null,
    actualizadoEn: new Date("2026-03-06T10:00:00.000Z"),
    ...sobrescribir,
  };
}

describe("escaparCampo", () => {
  it("devuelve el valor tal cual si no tiene caracteres especiales", () => {
    expect(escaparCampo("Backend Node")).toBe("Backend Node");
  });

  it("devuelve cadena vacia para un valor vacio", () => {
    expect(escaparCampo("")).toBe("");
  });

  it("encierra entre comillas un campo con coma", () => {
    expect(escaparCampo("a,b")).toBe('"a,b"');
  });

  it("duplica las comillas internas y encierra el campo", () => {
    expect(escaparCampo('di "hola"')).toBe('"di ""hola"""');
  });

  it.each(["l1\nl2", "l1\rl2"])("encierra entre comillas un campo con salto de linea %j", (valor) => {
    expect(escaparCampo(valor)).toBe(`"${valor}"`);
  });

  it("no altera un signo de formula que no esta al inicio", () => {
    expect(escaparCampo("a=b")).toBe("a=b");
    expect(escaparCampo("a-b")).toBe("a-b");
  });

  it("neutraliza la formula precedida de espacios o caracteres de control", () => {
    expect(escaparCampo(" =x")).toBe("' =x");
    expect(escaparCampo("\u0000=x")).toBe("'\u0000=x");
    expect(escaparCampo("\v@x")).toBe("'\v@x");
  });

  describe("neutralizacion de inyeccion de formulas", () => {
    it.each([
      ["=SUMA(A1)", "'=SUMA(A1)"],
      ["+34", "'+34"],
      ["-5", "'-5"],
      ["@usuario", "'@usuario"],
      ["\tcelda", "'\tcelda"],
    ])("antepone apostrofe si el valor %j empieza por formula", (valor, esperado) => {
      expect(escaparCampo(valor)).toBe(esperado);
    });

    it("antepone apostrofe y luego encierra entre comillas un CR inicial", () => {
      expect(escaparCampo("\rcelda")).toBe("\"'\rcelda\"");
    });

    it("neutraliza y despues escapa un valor con coma", () => {
      expect(escaparCampo("=a,b")).toBe("\"'=a,b\"");
    });

    it("neutraliza y despues escapa un valor con comillas", () => {
      expect(escaparCampo('=HYPERLINK("x")')).toBe('"\'=HYPERLINK(""x"")"');
    });
  });
});

describe("generarCsv", () => {
  it("sin filas devuelve solo la cabecera seguida de CRLF", () => {
    expect(generarCsv([])).toBe(`${CABECERA}\r\n`);
  });

  it("escribe la cabecera y una fila por candidatura en el orden recibido", () => {
    const csv = generarCsv([fila({ empresa: "Beta" }), fila({ empresa: "Acme" })]);

    expect(csv).toBe(
      `${CABECERA}\r\n` +
        "Beta,Ingeniero backend,2026-03-05,aplicada,Hablado con RRHH,https://example.com/ofertas/1\r\n" +
        "Acme,Ingeniero backend,2026-03-05,aplicada,Hablado con RRHH,https://example.com/ofertas/1\r\n",
    );
  });

  it("separa las lineas solo con CRLF y termina con CRLF", () => {
    const csv = generarCsv([fila()]);

    expect(csv.endsWith("\r\n")).toBe(true);
    expect(csv.split("\r\n")).toEqual([
      CABECERA,
      "Acme,Ingeniero backend,2026-03-05,aplicada,Hablado con RRHH,https://example.com/ofertas/1",
      "",
    ]);
    expect(csv).not.toMatch(/(^|[^\r])\n/);
  });

  it("deja vacio el campo nota cuando no tiene contenido", () => {
    const csv = generarCsv([fila({ nota: "" })]);

    expect(csv.split("\r\n")[1]).toBe(
      "Acme,Ingeniero backend,2026-03-05,aplicada,,https://example.com/ofertas/1",
    );
  });

  it("encierra entre comillas un campo con salto de linea dentro de su fila", () => {
    const csv = generarCsv([fila({ nota: "Linea 1\nLinea 2" })]);

    expect(csv).toBe(
      `${CABECERA}\r\n` +
        'Acme,Ingeniero backend,2026-03-05,aplicada,"Linea 1\nLinea 2",https://example.com/ofertas/1\r\n',
    );
  });

  it("escapa comas y comillas de los campos de cada fila", () => {
    const csv = generarCsv([fila({ empresa: 'Acme, "S.L."' })]);

    expect(csv.split("\r\n")[1]).toBe(
      '"Acme, ""S.L."""' + ",Ingeniero backend,2026-03-05,aplicada,Hablado con RRHH,https://example.com/ofertas/1",
    );
  });

  it("neutraliza formulas en cualquier campo de la fila", () => {
    const csv = generarCsv([fila({ puesto: "=SUMA(A1)" })]);

    expect(csv.split("\r\n")[1]).toBe(
      "Acme,'=SUMA(A1),2026-03-05,aplicada,Hablado con RRHH,https://example.com/ofertas/1",
    );
  });
});

describe("construirFilaCsv", () => {
  it("mapea empresa, titulo como puesto y url como enlace", () => {
    const resultado = construirFilaCsv(
      candidatura({
        empresa: "Beta",
        titulo: "Backend",
        url: "https://example.com/ofertas/9",
        estado: "entrevista",
      }),
    );

    expect(resultado).toEqual({
      empresa: "Beta",
      puesto: "Backend",
      fecha: "2026-03-06",
      estado: "entrevista",
      nota: "",
      enlace: "https://example.com/ofertas/9",
    });
  });

  it("usa la fecha de CV enviado y separa la nota de la linea de CV", () => {
    const resultado = construirFilaCsv(
      candidatura({ notas: "CV enviado: 2026-02-20\nHablado con RRHH" }),
    );

    expect(resultado).toMatchObject({ fecha: "2026-02-20", nota: "Hablado con RRHH" });
  });

  it("con solo la linea de CV deja la nota vacia", () => {
    const resultado = construirFilaCsv(candidatura({ notas: "CV enviado: 2026-02-20" }));

    expect(resultado).toMatchObject({ fecha: "2026-02-20", nota: "" });
  });

  it("sin linea de CV usa la fecha de actualizacion y conserva la nota completa", () => {
    const resultado = construirFilaCsv(
      candidatura({ notas: "Primera linea\nSegunda linea" }),
    );

    expect(resultado).toMatchObject({
      fecha: "2026-03-06",
      nota: "Primera linea\nSegunda linea",
    });
  });

  it("sin notas usa la fecha de actualizacion y nota vacia", () => {
    const resultado = construirFilaCsv(candidatura({ notas: null }));

    expect(resultado).toMatchObject({ fecha: "2026-03-06", nota: "" });
  });

  it("toma la fecha de actualizacion en UTC y no en la hora local", () => {
    const resultado = construirFilaCsv(
      candidatura({ notas: null, actualizadoEn: new Date("2026-02-28T23:30:00.000Z") }),
    );

    expect(resultado.fecha).toBe("2026-02-28");
  });
});
