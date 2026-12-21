import { describe, it, expect } from "vitest";
import { conectores } from "../src/conectores.js";

describe("conectores", () => {
  it("registra el conector workday", () => {
    expect(typeof conectores.workday).toBe("function");
  });

  it("registra el conector successfactors", () => {
    expect(typeof conectores.successfactors).toBe("function");
  });

  it("registra el conector smartrecruiters", () => {
    expect(typeof conectores.smartrecruiters).toBe("function");
  });

  it("registra el conector teamtailor", () => {
    expect(typeof conectores.teamtailor).toBe("function");
  });

  it("registra el conector oraclehcm", () => {
    expect(typeof conectores.oraclehcm).toBe("function");
  });

  it("registra el conector factorial", () => {
    expect(typeof conectores.factorial).toBe("function");
  });
});
