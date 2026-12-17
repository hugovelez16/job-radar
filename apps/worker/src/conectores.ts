import type { Conector } from "./run.js";
import { fetchAshby } from "./connectors/ashby.js";
import { fetchGreenhouse } from "./connectors/greenhouse.js";
import { fetchLever } from "./connectors/lever.js";

// Conectores disponibles por ATS. Un ATS sin entrada se registra como "Sin conector" en la pasada.
export const conectores: Partial<Record<string, Conector>> = {
  greenhouse: (slug) => fetchGreenhouse(slug),
  lever: (slug) => fetchLever(slug),
  ashby: (slug) => fetchAshby(slug),
};
