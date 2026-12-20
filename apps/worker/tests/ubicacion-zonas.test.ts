import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import { cargarPerfil } from "../src/scoring/perfil.js";
import { clasificarUbicacion } from "../src/scoring/ubicacion.js";

const perfil = cargarPerfil(fileURLToPath(new URL("../../../config/perfil.yaml", import.meta.url)));

describe("clasificarUbicacion por zonas geograficas", () => {
  it.each([
    "Armilla",
    "Maracena, Granada",
    "Atarfe",
    "Churriana de la Vega",
    "Las Gabias",
    "Albolote",
    "Peligros",
    "Ogijares",
    "Cullar Vega",
    "La Zubia",
  ])("'%s' es nivel granada", (texto) => {
    expect(clasificarUbicacion(texto, perfil).nivel).toBe("granada");
  });

  it.each([
    "Dos Hermanas",
    "Roquetas de Mar",
    "Fuengirola",
    "Benalmadena",
    "Estepona",
    "Algeciras",
    "Almeria",
    "Churriana",
    "Torremolinos",
    "Vélez-Málaga",
    "El Puerto de Santa Maria",
    "Chiclana de la Frontera",
    "Mijas",
    "Nerja",
    "Linares",
    "Ubeda",
    "Baeza",
    "Sanlucar de Barrameda",
    "La Linea de la Concepcion",
    "Alcala de Guadaira",
    "Utrera",
    "El Ejido",
    "Lepe",
    "Isla Cristina",
    "Roquetas",
  ])("'%s' es nivel andalucia", (texto) => {
    expect(clasificarUbicacion(texto, perfil).nivel).toBe("andalucia");
  });

  it.each([
    "Getafe",
    "Alcobendas",
    "Leganes",
    "Mostoles",
    "Alcala de Henares",
    "Fuenlabrada",
    "Pozuelo de Alarcon",
    "Las Rozas",
    "Tres Cantos",
    "San Sebastian de los Reyes",
    "Torrejon de Ardoz",
    "Alcorcon",
    "Parla",
    "Rivas-Vaciamadrid",
    "Majadahonda",
    "Boadilla del Monte",
    "L'Hospitalet de Llobregat",
    "Sant Cugat del Valles",
    "Badalona",
    "Terrassa",
    "Sabadell",
    "Cornella de Llobregat",
    "Toledo",
    "Albacete",
    "Badajoz",
    "Caceres",
    "Castellon",
    "Ciudad Real",
    "Cuenca",
    "Girona",
    "Guadalajara",
    "Huesca",
    "Logrono",
    "Lugo",
    "Ourense",
    "Palencia",
    "Pontevedra",
    "Segovia",
    "Soria",
    "Tarragona",
    "Teruel",
    "Zamora",
    "Avila",
    "Lleida",
    "Santa Cruz de Tenerife",
    "Elche",
    "Castilla y Leon",
    "Castilla-La Mancha",
    "Comunidad Valenciana",
    "La Rioja",
    "Comunidad de Madrid",
    "Ceuta",
    "Melilla",
    "Mallorca",
    "Menorca",
    "Ibiza",
    "Coslada",
    "Aranjuez",
    "Valdemoro",
    "Pinto",
    "Arganda del Rey",
    "Mataro",
    "Granollers",
    "Castelldefels",
    "Cartagena",
    "Lorca",
    "Merida",
    "Torrevieja",
    "Benidorm",
    "Gandia",
    "Getxo",
    "Irun",
    "Santiago de Compostela",
    "Region de Murcia",
    "San Fernando de Henares",
    "Villaviciosa de Odon",
    "Collado Villalba",
    "Sant Boi de Llobregat",
    "Viladecans",
    "Cerdanyola del Valles",
    "Esplugues de Llobregat",
    "Gerona",
    "Orense",
    "Lerida",
    "Talavera de la Reina",
    "Paterna",
    "Sagunto",
    "Reus",
    "Manresa",
    "Ferrol",
    "Vilanova i la Geltru",
    "Barakaldo",
    "Eibar",
    "Comunitat Valenciana",
    "Valencian Community",
    "Castilla la Mancha",
    "Principado de Asturias",
    "Islas Baleares",
    "Islas Canarias",
  ])("'%s' es nivel espana", (texto) => {
    expect(clasificarUbicacion(texto, perfil).nivel).toBe("espana");
  });

  it.each([
    "Getafe, Comunidad de Madrid",
    "Getafe (Madrid)",
    "Mostoles (Madrid), Spain",
    "Sabadell, Barcelona",
  ])("forma compuesta '%s' es nivel espana", (texto) => {
    expect(clasificarUbicacion(texto, perfil).nivel).toBe("espana");
  });

  it.each(["Getafe - Remoto"])("'%s' es nivel remoto_espana", (texto) => {
    expect(clasificarUbicacion(texto, perfil).nivel).toBe("remoto_espana");
  });

  it.each([
    "Cordoba, Argentina",
    "Guadalajara, Mexico",
    "Cartagena, Colombia",
    "Merida, Yucatan",
    "Guadalajara, Jalisco",
    "Toledo, Ohio",
  ])("regresion: '%s' es fuera_de_europa", (texto) => {
    expect(clasificarUbicacion(texto, perfil).nivel).toBe("fuera_de_europa");
  });

  it.each(["Springfield", "Kleinstadt"])("regresion: '%s' es desconocida", (texto) => {
    expect(clasificarUbicacion(texto, perfil).nivel).toBe("desconocida");
  });
});
