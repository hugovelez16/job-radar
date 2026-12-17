import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import {
  cargarPerfil,
  parsearPerfil,
  PerfilInvalidoError,
} from "../src/scoring/perfil.js";

const RUTA_PERFIL_REAL = fileURLToPath(
  new URL("../../../config/perfil.yaml", import.meta.url),
);

// Perfil minimo valido. Los casos invalidos se generan sustituyendo fragmentos
// de este texto, para que cada prueba cambie solo el campo que estudia.
const PERFIL_BASE = `version: 1
ubicacion:
  aceptadas:
    - granada_presencial_o_hibrido
sueldo:
  moneda: EUR
  minimo_orientativo: 20000
descartes:
  - Helpdesk de usuarios como tarea principal
experiencia_pedida:
  aviso_sobre_anos: 3
`;

function sustituir(base: string, buscado: string, reemplazo: string): string {
  if (!base.includes(buscado)) {
    throw new Error(`[ERROR] Fragmento no encontrado en la base de prueba: ${buscado}`);
  }
  return base.replace(buscado, reemplazo);
}

describe("perfil", () => {
  describe("cargarPerfil", () => {
    it("carga y valida el config/perfil.yaml real", () => {
      const perfil = cargarPerfil(RUTA_PERFIL_REAL);

      expect(perfil).toMatchObject({
        version: 1,
        sueldo: { moneda: "EUR", minimo_orientativo: 20000 },
        experiencia_pedida: { aviso_sobre_anos: 3 },
      });
      expect(perfil.ubicacion.aceptadas).toEqual(
        expect.arrayContaining([
          "granada_presencial_o_hibrido",
          "remoto_espana",
          "remoto_fuera_de_espana",
        ]),
      );
      expect(perfil.descartes.length).toBeGreaterThan(0);
    });
  });

  describe("parsearPerfil", () => {
    it("acepta el perfil minimo valido de la base de prueba", () => {
      const perfil = parsearPerfil(PERFIL_BASE);

      expect(perfil.ubicacion.aceptadas).toEqual(["granada_presencial_o_hibrido"]);
      expect(perfil.descartes).toEqual(["Helpdesk de usuarios como tarea principal"]);
    });

    it("rechaza un YAML que no parsea con PerfilInvalidoError", () => {
      const yamlRoto = "version: 1\nubicacion: [sin cerrar\n";

      expect(() => parsearPerfil(yamlRoto)).toThrow(PerfilInvalidoError);
      expect(() => parsearPerfil(yamlRoto)).toThrow(/^Perfil invalido:/);
    });

    it("rechaza minimo_orientativo como texto e indica la ruta del campo", () => {
      const yaml = sustituir(
        PERFIL_BASE,
        "minimo_orientativo: 20000",
        "minimo_orientativo: veinte mil",
      );

      expect(() => parsearPerfil(yaml)).toThrow(PerfilInvalidoError);
      expect(() => parsearPerfil(yaml)).toThrow(/^Perfil invalido:/);
      expect(() => parsearPerfil(yaml)).toThrow(/sueldo\.minimo_orientativo/);
    });

    it("rechaza un perfil sin el campo descartes", () => {
      const yaml = sustituir(
        PERFIL_BASE,
        "descartes:\n  - Helpdesk de usuarios como tarea principal\n",
        "",
      );

      expect(() => parsearPerfil(yaml)).toThrow(PerfilInvalidoError);
      expect(() => parsearPerfil(yaml)).toThrow(/^Perfil invalido:/);
      expect(() => parsearPerfil(yaml)).toThrow(/descartes/);
    });

    it("rechaza una ubicacion aceptada con valor desconocido", () => {
      const yaml = sustituir(
        PERFIL_BASE,
        "    - granada_presencial_o_hibrido\n",
        "    - madrid_presencial\n",
      );

      expect(() => parsearPerfil(yaml)).toThrow(PerfilInvalidoError);
      expect(() => parsearPerfil(yaml)).toThrow(/^Perfil invalido:/);
      expect(() => parsearPerfil(yaml)).toThrow(/ubicacion\.aceptadas/);
    });

    it("rechaza ubicacion.aceptadas vacio", () => {
      const yaml = sustituir(
        PERFIL_BASE,
        "  aceptadas:\n    - granada_presencial_o_hibrido\n",
        "  aceptadas: []\n",
      );

      expect(() => parsearPerfil(yaml)).toThrow(PerfilInvalidoError);
      expect(() => parsearPerfil(yaml)).toThrow(/^Perfil invalido:/);
      expect(() => parsearPerfil(yaml)).toThrow(/ubicacion\.aceptadas/);
    });
  });
});
