import type { Conector } from "./run.js";
import { fetchGreenhouse } from "./connectors/greenhouse.js";

// Conectores disponibles por ATS. Un ATS sin entrada se registra como "Sin conector" en la pasada.
export const conectores: Partial<Record<string, Conector>> = {
  greenhouse: (slug) => fetchGreenhouse(slug),
};
