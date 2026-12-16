import { describe, it, expect } from "vitest";
import Page from "./page";

describe("web", () => {
  it("exporta un componente de pagina", () => {
    expect(typeof Page).toBe("function");
  });
});
