import { describe, it, expect } from "vitest";
import { htmlATexto } from "../src/connectors/greenhouse.js";

const LIMITE_MS = 500;

function medirMs(funcion: () => string): { duracion: number; salida: string } {
  const inicio = performance.now();
  const salida = funcion();
  return { duracion: performance.now() - inicio, salida };
}

describe("htmlATexto - tiempo de ejecucion", () => {
  it("procesa 512 KiB de '<' en menos de 500 ms y devuelve la misma cadena", () => {
    const entrada = "<".repeat(512 * 1024);
    const { duracion, salida } = medirMs(() => htmlATexto(entrada));

    expect(duracion).toBeLessThan(LIMITE_MS);
    expect(salida === entrada).toBe(true);
  });

  it("procesa 256K repeticiones de '<p' en menos de 500 ms y devuelve la misma cadena", () => {
    const entrada = "<p".repeat(256 * 1024);
    const { duracion, salida } = medirMs(() => htmlATexto(entrada));

    expect(duracion).toBeLessThan(LIMITE_MS);
    expect(salida === entrada).toBe(true);
  });
});

describe("htmlATexto - equivalencia con la implementacion actual", () => {
  it("decodifica entidades en una pasada y la segunda solo para lo que queda (&amp;amp; -> &)", () => {
    expect(htmlATexto("&amp;amp;")).toBe("&");
  });

  it("decodifica etiquetas escapadas como texto (&lt;p&gt; se convierte en texto plano y se elimina)", () => {
    expect(htmlATexto("&lt;p&gt;hola&lt;/p&gt;")).toBe("hola");
  });

  it("decodifica entidades con nombre, numericas hexadecimales y decimales", () => {
    expect(htmlATexto("&eacute;&ntilde; &#233; &#x41; &euro;")).toBe(
      "\u00e9\u00f1 \u00e9 A \u20ac",
    );
  });

  it("deja intactas las entidades desconocidas o fuera de rango", () => {
    expect(htmlATexto("&unknown; &#0; &#x110000;")).toBe("&unknown; &#0; &#x110000;");
  });

  it("separa bloques de parrafo con un espacio", () => {
    expect(htmlATexto("<p>a</p><p>b</p>")).toBe("a b");
  });

  it("quita listas con sus items separados por espacio", () => {
    expect(htmlATexto("<ul><li>uno</li><li>dos</li></ul>")).toBe("uno dos");
  });

  it("gestiona una etiqueta de apertura sin cerrar anidada en otra", () => {
    expect(htmlATexto("<a <p>x</p>")).toBe("<a x");
  });

  it("gestiona una etiqueta rota seguida de <br>", () => {
    expect(htmlATexto("<p <br>y")).toBe("y");
  });

  it("conserva un '<' suelto sin '>' de cierre", () => {
    expect(htmlATexto("a < b")).toBe("a < b");
  });

  it("conserva '<div' sin cierre al final del texto", () => {
    expect(htmlATexto("x <div sin cierre")).toBe("x <div sin cierre");
  });

  it("elimina etiquetas no de bloque (<pre>) sin añadir espacio", () => {
    expect(htmlATexto("<pre>a</pre>")).toBe("a");
  });

  it("reconoce etiquetas de bloque en mayusculas con atributos y conserva el texto posterior", () => {
    expect(htmlATexto("<P class='x'>a</P>b")).toBe("a b");
  });

  it("con '<<b>>' deja un '>' sobrante", () => {
    expect(htmlATexto("<<b>>c")).toBe(">c");
  });

  it("decodifica una entidad doble que produce una etiqueta sin volver a eliminarla", () => {
    expect(htmlATexto("<p>&amp;lt;script&amp;gt;</p>")).toBe("<script>");
  });

  it("devuelve cadena vacia para entrada vacia o solo espacios", () => {
    expect(htmlATexto("")).toBe("");
    expect(htmlATexto("   ")).toBe("");
  });

  it("colapsa saltos de linea y tabuladores en un solo espacio", () => {
    expect(htmlATexto("a\n\n\tb")).toBe("a b");
  });
});
