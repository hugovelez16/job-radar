import { describe, it, expect } from "vitest";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { construirPaquete } from "../src/incidencias/paquete.js";
import { secretosDeEntorno } from "../src/incidencias/sanear.js";
import { entornoConSecretos, secretoGenerado } from "./helpers/secretos-generados.js";

const AHORA = new Date("2026-12-21T10:00:00.000Z");
const ISO_AHORA = AHORA.toISOString();

// Variantes en que un secreto puede aparecer en un texto.
function variantesDe(secreto: string): string[] {
  return [secreto, Buffer.from(secreto).toString("base64"), encodeURIComponent(secreto)];
}

function entradaBase(extra: Partial<Parameters<typeof construirPaquete>[0]> = {}) {
  return {
    tipo: "pasada_error",
    componente: "worker.pasada",
    detalle: "Fallo al procesar la pasada de ofertas",
    ahora: AHORA,
    ...extra,
  };
}

describe("construirPaquete: campos basicos", () => {
  it("fija tipo, componente, primeraVez, ultimaVez y apariciones", () => {
    const paquete = construirPaquete(entradaBase(), []);

    expect(paquete).toMatchObject({
      tipo: "pasada_error",
      componente: "worker.pasada",
      mensaje: "Fallo al procesar la pasada de ofertas",
      primeraVez: ISO_AHORA,
      ultimaVez: ISO_AHORA,
      apariciones: 1,
    });
  });

  it("deja ejecucionId, shaImagen y contadores en null si no se pasan", () => {
    const paquete = construirPaquete(entradaBase(), []);

    expect(paquete.ejecucionId).toBeNull();
    expect(paquete.shaImagen).toBeNull();
    expect(paquete.contadores).toEqual({ empresasConError: null, ofertasProcesadas: null });
    expect(paquete.codigo).toBeNull();
  });

  it("copia ejecucionId y contadores cuando se pasan", () => {
    const paquete = construirPaquete(
      entradaBase({
        ejecucionId: 42,
        contadores: { empresasConError: 3, ofertasProcesadas: 120 },
      }),
      [],
    );

    expect(paquete.ejecucionId).toBe(42);
    expect(paquete.contadores).toEqual({ empresasConError: 3, ofertasProcesadas: 120 });
  });

  it("sanea el detalle con los secretos recibidos", () => {
    const secreto = secretoGenerado();
    const paquete = construirPaquete(entradaBase({ detalle: `clave ${secreto} rechazada` }), [
      secreto,
    ]);

    expect(paquete.mensaje).not.toContain(secreto);
    expect(paquete.mensaje).toContain("***");
  });
});

describe("construirPaquete: codigo y mensaje a partir del error", () => {
  it("usa el code de error.cause como codigo y lo anade al mensaje", () => {
    const causa = Object.assign(new Error("duplicado"), { code: "23505" });
    const error = new Error("fallo al insertar", { cause: causa });
    const paquete = construirPaquete(entradaBase({ error }), []);

    expect(paquete.codigo).toBe("23505");
    expect(paquete.mensaje).toBe("Fallo al procesar la pasada de ofertas (Error 23505)");
  });

  it("usa el code del propio error si no hay cause", () => {
    const error = Object.assign(new Error("sin conexion"), { code: "ECONNRESET" });
    const paquete = construirPaquete(entradaBase({ error }), []);

    expect(paquete.codigo).toBe("ECONNRESET");
  });

  it("usa HTTP_<status> como codigo y HTTP <status> en el mensaje", () => {
    const error = Object.assign(new Error("respuesta no valida"), { status: 503 });
    const paquete = construirPaquete(entradaBase({ error }), []);

    expect(paquete.codigo).toBe("HTTP_503");
    expect(paquete.mensaje).toBe("Fallo al procesar la pasada de ofertas (HTTP 503)");
  });

  it("usa el name del error como codigo si es un identificador simple", () => {
    const error = new TypeError("valor invalido");
    const paquete = construirPaquete(entradaBase({ error }), []);

    expect(paquete.codigo).toBe("TypeError");
  });

  it("no usa como codigo un name que no es identificador simple", () => {
    const error = new Error("fallo");
    error.name = "Error de red con espacios";
    const paquete = construirPaquete(entradaBase({ error }), []);

    expect(paquete.codigo).toBeNull();
  });

  it("no usa como codigo un name de mas de 40 letras", () => {
    const error = new Error("fallo");
    error.name = "ErrorConNombreDemasiadoLargoParaSerUnCodigoSimple";
    const paquete = construirPaquete(entradaBase({ error }), []);

    expect(paquete.codigo).toBeNull();
  });

  it("un valor no-Error produce codigo null", () => {
    const paquete = construirPaquete(entradaBase({ error: "texto lanzado como cadena" }), []);

    expect(paquete.codigo).toBeNull();
    expect(paquete.mensaje).not.toContain("texto lanzado como cadena");
  });
});

describe("construirPaquete: shaImagen", () => {
  it("acepta un SHA hexadecimal de 7 a 40 caracteres", () => {
    const paquete = construirPaquete(entradaBase({ shaImagen: "a1b2c3d" }), []);

    expect(paquete.shaImagen).toBe("a1b2c3d");
  });

  it("descarta un valor que no es SHA", () => {
    const paquete = construirPaquete(entradaBase({ shaImagen: "latest; rm -rf /" }), []);

    expect(paquete.shaImagen).toBeNull();
  });

  it("descarta un SHA en mayusculas o demasiado largo", () => {
    expect(construirPaquete(entradaBase({ shaImagen: "A1B2C3D" }), []).shaImagen).toBeNull();
    expect(
      construirPaquete(entradaBase({ shaImagen: "a".repeat(41) }), []).shaImagen,
    ).toBeNull();
  });
});

describe("construirPaquete: secretos ocultos (criterio 1)", () => {
  it("ningun secreto aparece en el paquete, ni en detalle ni en el error", () => {
    const env = entornoConSecretos();
    const secretos = secretosDeEntorno(env);

    const error = new Error(`autenticacion con ${env.TELEGRAM_BOT_TOKEN} rechazada`);
    error.name = `Err ${env.CLAUDE_CODE_OAUTH_TOKEN}`;
    const causa = new Error(`cause ${env.DATABASE_URL} y ${env.TOTP_SECRET}`);
    error.cause = causa;

    const detalle = `detalle con ${env.COOKIE_SECRET} y ${env.ASISTENTE_SECRETO_INTERNO}`;

    const paquete = construirPaquete(entradaBase({ detalle, error }), secretos);
    const serializado = JSON.stringify(paquete);

    for (const secreto of secretos) {
      for (const variante of variantesDe(secreto)) {
        expect(serializado).not.toContain(variante);
      }
    }
  });

  it("ningun secreto aparece aunque solo llegue en mensajes de error o propiedades", () => {
    const env = entornoConSecretos();
    const secretos = secretosDeEntorno(env);

    const error = new Error(`fallo con ${env.INCIDENCIAS_API_TOKEN}`);
    error.cause = new Error(`causa con ${env.JOB_RADAR_CORREO_CONTRASENA}`);
    error.name = `Nombre ${env.TOTP_SECRET}`;

    const paquete = construirPaquete(entradaBase({ error }), secretos);
    const serializado = JSON.stringify(paquete);

    for (const secreto of secretos) {
      for (const variante of variantesDe(secreto)) {
        expect(serializado).not.toContain(variante);
      }
    }
  });

  it("un secreto usado como code de error no aparece en el paquete", () => {
    const secreto = `${secretoGenerado(16)}abc`;
    const error = Object.assign(new Error("fallo"), { code: secreto });
    const paquete = construirPaquete(entradaBase({ error }), [secreto]);

    expect(JSON.stringify(paquete)).not.toContain(secreto);
  });

  it("el stack del error no entra en el paquete", () => {
    const marca = `marca-${secretoGenerado(8)}`;
    const error = new Error("fallo");
    error.stack = `Error: fallo\n    at ${marca} (/home/ejemplo/proyecto/src/x.ts:1:1)`;
    const paquete = construirPaquete(entradaBase({ error }), []);

    expect(JSON.stringify(paquete)).not.toContain(marca);
    expect(JSON.stringify(paquete)).not.toContain("/home/ejemplo");
  });
});

describe("construirPaquete: error de biblioteca con texto de oferta (criterio 2)", () => {
  it("el texto de la oferta citado en el mensaje del error no aparece", () => {
    const textoOferta = "Buscamos ingeniero backend con experiencia en Kubernetes y pagos";
    const error = new Error(
      `Failed query: insert into ofertas (titulo, descripcion) values ($1, $2) params: Backend Engineer, ${textoOferta}`,
    );
    error.name = "DrizzleQueryError";

    const paquete = construirPaquete(
      entradaBase({ tipo: "pasada_error", detalle: "Fallo al guardar ofertas", error }),
      [],
    );
    const serializado = JSON.stringify(paquete);

    expect(serializado).not.toContain(textoOferta);
    expect(serializado).not.toContain("Failed query");
    expect(paquete.mensaje).toContain("Fallo al guardar ofertas");
    expect(paquete.mensaje).toContain("DrizzleQueryError");
  });

  it("las propiedades params y query del error no entran en el paquete", () => {
    const textoOferta = "Descripcion extensa de la oferta que no debe salir";
    const error = Object.assign(new Error("Failed query"), {
      params: [textoOferta],
      query: `select * from ofertas where descripcion = '${textoOferta}'`,
    });

    const paquete = construirPaquete(entradaBase({ error }), []);

    expect(JSON.stringify(paquete)).not.toContain(textoOferta);
  });
});

describe("construirPaquete: cuerpo de respuesta HTTP (criterio 3)", () => {
  it("el cuerpo de la respuesta citado en el mensaje no aparece", () => {
    const cuerpo = `{"error":"interno","oferta":"Puesto secreto de prueba ${secretoGenerado(8)}"}`;
    const error = new Error(`HTTP 500 respuesta: ${cuerpo}`);
    Object.assign(error, { status: 500 });

    const paquete = construirPaquete(entradaBase({ error }), []);

    expect(JSON.stringify(paquete)).not.toContain(cuerpo);
    expect(JSON.stringify(paquete)).not.toContain("Puesto secreto de prueba");
    expect(paquete.mensaje).toContain("(HTTP 500)");
  });

  it("la propiedad body del error no entra en el paquete", () => {
    const cuerpo = `<html>oferta ${secretoGenerado(8)} en el portal</html>`;
    const error = Object.assign(new Error("respuesta de error"), {
      status: 404,
      body: cuerpo,
    });

    const paquete = construirPaquete(entradaBase({ error }), []);

    expect(JSON.stringify(paquete)).not.toContain(cuerpo);
    expect(paquete.codigo).toBe("HTTP_404");
  });
});

describe("construirPaquete: clase del error de terceros", () => {
  const textoOferta = "Buscamos ingeniero de plataforma con experiencia en Terraform";

  function errorDrizzle(causa?: Error): DrizzleQueryError {
    return new DrizzleQueryError(
      `insert into ofertas (descripcion) values ('${textoOferta}')`,
      [textoOferta],
      causa,
    );
  }

  it("conserva la clase junto al codigo sin el texto de la oferta", () => {
    const causa = Object.assign(new Error(`duplicado ${textoOferta}`), { code: "23505" });
    const paquete = construirPaquete(entradaBase({ error: errorDrizzle(causa) }), []);

    expect(paquete.codigo).toBe("23505");
    expect(paquete.mensaje).toBe(
      "Fallo al procesar la pasada de ofertas (DrizzleQueryError 23505)",
    );
    expect(JSON.stringify(paquete)).not.toContain(textoOferta);
  });

  it("sin code ni status usa la clase como codigo", () => {
    const paquete = construirPaquete(entradaBase({ error: errorDrizzle() }), []);

    expect(paquete.codigo).toBe("DrizzleQueryError");
    expect(paquete.mensaje).toBe("Fallo al procesar la pasada de ofertas (DrizzleQueryError)");
    expect(JSON.stringify(paquete)).not.toContain(textoOferta);
  });

  it("conserva la clase junto al status HTTP", () => {
    class ErrorPortal extends Error {
      status = 500;
    }
    const paquete = construirPaquete(entradaBase({ error: new ErrorPortal("x") }), []);

    expect(paquete.codigo).toBe("HTTP_500");
    expect(paquete.mensaje).toBe("Fallo al procesar la pasada de ofertas (ErrorPortal HTTP 500)");
  });

  it("descarta una clase que contiene un secreto", () => {
    const secreto = `S${secretoGenerado(12).replace(/[^A-Za-z0-9]/g, "a")}`;
    const error = new Error("x");
    error.name = secreto;
    const paquete = construirPaquete(entradaBase({ error }), [secreto]);

    expect(JSON.stringify(paquete)).not.toContain(secreto);
  });
});
