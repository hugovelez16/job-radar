import { describe, expect, it } from "vitest";
import { parsearIdsReextraccion } from "../src/reextraccion-cli.js";

describe("parsearIdsReextraccion", () => {
  it("convierte los argumentos en ids", () => {
    expect(parsearIdsReextraccion(["3", "12"])).toEqual([3, 12]);
  });

  it("lanza si no hay ids", () => {
    expect(() => parsearIdsReextraccion([])).toThrow(Error);
  });

  it.each([["0"], ["-1"], ["1.5"], ["abc"], ["1e3"], [""]])("lanza con el id no valido '%s'", (arg) => {
    expect(() => parsearIdsReextraccion(["1", arg])).toThrow(Error);
  });

  it("lanza con mas de 10 ids", () => {
    const ids = Array.from({ length: 11 }, (_, i) => String(i + 1));
    expect(() => parsearIdsReextraccion(ids)).toThrow(Error);
  });

  it("lanza con ids repetidos", () => {
    expect(() => parsearIdsReextraccion(["2", "2"])).toThrow(Error);
  });
});
