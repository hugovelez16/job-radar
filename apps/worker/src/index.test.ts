import { describe, it, expect } from "vitest";
import { nombre } from "./index";

describe("worker", () => {
  it("exporta el nombre del workspace", () => {
    expect(nombre).toBe("worker");
  });
});
