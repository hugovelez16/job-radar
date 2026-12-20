import { describe, expect, it } from "vitest";
import {
  componerNotas,
  mensajeErrorFormulario,
  parsearFormulario,
  separarNotas,
} from "./formulario";

// Simula el objeto que devuelve request.formData(): get() devuelve undefined si falta el campo.
function datos(valores: Record<string, unknown>): { get(nombre: string): unknown } {
  return { get: (nombre: string) => valores[nombre] };
}

describe("parsearFormulario", () => {
  it("acepta un estado valido sin nota ni fecha y deja las notas nulas", () => {
    expect(parsearFormulario(datos({ estado: "descartada" }))).toEqual({
      ok: true,
      estado: "descartada",
      notas: null,
    });
  });

  it.each(["nueva", "interesa", "aplicada", "entrevista", "descartada"])(
    "acepta el estado manual '%s'",
    (estado) => {
      expect(parsearFormulario(datos({ estado }))).toMatchObject({ ok: true, estado });
    },
  );

  it("rechaza 'rechazada_por_agente' como estado manual con codigo 'estado_invalido'", () => {
    expect(parsearFormulario(datos({ estado: "rechazada_por_agente" }))).toEqual({
      ok: false,
      codigo: "estado_invalido",
      error: "El estado no es valido",
    });
  });

  it("acepta pasar una oferta rechazada por el agente a nueva, con nota", () => {
    expect(
      parsearFormulario(datos({ estado: "nueva", nota: "Lo reviso a mano" })),
    ).toEqual({ ok: true, estado: "nueva", notas: "Lo reviso a mano" });
  });

  it("rechaza el formulario sin estado", () => {
    const resultado = parsearFormulario(datos({ nota: "Sin estado" }));

    expect(resultado).toMatchObject({ ok: false, codigo: "estado_invalido" });
  });

  it("rechaza un estado que no esta en el enum", () => {
    const resultado = parsearFormulario(datos({ estado: "rechazada" }));

    expect(resultado).toMatchObject({ ok: false, codigo: "estado_invalido" });
    expect(typeof (resultado as { error?: unknown }).error).toBe("string");
  });

  it("compone las notas a partir de la nota y de la fecha de CV", () => {
    expect(
      parsearFormulario(
        datos({ estado: "aplicada", nota: "Hablado con RRHH", cvEnviado: "2026-03-05" }),
      ),
    ).toEqual({
      ok: true,
      estado: "aplicada",
      notas: componerNotas("Hablado con RRHH", "2026-03-05"),
    });
  });

  it("trata los campos vacios como ausentes", () => {
    expect(parsearFormulario(datos({ estado: "interesa", nota: "   ", cvEnviado: "" }))).toEqual({
      ok: true,
      estado: "interesa",
      notas: null,
    });
  });

  it("acepta una nota de exactamente 2000 caracteres tras quitar los espacios", () => {
    const nota = "a".repeat(2000);

    const resultado = parsearFormulario(datos({ estado: "interesa", nota: `  ${nota}  ` }));

    expect(resultado).toMatchObject({ ok: true });
    expect(resultado.ok && resultado.notas).toBe(nota);
  });

  it("rechaza una nota de mas de 2000 caracteres con codigo 'nota_demasiado_larga'", () => {
    const resultado = parsearFormulario(datos({ estado: "interesa", nota: "a".repeat(2001) }));

    expect(resultado).toMatchObject({ ok: false, codigo: "nota_demasiado_larga" });
  });

  it("rechaza una fecha de CV que no existe en el calendario con codigo 'fecha_cv_invalida'", () => {
    const resultado = parsearFormulario(datos({ estado: "aplicada", cvEnviado: "2026-02-30" }));

    expect(resultado).toMatchObject({ ok: false, codigo: "fecha_cv_invalida" });
  });

  it("rechaza una fecha de CV con formato distinto de AAAA-MM-DD", () => {
    const resultado = parsearFormulario(datos({ estado: "aplicada", cvEnviado: "05/03/2026" }));

    expect(resultado).toMatchObject({ ok: false, codigo: "fecha_cv_invalida" });
  });
});

describe("mensajeErrorFormulario", () => {
  it("traduce codigos conocidos y descarta codigos desconocidos, arrays y propiedades del prototipo", () => {
    expect(mensajeErrorFormulario("formulario_invalido")).toBe("El formulario no es valido");
    expect(mensajeErrorFormulario("estado_invalido")).toBe("El estado no es valido");
    expect(mensajeErrorFormulario("fecha_cv_invalida")).toBe("La fecha de envio del CV no es valida");
    expect(mensajeErrorFormulario("nota_demasiado_larga")).toBe(
      "La nota no puede superar 2000 caracteres",
    );
    expect(mensajeErrorFormulario("<script>alert(1)</script>")).toBeUndefined();
    expect(mensajeErrorFormulario("__proto__")).toBeUndefined();
    expect(mensajeErrorFormulario("constructor")).toBeUndefined();
    expect(mensajeErrorFormulario(["estado_invalido"])).toBeUndefined();
    expect(mensajeErrorFormulario(undefined)).toBeUndefined();
  });
});

describe("componerNotas", () => {
  it("devuelve null si la nota y la fecha estan vacias tras quitar los espacios", () => {
    expect(componerNotas("", "")).toBeNull();
    expect(componerNotas("   ", "  ")).toBeNull();
  });

  it("con solo fecha devuelve la linea 'CV enviado: AAAA-MM-DD'", () => {
    expect(componerNotas("", "2026-03-05")).toBe("CV enviado: 2026-03-05");
  });

  it("con solo nota devuelve la nota", () => {
    expect(componerNotas("Hablado con RRHH", "")).toBe("Hablado con RRHH");
  });

  it("con fecha y nota pone la fecha en la primera linea y la nota tras un salto de linea", () => {
    const notas = componerNotas("Hablado con RRHH", "2026-03-05");

    const [primera, ...resto] = (notas ?? "").split("\n");
    expect(primera).toBe("CV enviado: 2026-03-05");
    expect(resto.join("\n")).toBe("Hablado con RRHH");
  });
});

describe("separarNotas", () => {
  it("con notas nulas devuelve ambos campos vacios", () => {
    expect(separarNotas(null)).toEqual({ nota: "", cvEnviado: "" });
  });

  it("sin linea de CV devuelve la nota completa y la fecha vacia", () => {
    expect(separarNotas("Hablado con RRHH")).toEqual({ nota: "Hablado con RRHH", cvEnviado: "" });
  });

  it.each([
    { nota: "", cvEnviado: "2026-03-05" },
    { nota: "Hablado con RRHH", cvEnviado: "" },
    { nota: "Hablado con RRHH", cvEnviado: "2026-03-05" },
    { nota: "Linea 1\nLinea 2", cvEnviado: "2026-12-31" },
  ])("es la inversa de componerNotas para %o", (campos) => {
    const notas = componerNotas(campos.nota, campos.cvEnviado);

    expect(separarNotas(notas)).toEqual(campos);
  });
});
