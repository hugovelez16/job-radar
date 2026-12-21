import type { Conector } from "./run.js";
import { fetchAshby } from "./connectors/ashby.js";
import { fetchGreenhouse } from "./connectors/greenhouse.js";
import { fetchLever } from "./connectors/lever.js";
import { fetchWorkdayConOmitidas } from "./connectors/workday.js";
import { fetchSuccessFactorsConOmitidas } from "./connectors/successfactors.js";
import { fetchSmartRecruitersConOmitidas } from "./connectors/smartrecruiters.js";
import { fetchTeamtailor } from "./connectors/teamtailor.js";
import { fetchOracleHcmConOmitidas } from "./connectors/oracle-hcm.js";
import { fetchFactorialConOmitidas } from "./connectors/factorial.js";

// Conectores disponibles por ATS. Un ATS sin entrada se registra como "Sin conector" en la pasada.
export const conectores: Partial<Record<string, Conector>> = {
  greenhouse: (slug) => fetchGreenhouse(slug),
  lever: (slug) => fetchLever(slug),
  ashby: (slug) => fetchAshby(slug),
  workday: (slug) => fetchWorkdayConOmitidas(slug),
  successfactors: (slug) => fetchSuccessFactorsConOmitidas(slug),
  smartrecruiters: (slug) => fetchSmartRecruitersConOmitidas(slug),
  teamtailor: (slug) => fetchTeamtailor(slug),
  oraclehcm: (slug) => fetchOracleHcmConOmitidas(slug),
  factorial: (slug) => fetchFactorialConOmitidas(slug),
};
