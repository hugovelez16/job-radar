import { describe, expect, it } from "vitest";
import {
  esVersionDesplegada,
  ordenarVersiones,
  parsearNovedadesJson,
  referenciasDeVersion,
  type VersionNovedades,
} from "./versiones";

const CONTENIDO_VALIDO = JSON.stringify({
  versiones: [
    {
      sha: "abc1234",
      fecha: "2026-12-01T10:00:00Z",
      secciones: [{ tipo: "Anadido", entradas: [{ texto: "Algo (#12)" }] }],
    },
  ],
});

function version(sha: string, referencias: number[] = []): VersionNovedades {
  return {
    sha,
    fecha: null,
    secciones: [
      {
        tipo: "Anadido",
        tipoConocido: true,
        entradas: [{ texto: `Cambio de ${sha}`, referencias }],
      },
    ],
  };
}

describe("parsearNovedadesJson", () => {
  it("devuelve null con contenido vacio", () => {
    expect(parsearNovedadesJson("")).toBeNull();
  });

  it("devuelve null con solo espacios", () => {
    expect(parsearNovedadesJson("   \n  ")).toBeNull();
  });

  it("devuelve null cuando el contenido no es JSON valido", () => {
    expect(parsearNovedadesJson("{no es json")).toBeNull();
  });

  it("devuelve null cuando la raiz no tiene el array versiones", () => {
    expect(parsearNovedadesJson(JSON.stringify({ otra: [] }))).toBeNull();
  });

  it("devuelve null cuando la raiz es un array y no un objeto con versiones", () => {
    expect(parsearNovedadesJson("[]")).toBeNull();
  });

  it("devuelve null cuando versiones no es un array", () => {
    expect(parsearNovedadesJson(JSON.stringify({ versiones: "abc" }))).toBeNull();
  });

  it("devuelve un array vacio cuando versiones es un array vacio", () => {
    expect(parsearNovedadesJson(JSON.stringify({ versiones: [] }))).toEqual([]);
  });

  it("lee una version con su sha, fecha y entrada con referencias", () => {
    expect(parsearNovedadesJson(CONTENIDO_VALIDO)).toEqual([
      {
        sha: "abc1234",
        fecha: "2026-12-01T10:00:00Z",
        secciones: [
          {
            tipo: "Anadido",
            tipoConocido: true,
            entradas: [{ texto: "Algo (#12)", referencias: [12] }],
          },
        ],
      },
    ]);
  });

  it("marca como conocidos los cinco tipos de Keep a Changelog y no el resto", () => {
    const tipos = ["Anadido", "Cambiado", "Corregido", "Eliminado", "Seguridad", "Otro"];
    const contenido = JSON.stringify({
      versiones: [
        {
          sha: "abc1234",
          fecha: null,
          secciones: tipos.map((tipo) => ({ tipo, entradas: [{ texto: "Texto" }] })),
        },
      ],
    });

    const secciones = parsearNovedadesJson(contenido)?.[0]?.secciones ?? [];

    expect(secciones.map((seccion) => seccion.tipoConocido)).toEqual([
      true,
      true,
      true,
      true,
      true,
      false,
    ]);
  });

  it("extrae los numeros #n sin repetir, en orden de aparicion", () => {
    const contenido = JSON.stringify({
      versiones: [
        {
          sha: "abc1234",
          fecha: null,
          secciones: [
            { tipo: "Corregido", entradas: [{ texto: "Filtros (#53, #85 y #93, #53)" }] },
          ],
        },
      ],
    });

    const entrada = parsearNovedadesJson(contenido)?.[0]?.secciones[0]?.entradas[0];

    expect(entrada?.referencias).toEqual([53, 85, 93]);
  });

  it("deja fecha en null cuando la fecha es invalida o ausente", () => {
    const contenido = JSON.stringify({
      versiones: [
        { sha: "aaa1111", fecha: "no es una fecha", secciones: [{ tipo: "Anadido", entradas: [{ texto: "A" }] }] },
        { sha: "bbb2222", secciones: [{ tipo: "Anadido", entradas: [{ texto: "B" }] }] },
      ],
    });

    const versiones = parsearNovedadesJson(contenido);

    expect(versiones?.map((v) => v.fecha)).toEqual([null, null]);
  });

  it("conserva el orden de las versiones del JSON", () => {
    const contenido = JSON.stringify({
      versiones: [
        { sha: "ccc3333", fecha: null, secciones: [{ tipo: "Anadido", entradas: [{ texto: "C" }] }] },
        { sha: "aaa1111", fecha: null, secciones: [{ tipo: "Anadido", entradas: [{ texto: "A" }] }] },
        { sha: "bbb2222", fecha: null, secciones: [{ tipo: "Anadido", entradas: [{ texto: "B" }] }] },
      ],
    });

    expect(parsearNovedadesJson(contenido)?.map((v) => v.sha)).toEqual([
      "ccc3333",
      "aaa1111",
      "bbb2222",
    ]);
  });

  it("descarta versiones con sha ausente, no cadena o vacio sin fallar", () => {
    const contenido = JSON.stringify({
      versiones: [
        { fecha: null, secciones: [{ tipo: "Anadido", entradas: [{ texto: "Sin sha" }] }] },
        { sha: 1234567, fecha: null, secciones: [{ tipo: "Anadido", entradas: [{ texto: "Sha numerico" }] }] },
        { sha: "   ", fecha: null, secciones: [{ tipo: "Anadido", entradas: [{ texto: "Sha vacio" }] }] },
        { sha: "abc1234", fecha: null, secciones: [{ tipo: "Anadido", entradas: [{ texto: "Valida" }] }] },
      ],
    });

    const versiones = parsearNovedadesJson(contenido);

    expect(versiones?.map((v) => v.sha)).toEqual(["abc1234"]);
  });

  it("descarta secciones sin tipo cadena y conserva las demas", () => {
    const contenido = JSON.stringify({
      versiones: [
        {
          sha: "abc1234",
          fecha: null,
          secciones: [
            { entradas: [{ texto: "Sin tipo" }] },
            { tipo: 42, entradas: [{ texto: "Tipo numerico" }] },
            { tipo: "Corregido", entradas: [{ texto: "Valida" }] },
          ],
        },
      ],
    });

    const secciones = parsearNovedadesJson(contenido)?.[0]?.secciones ?? [];

    expect(secciones.map((seccion) => seccion.tipo)).toEqual(["Corregido"]);
  });

  it("descarta entradas sin texto cadena y conserva las demas", () => {
    const contenido = JSON.stringify({
      versiones: [
        {
          sha: "abc1234",
          fecha: null,
          secciones: [
            {
              tipo: "Anadido",
              entradas: [{ referencias: [1] }, { texto: 99 }, { texto: "Valida (#2)" }],
            },
          ],
        },
      ],
    });

    const entradas = parsearNovedadesJson(contenido)?.[0]?.secciones[0]?.entradas ?? [];

    expect(entradas.map((entrada) => entrada.texto)).toEqual(["Valida (#2)"]);
  });

  it("no falla con elementos que no son objetos", () => {
    const contenido = JSON.stringify({
      versiones: [
        null,
        "texto",
        {
          sha: "abc1234",
          fecha: null,
          secciones: [null, { tipo: "Anadido", entradas: [null, { texto: "Valida" }] }],
        },
      ],
    });

    const versiones = parsearNovedadesJson(contenido);

    expect(versiones?.map((v) => v.sha)).toEqual(["abc1234"]);
    expect(versiones?.[0]?.secciones[0]?.entradas.map((e) => e.texto)).toEqual(["Valida"]);
  });

  it("descarta secciones que quedan sin entradas y versiones que quedan sin secciones", () => {
    const contenido = JSON.stringify({
      versiones: [
        {
          sha: "aaa1111",
          fecha: null,
          secciones: [{ tipo: "Anadido", entradas: [] }, { tipo: "Corregido", entradas: [{ sinTexto: true }] }],
        },
        {
          sha: "bbb2222",
          fecha: null,
          secciones: [{ tipo: "Anadido", entradas: [{ texto: "Valida" }] }],
        },
      ],
    });

    const versiones = parsearNovedadesJson(contenido);

    expect(versiones?.map((v) => v.sha)).toEqual(["bbb2222"]);
  });

  it("conserva el texto con HTML como texto literal", () => {
    const contenido = JSON.stringify({
      versiones: [
        {
          sha: "abc1234",
          fecha: null,
          secciones: [
            { tipo: "Seguridad", entradas: [{ texto: "<script>alert(1)</script> (#5)" }] },
          ],
        },
      ],
    });

    const entrada = parsearNovedadesJson(contenido)?.[0]?.secciones[0]?.entradas[0];

    expect(entrada?.texto).toBe("<script>alert(1)</script> (#5)");
    expect(entrada?.referencias).toEqual([5]);
  });
});

describe("esVersionDesplegada", () => {
  it("es cierta cuando el sha de la version coincide por los 7 primeros caracteres", () => {
    expect(esVersionDesplegada(version("abc1234"), "abc1234def5678")).toBe(true);
  });

  it("ignora las mayusculas al comparar", () => {
    expect(esVersionDesplegada(version("ABC1234"), "abc1234def5678")).toBe(true);
    expect(esVersionDesplegada(version("abc1234"), "ABC1234DEF5678")).toBe(true);
  });

  it("es falsa cuando los shas no coinciden", () => {
    expect(esVersionDesplegada(version("abc1234"), "fff9999aaa")).toBe(false);
  });

  it("es falsa cuando el sha desplegado esta vacio", () => {
    expect(esVersionDesplegada(version("abc1234"), "")).toBe(false);
  });

  it("es falsa cuando el sha desplegado es desarrollo", () => {
    expect(esVersionDesplegada(version("abc1234"), "desarrollo")).toBe(false);
  });
});

describe("ordenarVersiones", () => {
  const versiones = [version("aaa1111"), version("bbb2222"), version("ccc3333")];

  it("pone primera la version desplegada y el resto en su orden original", () => {
    const ordenadas = ordenarVersiones(versiones, "ccc3333ffff");

    expect(ordenadas.map((v) => v.sha)).toEqual(["ccc3333", "aaa1111", "bbb2222"]);
  });

  it("mantiene el orden original cuando la version desplegada ya es la primera", () => {
    const ordenadas = ordenarVersiones(versiones, "aaa1111");

    expect(ordenadas.map((v) => v.sha)).toEqual(["aaa1111", "bbb2222", "ccc3333"]);
  });

  it("mantiene el orden original cuando ninguna version coincide", () => {
    const ordenadas = ordenarVersiones(versiones, "fff9999");

    expect(ordenadas.map((v) => v.sha)).toEqual(["aaa1111", "bbb2222", "ccc3333"]);
  });

  it("mantiene el orden original cuando el sha desplegado es desarrollo", () => {
    const ordenadas = ordenarVersiones(versiones, "desarrollo");

    expect(ordenadas.map((v) => v.sha)).toEqual(["aaa1111", "bbb2222", "ccc3333"]);
  });

  it("no muta el array ni las versiones recibidas", () => {
    const copiaOriginal = structuredClone(versiones);
    const original = [...versiones];

    const ordenadas = ordenarVersiones(versiones, "ccc3333");

    expect(versiones).toEqual(copiaOriginal);
    expect(versiones).toEqual(original);
    expect(ordenadas).not.toBe(versiones);
    expect(ordenadas[0]).toBe(versiones[2]);
  });

  it("devuelve un array vacio cuando no hay versiones", () => {
    expect(ordenarVersiones([], "abc1234")).toEqual([]);
  });
});

describe("referenciasDeVersion", () => {
  it("devuelve los numeros #n unicos de todas las entradas en orden de aparicion", () => {
    const entrada = (texto: string, referencias: number[]) => ({ texto, referencias });
    const parametro: VersionNovedades = {
      sha: "abc1234",
      fecha: null,
      secciones: [
        {
          tipo: "Anadido",
          tipoConocido: true,
          entradas: [entrada("A (#5)", [5]), entrada("B (#2 y #5)", [2, 5])],
        },
        {
          tipo: "Corregido",
          tipoConocido: true,
          entradas: [entrada("C (#9, #2)", [9, 2])],
        },
      ],
    };

    expect(referenciasDeVersion(parametro)).toEqual([5, 2, 9]);
  });

  it("devuelve un array vacio cuando ninguna entrada tiene referencias", () => {
    expect(referenciasDeVersion(version("abc1234"))).toEqual([]);
  });
});
