import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { leerConfigAsistente } from "./config.js";

function secreto(): string {
  return randomBytes(32).toString("hex");
}

function entorno(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return { ASISTENTE_ACTIVO: "1", ASISTENTE_SECRETO_INTERNO: secreto(), ...extra };
}

describe("leerConfigAsistente", () => {
  it("apagado sin ASISTENTE_ACTIVO: sin config, avisos ni errores", () => {
    expect(leerConfigAsistente({ ASISTENTE_SECRETO_INTERNO: secreto() })).toEqual({
      config: null,
      avisos: [],
      errores: [],
    });
    expect(leerConfigAsistente({ ASISTENTE_ACTIVO: "0" }).config).toBeNull();
  });

  it("aplica los defectos", () => {
    const env = entorno();
    const { config, avisos, errores } = leerConfigAsistente(env);
    expect(errores).toEqual([]);
    expect(avisos).toEqual([]);
    expect(config).toEqual({
      activo: true,
      secreto: env.ASISTENTE_SECRETO_INTERNO,
      puerto: 8081,
      maxMensajesSesion: 15,
      maxMensajesDia: 20,
      reservaPuntuacion: 10,
      maxTurnos: 8,
      timeoutMs: 120000,
      modelo: "sonnet",
      ejecutable: "claude",
    });
  });

  it("falta el secreto: error sin valor", () => {
    const r = leerConfigAsistente({ ASISTENTE_ACTIVO: "1" });
    expect(r.config).toBeNull();
    expect(r.errores).toHaveLength(1);
    expect(r.errores[0]).toMatch(/^\[ERROR\]/);
  });

  it("secreto corto: error que no incluye el valor", () => {
    const corto = randomBytes(8).toString("hex").slice(0, 10);
    const r = leerConfigAsistente({ ASISTENTE_ACTIVO: "1", ASISTENTE_SECRETO_INTERNO: corto });
    expect(r.config).toBeNull();
    expect(r.errores[0]).toMatch(/^\[ERROR\]/);
    expect(JSON.stringify(r)).not.toContain(corto);
  });

  it("acepta el secreto de justo 32 bytes", () => {
    const r = leerConfigAsistente(entorno({ ASISTENTE_SECRETO_INTERNO: "a".repeat(32) }));
    expect(r.config).not.toBeNull();
  });

  it("recorta lo que pasa del limite con un aviso", () => {
    const r = leerConfigAsistente(
      entorno({
        ASISTENTE_MAX_MENSAJES_SESION: "100",
        ASISTENTE_MAX_MENSAJES_DIA: "1000",
        ASISTENTE_MAX_TURNOS: "50",
        ASISTENTE_TIMEOUT_MS: "999999",
      }),
    );
    expect(r.config).toMatchObject({
      maxMensajesSesion: 30,
      maxMensajesDia: 60,
      maxTurnos: 12,
      timeoutMs: 300000,
    });
    expect(r.avisos).toHaveLength(4);
    for (const aviso of r.avisos) {
      expect(aviso).toMatch(/^\[WARNING\]/);
    }
    expect(r.errores).toEqual([]);
  });

  it("sube la reserva al minimo de 5 con aviso", () => {
    const r = leerConfigAsistente(entorno({ ASISTENTE_RESERVA_PUNTUACION: "2" }));
    expect(r.config?.reservaPuntuacion).toBe(5);
    expect(r.avisos).toHaveLength(1);
    expect(r.avisos[0]).toMatch(/^\[WARNING\]/);
  });

  it("acepta una reserva mayor que el defecto", () => {
    const r = leerConfigAsistente(entorno({ ASISTENTE_RESERVA_PUNTUACION: "25" }));
    expect(r.config?.reservaPuntuacion).toBe(25);
    expect(r.avisos).toEqual([]);
  });

  it.each(["abc", "-3", "1.5", "0", "12x"])("valor no valido %s: error y sin config", (valor) => {
    const r = leerConfigAsistente(entorno({ ASISTENTE_MAX_TURNOS: valor }));
    expect(r.config).toBeNull();
    expect(r.errores).toHaveLength(1);
    expect(r.errores[0]).toMatch(/^\[ERROR\]/);
    expect(r.errores[0]).toContain("ASISTENTE_MAX_TURNOS");
  });

  it("puerto fuera de 1..65535: error", () => {
    expect(leerConfigAsistente(entorno({ ASISTENTE_PUERTO: "70000" })).config).toBeNull();
    expect(leerConfigAsistente(entorno({ ASISTENTE_PUERTO: "9000" })).config?.puerto).toBe(9000);
  });

  it("modelo y ejecutable personalizados", () => {
    const r = leerConfigAsistente(
      entorno({ ASISTENTE_MODELO: "haiku", CLAUDE_EJECUTABLE: "/opt/claude" }),
    );
    expect(r.config).toMatchObject({ modelo: "haiku", ejecutable: "/opt/claude" });
  });
});
