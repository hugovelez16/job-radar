import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { estructurarDescripcion, type Bloque } from "./descripcion";

// Fixtures grabadas de los conectores del worker (sin datos personales).
function leerFixture(ruta: string): unknown {
  return JSON.parse(
    readFileSync(new URL(`../../../../worker/tests/fixtures/${ruta}`, import.meta.url), "utf8"),
  );
}

// Copia local minima de htmlATexto del worker: decodifica entidades, quita etiquetas y colapsa espacios.
const ENTIDADES: Record<string, string> = {
  "&aacute;": "\u00e1",
  "&eacute;": "\u00e9",
  "&iacute;": "\u00ed",
  "&oacute;": "\u00f3",
  "&uacute;": "\u00fa",
  "&ntilde;": "\u00f1",
  "&uuml;": "\u00fc",
  "&nbsp;": " ",
  "&quot;": '"',
  "&#39;": "'",
};

function htmlATexto(html: string): string {
  let texto = html.replace(/&lt;/g, "<").replace(/&gt;/g, ">");
  texto = texto.replace(/<[^>]*>/g, " ");
  for (const [entidad, sustituto] of Object.entries(ENTIDADES)) {
    texto = texto.split(entidad).join(sustituto);
  }
  texto = texto.replace(/&amp;/g, "&");
  return texto.replace(/\s+/g, " ").trim();
}

function normalizar(texto: string): string {
  return texto.replace(/\s+/g, " ").trim();
}

// Los dos puntos de un encabezado se pierden por diseno: se comparan los textos sin ":" final de bloque.
function comparable(texto: string): string {
  return normalizar(texto.replace(/:(?=\s|$)/g, ""));
}

function textosDe(bloques: Bloque[]): string[] {
  const textos: string[] = [];
  for (const bloque of bloques) {
    if (bloque.tipo === "lista") {
      for (const item of bloque.items) {
        textos.push(item.texto, ...item.subitems);
      }
    } else {
      textos.push(bloque.texto);
    }
  }
  return textos;
}

function esTipoValido(bloque: Bloque): boolean {
  if (bloque.tipo === "titulo" || bloque.tipo === "parrafo") {
    return typeof bloque.texto === "string" && bloque.texto.length > 0;
  }
  if (bloque.tipo === "lista") {
    return bloque.items.length > 0 && bloque.items.every((item) => item.texto.length > 0);
  }
  return false;
}

describe("estructurarDescripcion - casos basicos", () => {
  it("devuelve lista vacia para texto vacio o solo espacios", () => {
    expect(estructurarDescripcion("")).toEqual([]);
    expect(estructurarDescripcion("   \n\t  ")).toEqual([]);
  });

  it("una sola linea corta es un unico parrafo", () => {
    expect(estructurarDescripcion("Hola mundo")).toEqual([
      { tipo: "parrafo", texto: "Hola mundo" },
    ]);
  });

  it("une lineas consecutivas de prosa en un parrafo con espacio", () => {
    expect(estructurarDescripcion("Linea uno\nlinea dos")).toEqual([
      { tipo: "parrafo", texto: "Linea uno linea dos" },
    ]);
  });

  it("separa parrafos por lineas en blanco", () => {
    expect(estructurarDescripcion("Primer parrafo.\n\nSegundo parrafo.")).toEqual([
      { tipo: "parrafo", texto: "Primer parrafo." },
      { tipo: "parrafo", texto: "Segundo parrafo." },
    ]);
  });

  it("no interpreta HTML y devuelve el contenido literal como parrafo", () => {
    expect(estructurarDescripcion("<script>alert(1)</script>")).toEqual([
      { tipo: "parrafo", texto: "<script>alert(1)</script>" },
    ]);
  });

  it("es determinista: dos llamadas con la misma entrada dan el mismo resultado", () => {
    const entrada = "Requisitos:\n- Python\n  - SQL\n\nOfrecemos remoto.";
    expect(estructurarDescripcion(entrada)).toEqual(estructurarDescripcion(entrada));
  });
});

describe("estructurarDescripcion - encabezados", () => {
  it("una linea corta que termina en ':' es titulo sin los dos puntos", () => {
    expect(estructurarDescripcion("Requisitos:\nSaber Python y SQL.")).toEqual([
      { tipo: "titulo", texto: "Requisitos" },
      { tipo: "parrafo", texto: "Saber Python y SQL." },
    ]);
  });

  it("una linea corta en mayusculas sin punto final es titulo", () => {
    expect(estructurarDescripcion("QUE OFRECEMOS\nSalario competitivo.")).toEqual([
      { tipo: "titulo", texto: "QUE OFRECEMOS" },
      { tipo: "parrafo", texto: "Salario competitivo." },
    ]);
  });

  it("una linea en mayusculas de menos de 3 letras no es titulo", () => {
    expect(estructurarDescripcion("OK")).toEqual([{ tipo: "parrafo", texto: "OK" }]);
  });

  it("una linea en mayusculas con punto final no es titulo", () => {
    expect(estructurarDescripcion("IMPORTANTE.")).toEqual([
      { tipo: "parrafo", texto: "IMPORTANTE." },
    ]);
  });

  it("una linea de mas de 80 caracteres que termina en ':' no es titulo", () => {
    const linea = "Frase larga sin fin que supera con claridad el limite de ochenta caracteres para un titulo:";
    expect(linea.length).toBeGreaterThan(80);
    const bloques = estructurarDescripcion(linea);
    expect(bloques).toHaveLength(1);
    expect(bloques[0]?.tipo).toBe("parrafo");
  });
});

describe("estructurarDescripcion - listas", () => {
  it.each([
    ["- "],
    ["* "],
    ["\u2022 "],
    ["\u2013 "],
    ["\u00b7 "],
    ["1. "],
    ["1) "],
  ])("reconoce la vineta '%s' y quita el marcador del texto", (marca) => {
    expect(estructurarDescripcion(`${marca}Uno\n${marca}Dos`)).toEqual([
      {
        tipo: "lista",
        items: [
          { texto: "Uno", subitems: [] },
          { texto: "Dos", subitems: [] },
        ],
      },
    ]);
  });

  it("un encabezado seguido de vinetas da titulo y lista", () => {
    expect(estructurarDescripcion("Requisitos:\n- Python\n- SQL")).toEqual([
      { tipo: "titulo", texto: "Requisitos" },
      {
        tipo: "lista",
        items: [
          { texto: "Python", subitems: [] },
          { texto: "SQL", subitems: [] },
        ],
      },
    ]);
  });

  it("una vineta con sangria es subitem del ultimo item (espacios)", () => {
    expect(estructurarDescripcion("- Backend\n  - Python\n  - SQL\n- Frontend")).toEqual([
      {
        tipo: "lista",
        items: [
          { texto: "Backend", subitems: ["Python", "SQL"] },
          { texto: "Frontend", subitems: [] },
        ],
      },
    ]);
  });

  it("una vineta con sangria es subitem del ultimo item (tabulador)", () => {
    expect(estructurarDescripcion("- Backend\n\t- Python")).toEqual([
      {
        tipo: "lista",
        items: [{ texto: "Backend", subitems: ["Python"] }],
      },
    ]);
  });

  it("separa en parrafo previo y lista las vinetas en linea ' \u2022 ' de texto plano", () => {
    expect(estructurarDescripcion("Buscamos perfil senior. \u2022 Python \u2022 SQL \u2022 Docker")).toEqual([
      { tipo: "parrafo", texto: "Buscamos perfil senior." },
      {
        tipo: "lista",
        items: [
          { texto: "Python", subitems: [] },
          { texto: "SQL", subitems: [] },
          { texto: "Docker", subitems: [] },
        ],
      },
    ]);
  });

  it("separa en parrafo previo y lista las vinetas en linea ' \u00b7 ' de texto plano", () => {
    expect(estructurarDescripcion("Buscamos perfil senior. \u00b7 Python \u00b7 SQL")).toEqual([
      { tipo: "parrafo", texto: "Buscamos perfil senior." },
      {
        tipo: "lista",
        items: [
          { texto: "Python", subitems: [] },
          { texto: "SQL", subitems: [] },
        ],
      },
    ]);
  });
});

describe("estructurarDescripcion - bordes", () => {
  it("un texto largo sin estructura se parte en parrafos en limites de frase sin perder texto", () => {
    const frases: string[] = [];
    let i = 0;
    while (frases.join(" ").length < 3000) {
      frases.push(`Frase de relleno numero ${i} para el texto de prueba.`);
      i += 1;
    }
    const original = frases.join(" ");

    const bloques = estructurarDescripcion(original);

    expect(bloques.length).toBeGreaterThan(1);
    for (const bloque of bloques) {
      expect(bloque.tipo).toBe("parrafo");
      if (bloque.tipo === "parrafo") {
        expect(bloque.texto.length).toBeLessThanOrEqual(700);
      }
    }
    expect(comparable(textosDe(bloques).join(" "))).toBe(comparable(original));
  });

  it("una sola frase que supera 700 caracteres se devuelve entera", () => {
    const frase = "palabra ".repeat(120).trim() + ".";
    const bloques = estructurarDescripcion(frase);
    expect(bloques).toEqual([{ tipo: "parrafo", texto: frase }]);
  });
});

describe("estructurarDescripcion - fixtures de ATS", () => {
  it("Greenhouse: el contenido HTML decodificado da bloques validos sin perder texto", () => {
    const datos = leerFixture("greenhouse/jobs.json") as { jobs: Array<{ content?: string }> };
    const ofertas = datos.jobs.filter((job) => typeof job.content === "string");
    expect(ofertas.length).toBeGreaterThan(0);

    for (const oferta of ofertas) {
      const original = htmlATexto(oferta.content as string);
      const bloques = estructurarDescripcion(original);
      expect(bloques.length).toBeGreaterThan(0);
      expect(bloques.every(esTipoValido)).toBe(true);
      expect(comparable(textosDe(bloques).join(" "))).toBe(comparable(original));
    }
  });

  it("Lever: descriptionPlain da bloques validos sin perder texto", () => {
    const ofertas = (leerFixture("lever/postings.json") as Array<{ descriptionPlain?: string }>).filter(
      (oferta) => typeof oferta.descriptionPlain === "string",
    );
    expect(ofertas.length).toBeGreaterThan(0);

    for (const oferta of ofertas) {
      const original = oferta.descriptionPlain as string;
      const bloques = estructurarDescripcion(original);
      expect(bloques.length).toBeGreaterThan(0);
      expect(bloques.every(esTipoValido)).toBe(true);
      expect(comparable(textosDe(bloques).join(" "))).toBe(comparable(original));
    }
  });

  it("Ashby: descriptionPlain da bloques validos sin perder texto", () => {
    const datos = leerFixture("ashby/job-board.json") as {
      jobs: Array<{ descriptionPlain?: string }>;
    };
    const ofertas = datos.jobs.filter((job) => typeof job.descriptionPlain === "string");
    expect(ofertas.length).toBeGreaterThan(0);

    for (const oferta of ofertas) {
      const original = oferta.descriptionPlain as string;
      const bloques = estructurarDescripcion(original);
      expect(bloques.length).toBeGreaterThan(0);
      expect(bloques.every(esTipoValido)).toBe(true);
      expect(comparable(textosDe(bloques).join(" "))).toBe(comparable(original));
    }
  });

  it("Greenhouse sintetico: una sola linea con Responsabilidades y Requisitos no pierde texto", () => {
    const original =
      "Responsabilidades: Disenar APIs de integracion. Requisitos: Python y SQL. Ofrecemos: trabajo remoto.";
    const bloques = estructurarDescripcion(original);
    expect(bloques.length).toBeGreaterThan(0);
    expect(bloques.every(esTipoValido)).toBe(true);
    expect(comparable(textosDe(bloques).join(" "))).toBe(comparable(original));
  });

  it("Lever/Ashby sintetico: saltos de linea y vinetas dan titulo, parrafo y lista", () => {
    const original = [
      "Somos un equipo pequeno.",
      "",
      "Requisitos:",
      "- Python",
      "- SQL",
      "",
      "Ofrecemos:",
      "* Trabajo remoto",
    ].join("\n");

    expect(estructurarDescripcion(original)).toEqual([
      { tipo: "parrafo", texto: "Somos un equipo pequeno." },
      { tipo: "titulo", texto: "Requisitos" },
      {
        tipo: "lista",
        items: [
          { texto: "Python", subitems: [] },
          { texto: "SQL", subitems: [] },
        ],
      },
      { tipo: "titulo", texto: "Ofrecemos" },
      {
        tipo: "lista",
        items: [{ texto: "Trabajo remoto", subitems: [] }],
      },
    ]);
  });
});
