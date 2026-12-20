import { ESTADOS_ASISTENTE, estadoOfertaEnum } from "@job-radar/db";
import { describe, expect, it } from "vitest";
import { ESTADOS_OFERTA, ESTADOS_PROPUESTA } from "./definiciones.js";

describe("ESTADOS_OFERTA", () => {
  it("coincide con el enum de la base de datos", () => {
    expect([...ESTADOS_OFERTA]).toEqual([...estadoOfertaEnum.enumValues]);
  });
});

describe("ESTADOS_PROPUESTA", () => {
  it("coincide con los estados que el asistente puede asignar en la base de datos", () => {
    expect([...ESTADOS_PROPUESTA]).toEqual([...ESTADOS_ASISTENTE]);
  });
});
