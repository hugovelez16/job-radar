import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { calcularFirma, crearVerificador, firmarPeticion } from "./firma.js";

const secreto = randomBytes(32).toString("hex");
const AHORA = 1_700_000_000_000;

function peticion(cuerpo = '{"texto":"hola"}') {
  return { metodo: "POST", rutaConConsulta: "/mensajes?x=1", cuerpo };
}

function preparar(opciones: { ahoraVerificador?: number; marca?: number } = {}) {
  let reloj = opciones.ahoraVerificador ?? AHORA;
  const verificador = crearVerificador({ secreto, ahora: () => reloj });
  const p = peticion();
  const cabeceras = firmarPeticion(secreto, p, { ahora: () => opciones.marca ?? AHORA });
  return {
    verificador,
    p,
    cabeceras,
    avanzar: (ms: number) => {
      reloj += ms;
    },
  };
}

describe("firmarPeticion", () => {
  it("devuelve las tres cabeceras con formato esperado", () => {
    const c = firmarPeticion(secreto, peticion(), { ahora: () => AHORA });
    expect(c["X-Asistente-Marca"]).toBe(String(AHORA));
    expect(c["X-Asistente-Nonce"]).toMatch(/^[0-9a-f]{32}$/);
    expect(c["X-Asistente-Firma"]).toMatch(/^[0-9a-f]{64}$/);
  });

  it("usa nonces distintos", () => {
    const a = firmarPeticion(secreto, peticion());
    const b = firmarPeticion(secreto, peticion());
    expect(a["X-Asistente-Nonce"]).not.toBe(b["X-Asistente-Nonce"]);
  });

  it("la firma coincide con calcularFirma y acepta cuerpo Buffer o vacio", () => {
    const nonce = randomBytes(16).toString("hex");
    const c = firmarPeticion(secreto, { ...peticion(), metodo: "post" }, { ahora: () => AHORA, nonce });
    expect(c["X-Asistente-Firma"]).toBe(
      calcularFirma(secreto, {
        metodo: "POST",
        rutaConConsulta: "/mensajes?x=1",
        marca: String(AHORA),
        nonce,
        cuerpo: Buffer.from('{"texto":"hola"}'),
      }),
    );
    expect(() =>
      calcularFirma(secreto, {
        metodo: "GET",
        rutaConConsulta: "/",
        marca: "1",
        nonce,
        cuerpo: "",
      }),
    ).not.toThrow();
  });
});

describe("crearVerificador", () => {
  it("caso feliz", () => {
    const { verificador, p, cabeceras } = preparar();
    expect(verificador.verificar({ cabeceras, ...p })).toEqual({ ok: true });
  });

  it("acepta cabeceras en minusculas (como las entrega node)", () => {
    const { verificador, p, cabeceras } = preparar();
    const minusculas = Object.fromEntries(
      Object.entries(cabeceras).map(([k, v]) => [k.toLowerCase(), v]),
    );
    expect(verificador.verificar({ cabeceras: minusculas, ...p })).toEqual({ ok: true });
  });

  it("rechaza una firma invalida", () => {
    const { verificador, p, cabeceras } = preparar();
    const mala = { ...cabeceras, "X-Asistente-Firma": "0".repeat(64) };
    expect(verificador.verificar({ cabeceras: mala, ...p })).toEqual({ ok: false });
  });

  it("rechaza una firma con otro secreto", () => {
    const { verificador, p } = preparar();
    const otra = firmarPeticion(randomBytes(32).toString("hex"), p, { ahora: () => AHORA });
    expect(verificador.verificar({ cabeceras: otra, ...p })).toEqual({ ok: false });
  });

  it("rechaza una firma de longitud distinta", () => {
    const { verificador, p, cabeceras } = preparar();
    const corta = { ...cabeceras, "X-Asistente-Firma": "ab" };
    expect(verificador.verificar({ cabeceras: corta, ...p })).toEqual({ ok: false });
  });

  it("rechaza una marca vieja", () => {
    const { verificador, p, cabeceras } = preparar({ ahoraVerificador: AHORA + 61_000 });
    expect(verificador.verificar({ cabeceras, ...p })).toEqual({ ok: false });
  });

  it("rechaza una marca futura", () => {
    const { verificador, p, cabeceras } = preparar({ marca: AHORA + 61_000 });
    expect(verificador.verificar({ cabeceras, ...p })).toEqual({ ok: false });
  });

  it("rechaza una marca no numerica", () => {
    const { verificador, p, cabeceras } = preparar();
    const mala = { ...cabeceras, "X-Asistente-Marca": "ayer" };
    expect(verificador.verificar({ cabeceras: mala, ...p })).toEqual({ ok: false });
  });

  it("rechaza un nonce repetido", () => {
    const { verificador, p, cabeceras } = preparar();
    expect(verificador.verificar({ cabeceras, ...p })).toEqual({ ok: true });
    expect(verificador.verificar({ cabeceras, ...p })).toEqual({ ok: false });
  });

  it("no registra el nonce si la firma es invalida", () => {
    const { verificador, p, cabeceras } = preparar();
    const mala = { ...cabeceras, "X-Asistente-Firma": "0".repeat(64) };
    expect(verificador.verificar({ cabeceras: mala, ...p })).toEqual({ ok: false });
    expect(verificador.verificar({ cabeceras, ...p })).toEqual({ ok: true });
  });

  it("rechaza un cuerpo alterado", () => {
    const { verificador, p, cabeceras } = preparar();
    expect(verificador.verificar({ cabeceras, ...p, cuerpo: '{"texto":"adios"}' })).toEqual({
      ok: false,
    });
  });

  it("rechaza una ruta o un metodo alterados", () => {
    const { verificador, p, cabeceras } = preparar();
    expect(
      verificador.verificar({ cabeceras, ...p, rutaConConsulta: "/mensajes?x=2" }),
    ).toEqual({ ok: false });
    expect(verificador.verificar({ cabeceras, ...p, metodo: "GET" })).toEqual({ ok: false });
  });

  it("rechaza cabeceras ausentes", () => {
    const { verificador, p, cabeceras } = preparar();
    for (const nombre of Object.keys(cabeceras)) {
      const incompletas = { ...cabeceras } as Record<string, string | undefined>;
      delete incompletas[nombre];
      expect(verificador.verificar({ cabeceras: incompletas, ...p })).toEqual({ ok: false });
    }
  });

  it("rechaza un nonce mal formado", () => {
    const { verificador, p, cabeceras } = preparar();
    const mala = { ...cabeceras, "X-Asistente-Nonce": "zz" };
    expect(verificador.verificar({ cabeceras: mala, ...p })).toEqual({ ok: false });
  });

  it("purga los nonces caducados sin romper peticiones nuevas", () => {
    const { verificador, p, cabeceras, avanzar } = preparar();
    expect(verificador.verificar({ cabeceras, ...p })).toEqual({ ok: true });
    avanzar(120_000);
    const nueva = firmarPeticion(secreto, p, { ahora: () => AHORA + 120_000 });
    expect(verificador.verificar({ cabeceras: nueva, ...p })).toEqual({ ok: true });
  });
});
