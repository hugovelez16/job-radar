import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import { cargarPerfil } from "../src/scoring/perfil.js";
import { clasificarUbicacion } from "../src/scoring/ubicacion.js";

const RUTA_PERFIL_REAL = fileURLToPath(
  new URL("../../../config/perfil.yaml", import.meta.url),
);
const perfilReal = cargarPerfil(RUTA_PERFIL_REAL);

const CARPETA_FIXTURES = fileURLToPath(new URL("./fixtures/", import.meta.url));

// Texto de todos los fixtures JSON de los conectores, para comprobar que las
// ubicaciones usadas aqui son las que devuelven los ATS de prueba.
function textoDeFixtures(): string {
  const ficheros = readdirSync(CARPETA_FIXTURES, { recursive: true })
    .map(String)
    .filter((ruta) => ruta.endsWith(".json"));
  return ficheros
    .map((ruta) => readFileSync(`${CARPETA_FIXTURES}${ruta}`, "utf8"))
    .join("\n");
}

describe("clasificarUbicacion", () => {
  describe("presencial e hibrido", () => {
    it.each([
      ["Granada", "granada", "presencial"],
      ["Hybrid - Granada, Spain", "granada", "hibrido"],
      ["Sevilla", "andalucia", "presencial"],
      ["Malaga, Spain", "andalucia", "presencial"],
      ["Madrid", "espana", "presencial"],
      ["Madrid, Spain", "espana", "presencial"],
      ["Barcelona", "espana", "presencial"],
      ["Lisbon, Portugal", "europa", "presencial"],
      ["Lisboa", "europa", "presencial"],
      ["London, UK", "europa", "presencial"],
      ["Zurich, Switzerland", "europa", "presencial"],
      ["New York, NY", "fuera_de_europa", "presencial"],
      ["San Francisco, CA, United States", "fuera_de_europa", "presencial"],
    ])("clasifica '%s' como nivel %s con modalidad %s", (ubicacion, nivel, modalidad) => {
      const clasificacion = clasificarUbicacion(ubicacion, perfilReal);

      expect(clasificacion.nivel).toBe(nivel);
      expect(clasificacion.modalidad).toBe(modalidad);
    });
  });

  describe("remoto", () => {
    it.each([
      ["Remote - Spain", "remoto_espana"],
      ["Remote - Germany", "remoto_europa"],
      ["Remote (EMEA)", "remoto_europa"],
      ["Remote - Europe", "remoto_europa"],
      ["Remote - US or Europe", "remoto_europa"],
      ["Remote - Worldwide", "remoto_global"],
      ["Anywhere", "remoto_global"],
      ["Remote", "remoto_global"],
      ["Remoto", "remoto_global"],
      ["Remote - US", "remoto_fuera_de_europa"],
      ["Remote (LATAM)", "remoto_fuera_de_europa"],
      ["US Remote", "remoto_fuera_de_europa"],
      ["Remote - Canada", "remoto_fuera_de_europa"],
    ])("clasifica '%s' como nivel %s con modalidad remoto", (ubicacion, nivel) => {
      const clasificacion = clasificarUbicacion(ubicacion, perfilReal);

      expect(clasificacion.nivel).toBe(nivel);
      expect(clasificacion.modalidad).toBe("remoto");
    });
  });

  describe("ubicacion no reconocida o vacia", () => {
    it("devuelve desconocida con modalidad null cuando la ubicacion es vacia", () => {
      expect(clasificarUbicacion("", perfilReal)).toEqual({
        nivel: "desconocida",
        modalidad: null,
        parte: "",
      });
    });

    it.each([
      ["null", null],
      ["undefined", undefined],
    ])("devuelve desconocida con modalidad null cuando la ubicacion es %s", (_nombre, valor) => {
      expect(clasificarUbicacion(valor, perfilReal)).toEqual({
        nivel: "desconocida",
        modalidad: null,
        parte: "",
      });
    });

    it("devuelve desconocida para un pueblo que no esta en las listas", () => {
      const clasificacion = clasificarUbicacion("Villanueva del Trabuco", perfilReal);

      expect(clasificacion.nivel).toBe("desconocida");
      expect(clasificacion.modalidad).toBe("presencial");
      expect(clasificacion.parte).toBe("Villanueva del Trabuco");
    });
  });

  describe("varias partes", () => {
    it("elige la parte de mayor factor de ubicacion: New York; London es europa", () => {
      expect(clasificarUbicacion("New York; London", perfilReal)).toEqual({
        nivel: "europa",
        modalidad: "presencial",
        parte: "London",
      });
    });

    it("prefiere espana a fuera de Europa aunque la fuera de Europa aparezca primero", () => {
      const clasificacion = clasificarUbicacion("New York, NY; Madrid", perfilReal);

      expect(clasificacion.nivel).toBe("espana");
      expect(clasificacion.parte).toBe("Madrid");
    });

    it("prefiere granada a espana", () => {
      const clasificacion = clasificarUbicacion("Madrid; Granada", perfilReal);

      expect(clasificacion.nivel).toBe("granada");
      expect(clasificacion.parte).toBe("Granada");
    });

    it("en empate de factor gana la primera parte", () => {
      const clasificacion = clasificarUbicacion("Madrid | Barcelona", perfilReal);

      expect(clasificacion.nivel).toBe("espana");
      expect(clasificacion.parte).toBe("Madrid");
    });
  });

  describe("ubicaciones reales de los fixtures de conectores", () => {
    it.each(["Madrid", "Barcelona", "Sevilla", "Remoto"])(
      "la ubicacion '%s' aparece en los fixtures",
      (ubicacion) => {
        expect(textoDeFixtures()).toContain(`"${ubicacion}"`);
      },
    );

    it.each([
      ["Madrid", "espana", "presencial"],
      ["Barcelona", "espana", "presencial"],
      ["Sevilla", "andalucia", "presencial"],
      ["Remoto", "remoto_global", "remoto"],
    ])("clasifica el fixture '%s' como nivel %s con modalidad %s", (ubicacion, nivel, modalidad) => {
      const clasificacion = clasificarUbicacion(ubicacion, perfilReal);

      expect(clasificacion.nivel).toBe(nivel);
      expect(clasificacion.modalidad).toBe(modalidad);
    });
  });

  describe("fuera de Europa por sufijo de estado o termino explicito", () => {
    it.each([
      ["Cambridge, MA, USA", "fuera_de_europa"],
      ["Birmingham, AL", "fuera_de_europa"],
      ["London, Ontario, Canada", "fuera_de_europa"],
      ["Cordoba, Argentina", "fuera_de_europa"],
      ["Leon, Mexico", "fuera_de_europa"],
      ["Raleigh, NC", "fuera_de_europa"],
      ["Berlin, DE", "europa"],
      ["London, UK", "europa"],
      ["Cambridge", "europa"],
      ["Cordoba", "andalucia"],
    ])("clasifica '%s' como nivel %s", (ubicacion, nivel) => {
      expect(clasificarUbicacion(ubicacion, perfilReal).nivel).toBe(nivel);
    });

    it("clasifica 'Remote - Valencia, Venezuela' como remoto fuera de Europa", () => {
      expect(clasificarUbicacion("Remote - Valencia, Venezuela", perfilReal)).toEqual({
        nivel: "remoto_fuera_de_europa",
        modalidad: "remoto",
        parte: "Remote - Valencia, Venezuela",
      });
    });

    it("en 'Berlin; Villanueva del Trabuco' gana Berlin como europa", () => {
      expect(clasificarUbicacion("Berlin; Villanueva del Trabuco", perfilReal)).toEqual({
        nivel: "europa",
        modalidad: "presencial",
        parte: "Berlin",
      });
    });

    it("en 'New York; Villanueva del Trabuco' gana la parte no reconocida sobre la fuera de Europa", () => {
      expect(clasificarUbicacion("New York; Villanueva del Trabuco", perfilReal)).toEqual({
        nivel: "desconocida",
        modalidad: "presencial",
        parte: "Villanueva del Trabuco",
      });
    });
  });
});
