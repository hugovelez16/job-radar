import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse, stringify } from "yaml";
import { describe, it, expect } from "vitest";
import {
  cargarPerfil,
  parsearPerfil,
  PerfilInvalidoError,
} from "../src/scoring/perfil.js";

const RUTA_PERFIL_REAL = fileURLToPath(
  new URL("../../../config/perfil.yaml", import.meta.url),
);

type Nodo = Record<string, unknown>;

// Perfil real ya parseado. Cada caso invalido lo clona (structuredClone) y cambia
// solo el campo que estudia; luego se serializa con stringify y se parsea.
const PERFIL_REAL_CRUDO = parse(readFileSync(RUTA_PERFIL_REAL, "utf8")) as Nodo;

function nodo(padre: Nodo, clave: string): Nodo {
  const hijo = padre[clave];
  if (typeof hijo !== "object" || hijo === null) {
    throw new Error(`[ERROR] Clave ausente en el perfil de prueba: ${clave}`);
  }
  return hijo as Nodo;
}

function variante(mutar: (perfil: Nodo) => void): string {
  const copia = structuredClone(PERFIL_REAL_CRUDO);
  mutar(copia);
  return stringify(copia);
}

function juegoDe(perfil: Nodo, prioridad: string): Nodo {
  return nodo(nodo(nodo(perfil, "baremo"), "pesos"), prioridad);
}

describe("perfil", () => {
  describe("cargarPerfil", () => {
    it("carga y valida el config/perfil.yaml real", () => {
      const perfil = cargarPerfil(RUTA_PERFIL_REAL);

      expect(perfil).toMatchObject({
        version: 1,
        sueldo: { moneda: "EUR", minimo_orientativo: 20000 },
        experiencia_pedida: { aviso_sobre_anos: 3 },
        prioridad_principal: "aprender",
      });
      expect(perfil.ubicacion.aceptadas).toEqual(
        expect.arrayContaining([
          "granada",
          "andalucia",
          "espana",
          "europa",
          "remoto_espana",
          "remoto_europa",
          "remoto_global",
        ]),
      );
      expect(perfil.descartes.length).toBeGreaterThan(0);
    });

    it("el perfil real parseado desde texto coincide con cargarPerfil", () => {
      const desdeTexto = parsearPerfil(stringify(PERFIL_REAL_CRUDO));

      expect(desdeTexto).toEqual(cargarPerfil(RUTA_PERFIL_REAL));
    });
  });

  describe("parsearPerfil", () => {
    it("rechaza un YAML que no parsea con PerfilInvalidoError", () => {
      const yamlRoto = "version: 1\nubicacion: [sin cerrar\n";

      expect(() => parsearPerfil(yamlRoto)).toThrow(PerfilInvalidoError);
      expect(() => parsearPerfil(yamlRoto)).toThrow(/^Perfil invalido:/);
    });

    it("rechaza minimo_orientativo como texto e indica la ruta del campo", () => {
      const yaml = variante((p) => {
        nodo(p, "sueldo").minimo_orientativo = "veinte mil";
      });

      expect(() => parsearPerfil(yaml)).toThrow(PerfilInvalidoError);
      expect(() => parsearPerfil(yaml)).toThrow(/^Perfil invalido:/);
      expect(() => parsearPerfil(yaml)).toThrow(/sueldo\.minimo_orientativo/);
    });

    it("rechaza un perfil sin el campo descartes", () => {
      const yaml = variante((p) => {
        delete p.descartes;
      });

      expect(() => parsearPerfil(yaml)).toThrow(PerfilInvalidoError);
      expect(() => parsearPerfil(yaml)).toThrow(/^Perfil invalido:/);
      expect(() => parsearPerfil(yaml)).toThrow(/descartes/);
    });

    describe("experiencia_pedida", () => {
      it("rechaza un perfil sin descartar_desde_anos con la ruta del campo", () => {
        const yaml = variante((p) => {
          delete nodo(p, "experiencia_pedida").descartar_desde_anos;
        });

        expect(() => parsearPerfil(yaml)).toThrow(PerfilInvalidoError);
        expect(() => parsearPerfil(yaml)).toThrow(/experiencia_pedida\.descartar_desde_anos/);
      });

      it.each([
        ["cero", 0],
        ["negativo", -2],
        ["decimal", 4.5],
        ["texto", "cinco"],
      ])("rechaza descartar_desde_anos %s", (_descripcion, valor) => {
        const yaml = variante((p) => {
          nodo(p, "experiencia_pedida").descartar_desde_anos = valor;
        });

        expect(() => parsearPerfil(yaml)).toThrow(PerfilInvalidoError);
        expect(() => parsearPerfil(yaml)).toThrow(/experiencia_pedida\.descartar_desde_anos/);
      });

      it("rechaza un perfil sin niveles_descartados", () => {
        const yaml = variante((p) => {
          delete nodo(p, "experiencia_pedida").niveles_descartados;
        });

        expect(() => parsearPerfil(yaml)).toThrow(PerfilInvalidoError);
        expect(() => parsearPerfil(yaml)).toThrow(/experiencia_pedida\.niveles_descartados/);
      });

      it("rechaza desconocido en niveles_descartados: un nivel no sabido nunca descarta", () => {
        const yaml = variante((p) => {
          nodo(p, "experiencia_pedida").niveles_descartados = ["senior", "desconocido"];
        });

        expect(() => parsearPerfil(yaml)).toThrow(PerfilInvalidoError);
        expect(() => parsearPerfil(yaml)).toThrow(/experiencia_pedida\.niveles_descartados/);
      });

      it("rechaza un nivel fuera de junior, medio, senior y direccion_tecnica", () => {
        const yaml = variante((p) => {
          nodo(p, "experiencia_pedida").niveles_descartados = ["trainee"];
        });

        expect(() => parsearPerfil(yaml)).toThrow(/experiencia_pedida\.niveles_descartados/);
      });

      it("acepta niveles_descartados vacio", () => {
        const yaml = variante((p) => {
          nodo(p, "experiencia_pedida").niveles_descartados = [];
        });

        expect(() => parsearPerfil(yaml)).not.toThrow();
      });
    });

    it("rechaza una ubicacion aceptada con valor desconocido", () => {
      const yaml = variante((p) => {
        nodo(p, "ubicacion").aceptadas = ["granada", "madrid_presencial"];
      });

      expect(() => parsearPerfil(yaml)).toThrow(PerfilInvalidoError);
      expect(() => parsearPerfil(yaml)).toThrow(/^Perfil invalido:/);
      expect(() => parsearPerfil(yaml)).toThrow(/ubicacion\.aceptadas/);
    });

    it("rechaza ubicacion.aceptadas vacio", () => {
      const yaml = variante((p) => {
        nodo(p, "ubicacion").aceptadas = [];
      });

      expect(() => parsearPerfil(yaml)).toThrow(PerfilInvalidoError);
      expect(() => parsearPerfil(yaml)).toThrow(/^Perfil invalido:/);
      expect(() => parsearPerfil(yaml)).toThrow(/ubicacion\.aceptadas/);
    });

    it("rechaza ubicacion.europa_explicita vacio", () => {
      const yaml = variante((p) => {
        nodo(p, "ubicacion").europa_explicita = [];
      });

      expect(() => parsearPerfil(yaml)).toThrow(PerfilInvalidoError);
      expect(() => parsearPerfil(yaml)).toThrow(/ubicacion\.europa_explicita/);
    });

    it("rechaza ubicacion.europa_explicita con una cadena vacia", () => {
      const yaml = variante((p) => {
        nodo(p, "ubicacion").europa_explicita = ["europe", ""];
      });

      expect(() => parsearPerfil(yaml)).toThrow(/ubicacion\.europa_explicita/);
    });

    it("rechaza un perfil sin ubicacion.europa_explicita", () => {
      const yaml = variante((p) => {
        delete nodo(p, "ubicacion").europa_explicita;
      });

      expect(() => parsearPerfil(yaml)).toThrow(/ubicacion\.europa_explicita/);
    });

    it("acepta ubicacion.sufijos_estado_fuera_de_europa vacio", () => {
      const yaml = variante((p) => {
        nodo(p, "ubicacion").sufijos_estado_fuera_de_europa = [];
      });

      expect(() => parsearPerfil(yaml)).not.toThrow();
    });

    it("rechaza ubicacion.sufijos_estado_fuera_de_europa con un valor que no es texto", () => {
      const yaml = variante((p) => {
        nodo(p, "ubicacion").sufijos_estado_fuera_de_europa = ["ma", 12];
      });

      expect(() => parsearPerfil(yaml)).toThrow(PerfilInvalidoError);
      expect(() => parsearPerfil(yaml)).toThrow(/ubicacion\.sufijos_estado_fuera_de_europa/);
    });

    it("rechaza el valor antiguo remoto_fuera_de_espana en ubicacion.aceptadas", () => {
      const yaml = variante((p) => {
        nodo(p, "ubicacion").aceptadas = ["granada", "remoto_fuera_de_espana"];
      });

      expect(() => parsearPerfil(yaml)).toThrow(PerfilInvalidoError);
      expect(() => parsearPerfil(yaml)).toThrow(/ubicacion\.aceptadas/);
    });

    describe("baremo.pesos", () => {
      it("rechaza un juego cuyos pesos no suman 100 con un mensaje que dice suman", () => {
        const yaml = variante((p) => {
          juegoDe(p, "aprender").puesto = 20;
        });

        expect(() => parsearPerfil(yaml)).toThrow(PerfilInvalidoError);
        expect(() => parsearPerfil(yaml)).toThrow(/suman/);
      });

      it("rechaza un peso que no es entero", () => {
        const yaml = variante((p) => {
          juegoDe(p, "aprender").puesto = 25.5;
          juegoDe(p, "aprender").ubicacion = 19.5;
        });

        expect(() => parsearPerfil(yaml)).toThrow(PerfilInvalidoError);
        expect(() => parsearPerfil(yaml)).toThrow(/baremo\.pesos\.aprender/);
      });

      it("rechaza un peso mayor que 100", () => {
        const yaml = variante((p) => {
          juegoDe(p, "aprender").puesto = 101;
        });

        expect(() => parsearPerfil(yaml)).toThrow(PerfilInvalidoError);
        expect(() => parsearPerfil(yaml)).toThrow(/baremo\.pesos\.aprender/);
      });

      it("rechaza un juego al que le falta una de las ocho variables", () => {
        const yaml = variante((p) => {
          delete juegoDe(p, "sueldo").contrato;
        });

        expect(() => parsearPerfil(yaml)).toThrow(PerfilInvalidoError);
        expect(() => parsearPerfil(yaml)).toThrow(/baremo\.pesos\.sueldo/);
      });

      it("rechaza un perfil sin el juego de la prioridad_principal", () => {
        const yaml = variante((p) => {
          delete nodo(nodo(p, "baremo"), "pesos").aprender;
        });

        expect(() => parsearPerfil(yaml)).toThrow(PerfilInvalidoError);
        expect(() => parsearPerfil(yaml)).toThrow(/baremo\.pesos\.aprender/);
      });
    });

    describe("baremo.factores y penalizaciones", () => {
      it("rechaza un factor mayor que 1", () => {
        const yaml = variante((p) => {
          nodo(nodo(nodo(p, "baremo"), "factores"), "puesto").prioritario = 1.2;
        });

        expect(() => parsearPerfil(yaml)).toThrow(PerfilInvalidoError);
        expect(() => parsearPerfil(yaml)).toThrow(/baremo\.factores\.puesto/);
      });

      it("rechaza un factor negativo", () => {
        const yaml = variante((p) => {
          nodo(nodo(nodo(p, "baremo"), "factores"), "contrato").freelance = -0.1;
        });

        expect(() => parsearPerfil(yaml)).toThrow(PerfilInvalidoError);
        expect(() => parsearPerfil(yaml)).toThrow(/baremo\.factores\.contrato/);
      });

      it("rechaza una penalizacion mayor que 100", () => {
        const yaml = variante((p) => {
          nodo(nodo(p, "baremo"), "penalizaciones").idioma_no_compatible = 101;
        });

        expect(() => parsearPerfil(yaml)).toThrow(PerfilInvalidoError);
        expect(() => parsearPerfil(yaml)).toThrow(/baremo\.penalizaciones/);
      });
    });

    describe("baremo.sueldo", () => {
      it.each([
        ["igual al minimo orientativo", 20000],
        ["por debajo del minimo orientativo", 15000],
      ])("rechaza sueldo.objetivo %s", (_descripcion, objetivo) => {
        const yaml = variante((p) => {
          nodo(nodo(p, "baremo"), "sueldo").objetivo = objetivo;
        });

        expect(() => parsearPerfil(yaml)).toThrow(PerfilInvalidoError);
        expect(() => parsearPerfil(yaml)).toThrow(/objetivo/);
      });
    });
  });
});
