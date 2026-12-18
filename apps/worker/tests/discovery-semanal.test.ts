import { describe, it, expect } from "vitest";
import {
  DIA_DESCUBRIMIENTO,
  esPasadaDeDescubrimiento,
} from "../src/discovery/semanal.js";

const HORAS = ["08:00", "20:00"];
const ZONA = "Europe/Madrid";

describe("esPasadaDeDescubrimiento", () => {
  it("el dia de descubrimiento es el lunes (1)", () => {
    expect(DIA_DESCUBRIMIENTO).toBe(1);
  });

  it("es true el lunes a las 08:15 locales (invierno)", () => {
    // Lunes 14 dic 2026, 08:15 en Europe/Madrid (UTC+1).
    expect(esPasadaDeDescubrimiento(new Date("2026-12-14T07:15:00Z"), HORAS, ZONA)).toBe(true);
  });

  it("es true el lunes a las 08:15 locales (verano)", () => {
    // Lunes 13 jul 2026, 08:15 en Europe/Madrid (UTC+2).
    expect(esPasadaDeDescubrimiento(new Date("2026-07-13T06:15:00Z"), HORAS, ZONA)).toBe(true);
  });

  it("es false el lunes a las 20:05 locales (pasada de tarde)", () => {
    expect(esPasadaDeDescubrimiento(new Date("2026-12-14T19:05:00Z"), HORAS, ZONA)).toBe(false);
  });

  it("es false el martes a las 08:10 locales (dia distinto)", () => {
    expect(esPasadaDeDescubrimiento(new Date("2026-12-15T07:10:00Z"), HORAS, ZONA)).toBe(false);
  });

  it("es false el domingo a las 08:00 locales (dia anterior al lunes)", () => {
    expect(esPasadaDeDescubrimiento(new Date("2026-12-13T07:00:00Z"), HORAS, ZONA)).toBe(false);
  });

  it("es false el lunes a las 09:30 locales, aunque la pasada de la manana sea a las 08:00", () => {
    expect(esPasadaDeDescubrimiento(new Date("2026-12-14T08:30:00Z"), HORAS, ZONA)).toBe(false);
  });

  it("usa el dia local de la zona: lunes 00:30 en Madrid es lunes aunque en UTC sea domingo", () => {
    // 2026-12-13T23:30Z es domingo en UTC y lunes 00:30 en Europe/Madrid.
    expect(
      esPasadaDeDescubrimiento(new Date("2026-12-13T23:30:00Z"), ["00:00"], ZONA),
    ).toBe(true);
  });

  it("la zona horaria cuenta: 08:15Z es 09:15 en Madrid y no es la pasada", () => {
    const instante = new Date("2026-12-14T08:15:00Z");
    expect(esPasadaDeDescubrimiento(instante, HORAS, ZONA)).toBe(false);
    expect(esPasadaDeDescubrimiento(instante, HORAS, "UTC")).toBe(true);
  });

  it("acepta un dia distinto del lunes como parametro", () => {
    expect(esPasadaDeDescubrimiento(new Date("2026-12-15T07:10:00Z"), HORAS, ZONA, 2)).toBe(true);
    expect(esPasadaDeDescubrimiento(new Date("2026-12-14T07:15:00Z"), HORAS, ZONA, 2)).toBe(false);
  });

  it("es false si horas esta vacio", () => {
    expect(esPasadaDeDescubrimiento(new Date("2026-12-14T07:15:00Z"), [], ZONA)).toBe(false);
  });

  it("como mucho una pasada por semana: en una semana completa solo cuentan los 4 instantes del lunes 08:00-08:59", () => {
    const cuartoDeHora = 15 * 60 * 1000;
    // Lunes 14 dic 2026 00:00 en Madrid es 2026-12-13T23:00Z.
    const inicioSemana = Date.parse("2026-12-13T23:00:00Z");
    const pasadas: string[] = [];

    for (let t = inicioSemana; t < inicioSemana + 7 * 24 * 4 * cuartoDeHora; t += cuartoDeHora) {
      const instante = new Date(t);
      if (esPasadaDeDescubrimiento(instante, HORAS, ZONA)) {
        pasadas.push(instante.toISOString());
      }
    }

    expect(pasadas).toEqual([
      "2026-12-14T07:00:00.000Z",
      "2026-12-14T07:15:00.000Z",
      "2026-12-14T07:30:00.000Z",
      "2026-12-14T07:45:00.000Z",
    ]);
  });
});
