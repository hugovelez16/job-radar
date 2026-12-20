import type { DatosExtraidos } from "../../src/scoring/extraccion.js";
import type { JuicioOferta } from "../../src/scoring/prompt.js";

// Datos extraidos con todas las claves a null o listas vacias: lo que devuelve el modelo
// cuando la oferta no dice nada sobre un campo.
export function datosVacios(): DatosExtraidos {
  return {
    zona_ubicacion: null,
    ubicacion_normalizada: null,
    modalidad: null,
    sueldo_min: null,
    sueldo_max: null,
    sueldo_moneda: null,
    sueldo_periodo: null,
    experiencia_anos_min: null,
    experiencia_anos_max: null,
    nivel_puesto: "desconocido",
    idiomas_exigidos: [],
    contrato: null,
    requisitos_obligatorios: [],
    requisitos_deseables: [],
    evidencias: {
      ubicacion: null,
      modalidad: null,
      sueldo: null,
      experiencia: null,
      nivel_puesto: null,
      idiomas: null,
      contrato: null,
      requisitos: null,
    },
  };
}

export function datosDe(overrides: Partial<DatosExtraidos> = {}): DatosExtraidos {
  return { ...datosVacios(), ...overrides };
}

// Valoracion sin motivos: la forma que recibe calcularPuntuacion.
export function juicioDe(overrides: Partial<JuicioOferta> = {}): JuicioOferta {
  return {
    puesto: "prioritario",
    aprendizaje: "alto",
    tipo_empresa: "preferida",
    region_contratacion: "compatible",
    huso_horario: "compatible",
    ...overrides,
  };
}
