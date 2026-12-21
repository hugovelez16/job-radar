import { randomUUID } from "node:crypto";
import { describe, it, expect } from "vitest";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { describirError } from "../src/incidencias/paquete.js";
import { secretoGenerado } from "./helpers/secretos-generados.js";

// Simula DatabaseError de pg: lleva severity y code, pero no es el original.
class DatabaseError extends Error {
  severity: string;
  code: string;
  constructor(mensaje: string, code: string) {
    super(mensaje);
    this.severity = "ERROR";
    this.code = code;
  }
}

function textoOferta(): string {
  return `Oferta ${randomUUID()} - Ingeniero de datos, 45.000 EUR`;
}

describe("describirError: errores normales", () => {
  it("devuelve clase y mensaje para un Error sin codigo", () => {
    expect(describirError(new Error("boom"), [])).toBe("Error: boom");
  });

  it("anade el code del error al prefijo", () => {
    const error = Object.assign(new Error("conexion rechazada"), { code: "ECONNREFUSED" });

    expect(describirError(error, [])).toBe("Error ECONNREFUSED: conexion rechazada");
  });

  it("usa el code de error.cause cuando existe", () => {
    const causa = Object.assign(new Error("sin ruta"), { code: "ENOTFOUND" });
    const error = new Error("fallo de red", { cause: causa });

    expect(describirError(error, [])).toBe("Error ENOTFOUND: fallo de red");
  });

  it("muestra el status HTTP numerico con el mensaje", () => {
    const error = Object.assign(new Error("getUpdates: HTTP 409"), { status: 409 });
    const salida = describirError(error, []);

    expect(salida).toContain("HTTP 409");
    expect(salida).toBe("Error HTTP 409: getUpdates: HTTP 409");
  });

  it("usa el name de la clase cuando es un tipo propio", () => {
    class ErrorPortal extends Error {}

    expect(describirError(new ErrorPortal("sin respuesta"), [])).toBe("ErrorPortal: sin respuesta");
  });

  it("sustituye los secretos recibidos en el mensaje", () => {
    const secreto = secretoGenerado();
    const salida = describirError(new Error(`clave ${secreto} rechazada`), [secreto]);

    expect(salida).not.toContain(secreto);
    expect(salida).toContain("***");
  });
});

describe("describirError: errores de base de datos", () => {
  it("DrizzleQueryError con texto de oferta devuelve solo clase y codigo", () => {
    const oferta = textoOferta();
    const parametros = [oferta, "https://portal.invalid/oferta/1"];
    const causa = Object.assign(new Error(`duplicate key: ${oferta}`), { code: "23505" });
    const error = new DrizzleQueryError(
      "insert into ofertas (titulo, url) values ($1, $2)",
      parametros,
      causa,
    );

    const salida = describirError(error, []);

    expect(salida).toBe("DrizzleQueryError 23505");
    expect(salida).not.toContain("insert into");
    expect(salida).not.toContain(oferta);
    expect(salida).not.toContain("portal.invalid");
  });

  it("error envuelto con 'Failed query' devuelve solo la clase sin mensaje", () => {
    const oferta = textoOferta();
    const error = new Error(
      `repositorio: Failed query: select * from ofertas where titulo = $1 params: ${oferta}`,
    );

    const salida = describirError(error, []);

    expect(salida).toBe("Error");
    expect(salida).not.toContain(oferta);
  });

  it("DatabaseError de pg con severity devuelve solo clase y codigo", () => {
    const oferta = textoOferta();
    const error = new DatabaseError(`valor duplicado: ${oferta}`, "23505");

    const salida = describirError(error, []);

    expect(salida).toBe("DatabaseError 23505");
    expect(salida).not.toContain(oferta);
  });

  it("error con cause de base de datos aplica la misma regla", () => {
    const oferta = textoOferta();
    const causa = new DatabaseError(`valor duplicado: ${oferta}`, "23505");
    const error = new Error("fallo al guardar la oferta", { cause: causa });

    const salida = describirError(error, []);

    expect(salida).toBe("Error 23505");
    expect(salida).not.toContain(oferta);
  });

  it("error de base de datos sin codigo devuelve solo la clase", () => {
    const error = new DrizzleQueryError("select 1", [], new Error("sin codigo"));

    expect(describirError(error, [])).toBe("DrizzleQueryError");
  });

  it("detecta DatabaseError a dos niveles de cause y no muestra el mensaje", () => {
    const oferta = textoOferta();
    const bd = new DatabaseError(`valor duplicado: ${oferta}`, "23505");
    const intermedio = new Error("capa intermedia", { cause: bd });
    const error = new Error(`fallo al guardar: ${oferta}`, { cause: intermedio });

    const salida = describirError(error, []);

    expect(salida).toBe("Error");
    expect(salida).not.toContain(oferta);
  });

  it("recorre errors de un AggregateError y no muestra su mensaje", () => {
    const oferta = textoOferta();
    const causa = new DrizzleQueryError(
      "insert into ofertas (titulo) values ($1)",
      [oferta],
      new Error("duplicado"),
    );
    const error = new AggregateError([causa], `fallo en lote: ${oferta}`);

    const salida = describirError(error, []);

    expect(salida).toBe("AggregateError");
    expect(salida).not.toContain(oferta);
    expect(salida).not.toContain("insert into");
  });

  it("una cause cíclica termina sin colgarse", () => {
    const a: Error = new Error("primero");
    const b = new Error("segundo", { cause: a });
    Object.assign(a, { cause: b });

    expect(describirError(a, [])).toBe("Error: primero");
  });

  it("una cause cíclica con marca de base de datos termina sin colgarse", () => {
    const a: Error = new Error("primero");
    const b = new DatabaseError("segundo", "23505");
    Object.assign(b, { cause: a });
    Object.assign(a, { cause: b });

    expect(describirError(a, [])).toBe("Error 23505");
  });
});

describe("describirError: SyntaxError", () => {
  it("devuelve solo la clase aunque el mensaje copie fragmentos del cuerpo", () => {
    const cuerpo = `<html>${randomUUID()} 500</html>`;
    const error = new SyntaxError(`Unexpected token '<', "${cuerpo}" is not valid JSON`);

    const salida = describirError(error, []);

    expect(salida).toBe("SyntaxError");
    expect(salida).not.toContain(cuerpo);
  });

  it("anade el code del SyntaxError si lo tiene", () => {
    const error = Object.assign(new SyntaxError("Unexpected end of JSON input"), {
      code: "ERR_JSON",
    });

    expect(describirError(error, [])).toBe("SyntaxError ERR_JSON");
  });
});

describe("describirError: valores que no son Error", () => {
  it("un string devuelve 'Error: ' seguido del texto saneado", () => {
    const secreto = secretoGenerado();

    expect(describirError(`token ${secreto} invalido`, [secreto])).toBe(
      "Error: token *** invalido",
    );
  });

  it("un string con 'Failed query' devuelve solo 'Error'", () => {
    const oferta = textoOferta();

    expect(describirError(`Failed query: insert ... params: ${oferta}`, [])).toBe("Error");
  });
});
