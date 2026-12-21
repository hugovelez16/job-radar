import { describe, expect, it } from "vitest";
import {
  avisoConectorAts,
  construirUrlEmpresas,
  etiquetaAts,
  etiquetaEstadoEmpresa,
  etiquetaResultadoPasada,
  formatearFechaPasada,
  parsearFiltrosEmpresas,
  tieneConectorAts,
  urlWebSegura,
} from "./listado";

describe("parsearFiltrosEmpresas", () => {
  it("acepta estados validos y pagina entera positiva", () => {
    expect(parsearFiltrosEmpresas({ estado: "candidata", pagina: "2" })).toEqual({
      estado: "candidata",
      pagina: 2,
    });
    expect(parsearFiltrosEmpresas({ estado: "aprobada", pagina: "1" })).toEqual({
      estado: "aprobada",
      pagina: 1,
    });
    expect(parsearFiltrosEmpresas({ estado: "descartada" })).toEqual({
      estado: "descartada",
      pagina: 1,
    });
  });

  it("ignora estados desconocidos y paginas invalidas o repetidas", () => {
    expect(parsearFiltrosEmpresas({ estado: "pendiente", pagina: "0" })).toEqual({
      estado: undefined,
      pagina: 1,
    });
    expect(parsearFiltrosEmpresas({ estado: ["aprobada"], pagina: "-3" })).toEqual({
      estado: undefined,
      pagina: 1,
    });
    expect(parsearFiltrosEmpresas({ pagina: "abc" })).toEqual({
      estado: undefined,
      pagina: 1,
    });
  });
});

describe("construirUrlEmpresas", () => {
  it("omite parametros por defecto y conserva estado y pagina", () => {
    expect(construirUrlEmpresas({})).toBe("/empresas");
    expect(construirUrlEmpresas({ pagina: 1 })).toBe("/empresas");
    expect(construirUrlEmpresas({ estado: "candidata" })).toBe("/empresas?estado=candidata");
    expect(construirUrlEmpresas({ estado: "aprobada", pagina: 3 })).toBe(
      "/empresas?estado=aprobada&pagina=3",
    );
  });
});

describe("tieneConectorAts", () => {
  it("reconoce los ATS con conector (incluido successfactors) solo si tienen slug", () => {
    expect(tieneConectorAts("greenhouse", "acme")).toBe(true);
    expect(tieneConectorAts("lever", "acme")).toBe(true);
    expect(tieneConectorAts("ashby", "acme")).toBe(true);
    expect(tieneConectorAts("workday", "acme.wd3/empleo")).toBe(true);
    expect(tieneConectorAts("successfactors", "jobs.acme.example")).toBe(true);
    expect(tieneConectorAts("smartrecruiters", "acme")).toBe(true);
    expect(tieneConectorAts("teamtailor", "careers.acme.example")).toBe(true);
    expect(tieneConectorAts("oraclehcm", "fa-acme-saasfaprod1.fa.ocs.oraclecloud.com/CX_1")).toBe(true);
    expect(tieneConectorAts("factorial", "acme")).toBe(true);
  });

  it("devuelve false para ATS sin conector o sin slug", () => {
    expect(tieneConectorAts("successfactors", null)).toBe(false);
    expect(tieneConectorAts("smartrecruiters", null)).toBe(false);
    expect(tieneConectorAts("workable", "acme")).toBe(false);
    expect(tieneConectorAts("recruitee", "acme")).toBe(false);
    expect(tieneConectorAts("personio", "acme")).toBe(false);
    expect(tieneConectorAts("greenhouse", null)).toBe(false);
    expect(tieneConectorAts("greenhouse", "   ")).toBe(false);
    expect(tieneConectorAts(null, null)).toBe(false);
  });
});

describe("avisoConectorAts", () => {
  it("indica falta de slug cuando el ATS tiene conector pero falta ats_slug", () => {
    expect(avisoConectorAts("greenhouse", null)).toEqual({
      titulo: "Falta slug",
      mensaje: "No se recogen ofertas: falta configurar el slug de Greenhouse.",
    });
    expect(avisoConectorAts("greenhouse", "   ")).toEqual({
      titulo: "Falta slug",
      mensaje: "No se recogen ofertas: falta configurar el slug de Greenhouse.",
    });
  });

  it("indica sin conector cuando el ATS no tiene conector todavia", () => {
    expect(avisoConectorAts("workable", "acme")).toEqual({
      titulo: "Sin conector",
      mensaje: "No se recogen ofertas: Workable no tiene conector todavia.",
    });
    expect(avisoConectorAts("workable", null)).toEqual({
      titulo: "Sin conector",
      mensaje: "No se recogen ofertas: Workable no tiene conector todavia.",
    });
  });

  it("indica falta configurar ATS y slug cuando ats es null", () => {
    expect(avisoConectorAts(null, null)).toEqual({
      titulo: "Sin conector",
      mensaje: "No se recogen ofertas: falta configurar el ATS y el slug.",
    });
  });
});

describe("etiquetas y formato de empresas", () => {
  it("devuelve etiquetas claras en espanol", () => {
    expect(etiquetaEstadoEmpresa("candidata")).toBe("Candidata");
    expect(etiquetaEstadoEmpresa("aprobada")).toBe("Aprobada");
    expect(etiquetaEstadoEmpresa("descartada")).toBe("Descartada");

    expect(etiquetaAts("greenhouse")).toBe("Greenhouse");
    expect(etiquetaAts("workday")).toBe("Workday");
    expect(etiquetaAts("successfactors")).toBe("SuccessFactors");
    expect(etiquetaAts("smartrecruiters")).toBe("SmartRecruiters");
    expect(etiquetaAts("teamtailor")).toBe("Teamtailor");
    expect(etiquetaAts("oraclehcm")).toBe("Oracle HCM");
    expect(etiquetaAts("factorial")).toBe("Factorial");
    expect(etiquetaAts("workable")).toBe("Workable");
    expect(etiquetaAts("otro")).toBe("otro");
    expect(etiquetaAts(null)).toBe("Sin detectar");

    expect(etiquetaResultadoPasada("ok")).toBe("OK");
    expect(etiquetaResultadoPasada("parcial")).toBe("Parcial");
    expect(etiquetaResultadoPasada("error")).toBe("Error");
    expect(etiquetaResultadoPasada(null)).toBe("Sin pasadas");
  });

  it("formatea la fecha en zona Europe/Madrid", () => {
    const texto = formatearFechaPasada(new Date("2026-12-10T07:05:00Z"));
    expect(texto).toMatch(/10\/12\/2026.*08:05/);
  });
});

describe("urlWebSegura", () => {
  it("acepta URLs http y https validas y recorta espacios", () => {
    expect(urlWebSegura("https://jobs.example.com/careers")).toBe(
      "https://jobs.example.com/careers",
    );
    expect(urlWebSegura("  http://example.com/empleo  ")).toBe("http://example.com/empleo");
  });

  it("rechaza esquemas no web, valores vacios y URLs malformadas", () => {
    expect(urlWebSegura(null)).toBeNull();
    expect(urlWebSegura(undefined)).toBeNull();
    expect(urlWebSegura("")).toBeNull();
    expect(urlWebSegura("   ")).toBeNull();
    expect(urlWebSegura("javascript:alert(1)")).toBeNull();
    expect(urlWebSegura("data:text/html,<h1>x</h1>")).toBeNull();
    expect(urlWebSegura("ftp://example.com/jobs")).toBeNull();
    expect(urlWebSegura("//evil.com/jobs")).toBeNull();
    expect(urlWebSegura("no-es-url")).toBeNull();
  });
});
