import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import { cargarPerfil } from "../src/scoring/perfil.js";
import { clasificarUbicacion } from "../src/scoring/ubicacion.js";

const perfil = cargarPerfil(fileURLToPath(new URL("../../../config/perfil.yaml", import.meta.url)));

describe("clasificarUbicacion con la deteccion compartida de modalidad", () => {
  it("una negacion de remoto es presencial", () => {
    expect(clasificarUbicacion("Madrid, no remoto", perfil).modalidad).toBe("presencial");
  });

  it("'remote control' no cuenta como remoto", () => {
    expect(clasificarUbicacion("Remote control lab, Madrid", perfil).modalidad).toBe("presencial");
  });
});
