import { describe, it, expect } from "vitest";
import { nombre } from "./index";

describe("db", () => {
  it("exporta el nombre del workspace", () => {
    expect(nombre).toBe("db");
  });
});
