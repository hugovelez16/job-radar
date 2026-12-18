import { describe, it, expect } from "vitest";
import { esPasadaDeManana } from "../src/bot/manana.js";

const HORAS = ["08:00", "20:00"];
const ZONA = "Europe/Madrid";

describe("esPasadaDeManana", () => {
  it("es true a las 08:00 locales en invierno", () => {
    expect(esPasadaDeManana(new Date("2026-01-15T07:00:05Z"), HORAS, ZONA)).toBe(true);
  });

  it("es true a las 08:00 locales en verano", () => {
    expect(esPasadaDeManana(new Date("2026-07-15T06:00:05Z"), HORAS, ZONA)).toBe(true);
  });

  it("es false a las 20:00 locales", () => {
    expect(esPasadaDeManana(new Date("2026-01-15T19:00:00Z"), HORAS, ZONA)).toBe(false);
  });

  it("es false a las 07:00 locales en invierno (la zona horaria cuenta)", () => {
    expect(esPasadaDeManana(new Date("2026-01-15T06:00:05Z"), HORAS, ZONA)).toBe(false);
  });

  it("compara solo la hora: 08:30 locales sigue siendo la pasada de la manana", () => {
    expect(esPasadaDeManana(new Date("2026-01-15T07:30:00Z"), HORAS, ZONA)).toBe(true);
  });

  it("es false a las 09:30 locales, aunque la pasada sea a las 08:00", () => {
    expect(esPasadaDeManana(new Date("2026-01-15T08:30:00Z"), HORAS, ZONA)).toBe(false);
  });
});
