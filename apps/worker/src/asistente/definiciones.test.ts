import { describe, expect, it } from "vitest";
import { DEFINICIONES_HERRAMIENTAS, ESTADOS_OFERTA } from "./definiciones.js";
import { HERRAMIENTAS_LECTURA } from "./tipos.js";

function esquemaDe(nombre: string) {
  const def = DEFINICIONES_HERRAMIENTAS.find((d) => d.nombre === nombre);
  if (!def) {
    throw new Error(`falta ${nombre}`);
  }
  return def.esquema;
}

describe("DEFINICIONES_HERRAMIENTAS", () => {
  it("coincide con la lista cerrada y en el mismo orden", () => {
    expect(DEFINICIONES_HERRAMIENTAS.map((d) => d.nombre)).toEqual([...HERRAMIENTAS_LECTURA]);
  });

  it("cada definicion trae descripcion e inputSchema de tipo objeto", () => {
    for (const def of DEFINICIONES_HERRAMIENTAS) {
      expect(def.descripcion.length).toBeGreaterThan(0);
      expect((def.inputSchema as { type?: string }).type).toBe("object");
    }
  });

  it("buscar_ofertas aplica valores por defecto", () => {
    const r = esquemaDe("buscar_ofertas").parse({});
    expect(r).toMatchObject({ orden: "puntuacion", limite: 10 });
  });

  it("buscar_ofertas acepta argumentos validos", () => {
    const r = esquemaDe("buscar_ofertas").safeParse({
      texto: "node",
      estado: "interesa",
      puntuacion_min: 50,
      puntuacion_max: 100,
      modalidad: "remoto",
      desde: "2026-01-31",
      orden: "fecha",
      limite: 20,
    });
    expect(r.success).toBe(true);
    expect(esquemaDe("buscar_ofertas").safeParse({ desde: "2026-01-31T10:00:00Z" }).success).toBe(
      true,
    );
  });

  it.each([
    ["argumento desconocido", { extra: 1 }],
    ["tipo equivocado", { texto: 5 }],
    ["texto de 101 caracteres", { texto: "a".repeat(101) }],
    ["limite 21", { limite: 21 }],
    ["limite 0", { limite: 0 }],
    ["estado fuera del enum", { estado: "otro" }],
    ["modalidad fuera del enum", { modalidad: "mixta" }],
    ["puntuacion fuera de rango", { puntuacion_min: 101 }],
    ["puntuacion decimal", { puntuacion_max: 50.5 }],
    ["fecha invalida", { desde: "ayer" }],
    ["fecha imposible", { desde: "2026-02-31" }],
    ["orden desconocido", { orden: "azar" }],
  ])("buscar_ofertas rechaza %s", (_nombre, args) => {
    expect(esquemaDe("buscar_ofertas").safeParse(args).success).toBe(false);
  });

  it.each(["ver_oferta", "ver_puntuacion"])("%s exige un id entero positivo", (nombre) => {
    const esquema = esquemaDe(nombre);
    expect(esquema.safeParse({ id: 3 }).success).toBe(true);
    for (const id of [0, -1, 1.5, "3", undefined]) {
      expect(esquema.safeParse({ id }).success).toBe(false);
    }
    expect(esquema.safeParse({ id: 3, extra: true }).success).toBe(false);
  });

  it("contar_ofertas exige agrupar_por valido", () => {
    const esquema = esquemaDe("contar_ofertas");
    expect(esquema.safeParse({ agrupar_por: "estado" }).success).toBe(true);
    expect(esquema.safeParse({ agrupar_por: "rango_puntuacion", desde: "2026-01-01" }).success).toBe(
      true,
    );
    expect(esquema.safeParse({}).success).toBe(false);
    expect(esquema.safeParse({ agrupar_por: "empresa" }).success).toBe(false);
  });

  it("ver_perfil no admite argumentos", () => {
    const esquema = esquemaDe("ver_perfil");
    expect(esquema.safeParse({}).success).toBe(true);
    expect(esquema.safeParse({ x: 1 }).success).toBe(false);
  });

  it("exporta los estados literales", () => {
    expect(ESTADOS_OFERTA).toHaveLength(6);
  });
});
