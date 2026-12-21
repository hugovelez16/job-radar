import type { ResumenConsumo } from "@job-radar/db";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ConsumoDia } from "./consumo-dia";

function resumenVacio(): ResumenConsumo {
  const sinLlamadas = { llamadas: 0, tokensEntrada: 0, tokensSalida: 0 };
  return {
    llamadas: 0,
    tokensEntrada: 0,
    tokensSalida: 0,
    tokensTotales: 0,
    porFinalidad: {
      extraccion: { ...sinLlamadas },
      cribado: { ...sinLlamadas },
      asistente: { ...sinLlamadas },
      limpieza: { ...sinLlamadas },
      redaccion: { ...sinLlamadas },
    },
  };
}

function resumenDePrueba(): ResumenConsumo {
  return {
    llamadas: 12,
    tokensEntrada: 1_234_567,
    tokensSalida: 89_012,
    tokensTotales: 1_323_579,
    porFinalidad: {
      extraccion: { llamadas: 2, tokensEntrada: 500_000, tokensSalida: 20_000 },
      cribado: { llamadas: 7, tokensEntrada: 600_000, tokensSalida: 40_000 },
      asistente: { llamadas: 3, tokensEntrada: 134_567, tokensSalida: 29_012 },
      limpieza: { llamadas: 0, tokensEntrada: 0, tokensSalida: 0 },
      redaccion: { llamadas: 4, tokensEntrada: 8_000, tokensSalida: 1_000 },
    },
  };
}

describe("ConsumoDia", () => {
  it("muestra el titulo con el dia UTC y los totales con formato es-ES", () => {
    const html = renderToStaticMarkup(<ConsumoDia resumen={resumenDePrueba()} />);

    expect(html).toContain("Consumo de Claude hoy (dia UTC)");
    expect(html).toMatch(/Llamadas<\/dt><dd[^>]*>12<\/dd>/);
    expect(html).toMatch(/Tokens de entrada<\/dt><dd[^>]*>1\.234\.567<\/dd>/);
    expect(html).toMatch(/Tokens de salida<\/dt><dd[^>]*>89\.012<\/dd>/);
    expect(html).toMatch(/Tokens totales<\/dt><dd[^>]*>1\.323\.579<\/dd>/);
  });

  it("pinta una fila por finalidad con sus llamadas y tokens", () => {
    const html = renderToStaticMarkup(<ConsumoDia resumen={resumenDePrueba()} />);

    expect(html.match(/<tbody>[\s\S]*<\/tbody>/)?.[0].match(/<tr\b/g) ?? []).toHaveLength(5);
    expect(html).toMatch(/<th scope="row">Extraccion<\/th><td>2<\/td><td>500\.000<\/td><td>20\.000<\/td>/);
    expect(html).toMatch(/<th scope="row">Cribado<\/th><td>7<\/td><td>600\.000<\/td><td>40\.000<\/td>/);
    expect(html).toMatch(/<th scope="row">Asistente<\/th><td>3<\/td><td>134\.567<\/td><td>29\.012<\/td>/);
    expect(html).toMatch(/<th scope="row">Limpieza<\/th><td>0<\/td><td>0<\/td><td>0<\/td>/);
    expect(html).toMatch(/<th scope="row">Redaccion<\/th><td>4<\/td><td>8000<\/td><td>1000<\/td>/);
  });

  it("en estado vacio muestra ceros en los totales y en las cinco finalidades", () => {
    const html = renderToStaticMarkup(<ConsumoDia resumen={resumenVacio()} />);

    expect(html).toMatch(/Llamadas<\/dt><dd[^>]*>0<\/dd>/);
    expect(html).toMatch(/Tokens totales<\/dt><dd[^>]*>0<\/dd>/);
    expect(html.match(/<tbody>[\s\S]*<\/tbody>/)?.[0].match(/<tr\b/g) ?? []).toHaveLength(5);
    expect(html.match(/<td>0<\/td>/g) ?? []).toHaveLength(15);
  });
});
