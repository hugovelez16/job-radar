import { estadoOfertaEnum } from "@job-radar/db";
import { describe, expect, it } from "vitest";
import { ESTADOS_OFERTA } from "./definiciones.js";

describe("ESTADOS_OFERTA", () => {
  it("coincide con el enum de la base de datos", () => {
    expect([...ESTADOS_OFERTA]).toEqual([...estadoOfertaEnum.enumValues]);
  });
});
