import { describe, it, expect } from "vitest";
import { randomInt } from "node:crypto";
import { secretosDeEntorno, sanearTexto } from "../src/incidencias/sanear.js";
import { entornoConSecretos, secretoGenerado } from "./helpers/secretos-generados.js";

const LONGITUD_MAXIMA = 500;

// Caracteres de control (salvo tabulador y salto de linea), bidi y ancho cero.
const CONTROL_BIDI_ANCHO_CERO =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/;

describe("secretosDeEntorno", () => {
  it("devuelve los valores de las variables sensibles conocidas", () => {
    const env = entornoConSecretos();
    const secretos = secretosDeEntorno(env);

    expect(secretos).toEqual(
      expect.arrayContaining([
        env.TELEGRAM_BOT_TOKEN,
        env.CLAUDE_CODE_OAUTH_TOKEN,
        env.DATABASE_URL,
        env.TOTP_SECRET,
        env.COOKIE_SECRET,
        env.ASISTENTE_SECRETO_INTERNO,
        env.INCIDENCIAS_API_TOKEN,
        env.JOB_RADAR_CORREO_CONTRASENA,
      ]),
    );
  });

  it("incluye la contrasena suelta de DATABASE_URL", () => {
    const contrasena = secretoGenerado();
    const secretos = secretosDeEntorno({
      DATABASE_URL: `postgres://job_radar:${contrasena}@db.invalid:5432/job_radar_prueba`,
    });

    expect(secretos).toContain(contrasena);
  });

  it("incluye las variables JOB_RADAR_* de 4 o mas caracteres y omite las mas cortas", () => {
    const largo = secretoGenerado();
    const secretos = secretosDeEntorno({
      JOB_RADAR_LARGO: largo,
      JOB_RADAR_CORTO: "abc",
    });

    expect(secretos).toContain(largo);
    expect(secretos).not.toContain("abc");
  });

  it("no devuelve valores vacios", () => {
    const secretos = secretosDeEntorno({
      TOTP_SECRET: "",
      COOKIE_SECRET: "",
      JOB_RADAR_VACIO: "",
    });

    expect(secretos).not.toContain("");
  });

  it("devuelve lista vacia si el entorno no tiene secretos", () => {
    expect(secretosDeEntorno({})).toEqual([]);
  });
});

describe("sanearTexto: secretos", () => {
  it("sustituye el valor exacto de cada secreto por ***", () => {
    const secreto = secretoGenerado();
    const salida = sanearTexto(`fallo con ${secreto} en la pasada`, [secreto]);

    expect(salida).not.toContain(secreto);
    expect(salida).toContain("***");
  });

  it("sustituye la forma en base64 del secreto", () => {
    const secreto = secretoGenerado();
    const enBase64 = Buffer.from(secreto).toString("base64");
    const salida = sanearTexto(`cabecera ${enBase64} recibida`, [secreto]);

    expect(salida).not.toContain(enBase64);
  });

  it("sustituye la forma codificada en URL del secreto", () => {
    const secreto = `${secretoGenerado(12)}/+=&%`;
    const codificado = encodeURIComponent(secreto);
    const salida = sanearTexto(`query ?k=${codificado} fallida`, [secreto]);

    expect(salida).not.toContain(codificado);
    expect(salida).not.toContain(secreto);
  });

  it("ignora secretos vacios sin alterar el texto", () => {
    expect(sanearTexto("texto sin cambios", [""])).toBe("texto sin cambios");
  });
});

describe("sanearTexto: patrones de token", () => {
  it("sustituye tokens de bot de Telegram por patron", () => {
    const token = `${randomInt(100_000_000, 999_999_999)}:${secretoGenerado(27).slice(0, 35)}`;
    const salida = sanearTexto(`getUpdates ${token} error`, []);

    expect(salida).not.toContain(token);
  });

  it("sustituye tokens sk-ant-, ghp_, github_pat_ y Bearer por patron", () => {
    const anthropic = `sk-ant-oat01-${secretoGenerado(40)}`;
    const github = `ghp_${secretoGenerado(30)}`;
    const fineGrained = `github_pat_${secretoGenerado(30)}`;
    const bearer = secretoGenerado(30);

    const salida = sanearTexto(
      `a ${anthropic} b ${github} c ${fineGrained} d Authorization: Bearer ${bearer}`,
      [],
    );

    expect(salida).not.toContain(anthropic);
    expect(salida).not.toContain(github);
    expect(salida).not.toContain(fineGrained);
    expect(salida).not.toContain(bearer);
  });
});

describe("sanearTexto: URL y rutas", () => {
  it("sustituye URL por <url>", () => {
    const salida = sanearTexto("llamada a https://portal.invalid/empleo?id=7 fallida", []);

    expect(salida).toContain("<url>");
    expect(salida).not.toContain("portal.invalid");
  });

  it("elimina URL con credenciales embebidas", () => {
    const usuario = secretoGenerado(8);
    const contrasena = secretoGenerado(12);
    const salida = sanearTexto(
      `conexion https://${usuario}:${contrasena}@host.invalid/ruta fallida`,
      [],
    );

    expect(salida).toContain("<url>");
    expect(salida).not.toContain(contrasena);
    expect(salida).not.toContain(usuario);
  });

  it("sustituye rutas absolutas por <ruta>", () => {
    const salida = sanearTexto(
      "error en /home/ejemplo/proyecto/src/x.ts y en /app/apps/worker/dist/index.js",
      [],
    );

    expect(salida).toContain("<ruta>");
    expect(salida).not.toContain("/home/ejemplo");
    expect(salida).not.toContain("/app/apps");
  });
});

describe("sanearTexto: caracteres, espacios y longitud", () => {
  it("elimina caracteres de control, bidi y ancho cero", () => {
    const salida = sanearTexto("uno\u0007dos\u001btres\u202eCUATRO\u200bcinco\ufeff", []);

    expect(salida).not.toMatch(CONTROL_BIDI_ANCHO_CERO);
    expect(salida).toContain("uno");
    expect(salida).toContain("cinco");
  });

  it("colapsa espacios y saltos de linea", () => {
    expect(sanearTexto("a   b\n\nc\t d", [])).toBe("a b c d");
  });

  it("trunca a 500 caracteres como maximo", () => {
    const salida = sanearTexto("x".repeat(LONGITUD_MAXIMA * 2), []);

    expect(salida.length).toBeLessThanOrEqual(LONGITUD_MAXIMA);
  });
});

// Parte un valor por la mitad con el separador indicado.
function partir(valor: string, separador: string): string {
  const mitad = Math.floor(valor.length / 2);
  return `${valor.slice(0, mitad)}${separador}${valor.slice(mitad)}`;
}

describe("sanearTexto: invisibles antes de ocultar", () => {
  it.each(["\u200b", "\u00ad", "\u061c", "\u2060", "\u2064", "\u{e0041}", "\u{e0000}", "\u0007"])(
    "no deja salir un secreto ni un token sk-ant- partidos por %j",
    (separador) => {
      const secreto = secretoGenerado();
      const token = `sk-ant-oat01-${secretoGenerado(40)}`;
      const salida = sanearTexto(
        `a ${partir(secreto, separador)} b ${partir(token, separador)} c`,
        [secreto],
      );

      expect(salida).toBe("a *** b <token> c");
    },
  );

  it.each(["\ufe0f", "\u3164"])(
    "no deja salir un secreto ni un token partidos por el ignorable %j",
    (separador) => {
      const secreto = secretoGenerado();
      const token = `sk-ant-oat01-${secretoGenerado(40)}`;
      const salida = sanearTexto(
        `a ${partir(secreto, separador)} b ${partir(token, separador)} c`,
        [secreto],
      );

      expect(salida).toBe("a *** b <token> c");
    },
  );
});

describe("sanearTexto: pares sustitutos", () => {
  it("no parte un par sustituto al truncar", () => {
    const salida = sanearTexto(`${"x".repeat(LONGITUD_MAXIMA - 1)}\u{1f600}fin`, []);

    expect(salida).toBe("x".repeat(LONGITUD_MAXIMA - 1));
  });

  it("no deja sustitutos sueltos", () => {
    expect(sanearTexto("a\ud800b\udc00c", [])).not.toMatch(/\p{Cs}/u);
  });
});

describe("sanearTexto: rutas, URL y tokens pegados", () => {
  it.each(["ENOENT:/home/ejemplo/f", "C:/Users/ejemplo/f"])("sanea la ruta de %s", (texto) => {
    const salida = sanearTexto(`fallo ${texto}`, []);

    expect(salida).toContain("<ruta>");
    expect(salida).not.toContain("ejemplo");
  });

  it.each(["x_", "abc", "1"])("no conserva la query de una URL precedida de %s", (prefijo) => {
    const marca = secretoGenerado(8);
    const salida = sanearTexto(`${prefijo}http://portal.invalid/r?k=${marca}`, []);

    expect(salida).toContain("<url>");
    expect(salida).not.toContain(marca);
  });

  it("no conserva un token de bot precedido de bot en una URL sin esquema", () => {
    const token = `${randomInt(100_000_000, 999_999_999)}:${secretoGenerado(27).slice(0, 35)}`;
    const salida = sanearTexto(`api.telegram.org/bot${token}/send`, []);

    expect(salida).not.toContain(token);
    expect(salida).not.toContain(token.split(":")[1]);
  });

  it.each(["gho_", "ghp_", "ghu_", "ghs_", "ghr_"])("sustituye tokens %s", (prefijo) => {
    const token = `${prefijo}${secretoGenerado(30)}`;

    expect(sanearTexto(`a ${token} b`, [])).toBe("a <token> b");
  });
});

describe("sanearTexto: otras codificaciones del secreto", () => {
  it("sustituye el hexadecimal en minusculas y mayusculas", () => {
    const secreto = secretoGenerado();
    const hex = Buffer.from(secreto).toString("hex");

    expect(sanearTexto(`a ${hex} b ${hex.toUpperCase()} c`, [secreto])).toBe("a *** b *** c");
  });

  it("sustituye la codificacion URL con %xx en minusculas", () => {
    const secreto = `${secretoGenerado(12)}/+=&%`;
    const codificado = encodeURIComponent(secreto).replace(/%[0-9A-F]{2}/g, (par) =>
      par.toLowerCase(),
    );

    expect(sanearTexto(`a ${codificado} b`, [secreto])).toBe("a *** b");
  });

  it.each(["u", "us", "usu", "usuario"])(
    "sustituye el secreto dentro del base64 de %s:secreto",
    (usuario) => {
      const secreto = secretoGenerado();
      const codificado = Buffer.from(`${usuario}:${secreto}`).toString("base64");
      const inicio = Math.ceil(((usuario.length + 1) * 8) / 6);
      const salida = sanearTexto(`Basic ${codificado} fin`, [secreto]);

      expect(salida).toContain("***");
      expect(salida).not.toContain(codificado.slice(inicio, inicio + 16));
    },
  );

  it("oculta la contrasena cruda de DATABASE_URL aunque no se pueda decodificar", () => {
    const contrasena = `${secretoGenerado()}%zz`;
    const secretos = secretosDeEntorno({
      DATABASE_URL: `postgres://job_radar:${contrasena}@db.invalid:5432/job_radar_prueba`,
    });

    expect(secretos).toContain(contrasena);
  });
});
