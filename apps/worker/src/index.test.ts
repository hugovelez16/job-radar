import { describe, it, expect } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { mensajeDeArranque, nombre } from "./index";

describe("worker", () => {
  it("exporta el nombre del workspace", () => {
    expect(nombre).toBe("worker");
  });
});

describe("mensajeDeArranque", () => {
  it("un error con prefijo [ERROR] conserva el mensaje", () => {
    expect(mensajeDeArranque(new Error("[ERROR] Configuracion invalida"), [])).toBe(
      "[ERROR] Configuracion invalida",
    );
  });

  it("un error sin prefijo se devuelve con [ERROR] y su clase", () => {
    expect(mensajeDeArranque(new Error("boom"), [])).toBe("[ERROR] Error: boom");
  });

  it("un valor que no es Error se devuelve con [ERROR]", () => {
    expect(mensajeDeArranque("boom", [])).toBe("[ERROR] Error: boom");
  });

  it("sustituye los secretos recibidos, tambien en un mensaje con prefijo", () => {
    const secreto = randomBytes(24).toString("base64url");

    const sinPrefijo = mensajeDeArranque(new Error(`token ${secreto} rechazado`), [secreto]);
    const conPrefijo = mensajeDeArranque(new Error(`[ERROR] clave ${secreto}`), [secreto]);

    expect(sinPrefijo).not.toContain(secreto);
    expect(conPrefijo).not.toContain(secreto);
  });

  it("un error de base de datos no muestra la consulta ni los parametros", () => {
    const texto = `Oferta ${randomUUID()} - Ingeniero de datos`;
    const error = new DrizzleQueryError(
      "insert into ofertas (titulo) values ($1)",
      [texto],
      Object.assign(new Error("duplicate key"), { code: "23505" }),
    );

    const mensaje = mensajeDeArranque(error, []);

    expect(mensaje).toMatch(/^\[ERROR\] /);
    expect(mensaje).toContain("DrizzleQueryError");
    expect(mensaje).not.toContain("insert into");
    expect(mensaje).not.toContain(texto);
  });

  it("un mensaje con prefijo [ERROR] que cita una consulta fallida no la muestra", () => {
    const texto = `Oferta ${randomUUID()} - Ingeniero de datos`;
    const error = new Error(
      `[ERROR] Failed query: insert into ofertas (titulo) values ($1)\nparams: ${texto}`,
    );

    const mensaje = mensajeDeArranque(error, []);

    expect(mensaje).not.toContain("Failed query");
    expect(mensaje).not.toContain(texto);
  });
});
