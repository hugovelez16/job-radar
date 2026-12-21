#!/usr/bin/env node
// Ejecutable falso que imita la salida de `claude -p --output-format json`.
// Solo para tests: no contacta con ningun servicio ni usa credenciales reales.
//
// Modo segun CLAUDE_FALSO_MODO: ok (def.), fuera_rango, sin_structured, no_json,
// is_error, salida_1, lento, rechaza, sin_veredicto, veredicto_invalido,
// sin_resumen, resumen_vacio, resumen_tipo, resumen_largo, campo_extra,
// sueldo_invertido, sueldo_sin_moneda, contrato_en_valoracion, evidencia_inventada, getafe,
// experiencia_seis, nivel_senior, nivel_fuera_de_enum, nivel_ausente.
// Modos del cribado previo: cribado_mixto (descarta los titulos con "Cajero"), cribado_todo_falso,
// cribado_invalido, cribado_id_inventado, cribado_id_repetido, cribado_elemento_invalido.
// Si CLAUDE_FALSO_REGISTRO existe, escribe en esa ruta { argv, stdin, envKeys }.

import { writeFileSync } from "node:fs";

const argv = process.argv.slice(2);
const chunks = [];
for await (const chunk of process.stdin) {
  chunks.push(chunk);
}
const stdin = Buffer.concat(chunks).toString("utf8");

const rutaRegistro = process.env.CLAUDE_FALSO_REGISTRO;
if (rutaRegistro) {
  writeFileSync(
    rutaRegistro,
    JSON.stringify({ argv, stdin, envKeys: Object.keys(process.env) }),
    "utf8",
  );
}

const modo = process.env.CLAUDE_FALSO_MODO ?? "ok";

function responder(objeto) {
  process.stdout.write(`${JSON.stringify(objeto)}\n`);
  process.exit(0);
}

if (!process.env.CLAUDE_CODE_OAUTH_TOKEN) {
  responder({ type: "result", is_error: true, result: "Not logged in" });
}

// Datos extraidos de una oferta remota en Espana sin sueldo ni experiencia.
const datosOk = {
  zona_ubicacion: "remoto_espana",
  ubicacion_normalizada: "Espana (remoto)",
  modalidad: "remoto",
  sueldo_min: null,
  sueldo_max: null,
  sueldo_moneda: null,
  sueldo_periodo: null,
  experiencia_anos_min: null,
  experiencia_anos_max: null,
  nivel_puesto: "desconocido",
  idiomas_exigidos: [],
  contrato: "indefinido",
  requisitos_obligatorios: ["Kubernetes", "Terraform"],
  requisitos_deseables: [],
  evidencias: {
    ubicacion: "Remote - Spain",
    modalidad: null,
    sueldo: null,
    experiencia: null,
    nivel_puesto: null,
    idiomas: null,
    contrato: null,
    requisitos: null,
  },
};

// Valoracion del juicio y el veredicto, el motivo y el resumen del modelo.
const valoracionOk = {
  puesto: "prioritario",
  aprendizaje: "alto",
  tipo_empresa: "preferida",
  region_contratacion: "compatible",
  huso_horario: "compatible",
  motivos: ["Puesto DevOps", "Remoto en Espana"],
  veredicto: "aceptar",
  motivo_veredicto: "Encaja con el perfil",
  resumen: "Puesto de plataforma en remoto desde Espana, con Kubernetes y Terraform.",
};

const resultadoOk = {
  type: "result",
  subtype: "success",
  is_error: false,
  result: "",
  structured_output: {
    datos_extraidos: datosOk,
    valoracion: valoracionOk,
  },
};

// Copia de la salida ok con cambios en datos_extraidos y/o en valoracion.
function variante({ datos = {}, valoracion = {} } = {}) {
  return {
    ...resultadoOk,
    structured_output: {
      datos_extraidos: { ...datosOk, ...datos },
      valoracion: { ...valoracionOk, ...valoracion },
    },
  };
}

// Copia de valoracion sin las claves indicadas (null para quitar la clave).
function sinClaves(objeto, claves) {
  return Object.fromEntries(Object.entries(objeto).filter(([clave]) => !claves.includes(clave)));
}

// Ids del lote del cribado previo: el JSON entre las etiquetas de ofertas no confiables.
function ofertasDelCribado() {
  const inicio = stdin.indexOf("<ofertas_cribado_no_confiables>");
  const fin = stdin.indexOf("</ofertas_cribado_no_confiables>");
  if (inicio === -1 || fin === -1) {
    return [];
  }
  return JSON.parse(stdin.slice(inicio + "<ofertas_cribado_no_confiables>".length, fin));
}

// Uso de tokens del sobre: input 1200 + cache_creation 300 + cache_read 500 y output 250.
const usoFalso = {
  input_tokens: 1200,
  cache_creation_input_tokens: 300,
  cache_read_input_tokens: 500,
  output_tokens: 250,
};

function cribado(resultados, extra = {}) {
  responder({
    type: "result",
    subtype: "success",
    is_error: false,
    result: "",
    structured_output: { resultados },
    ...extra,
  });
}

switch (modo) {
  case "cribado_mixto":
    cribado(ofertasDelCribado().map((o) => ({ id: o.id, relevante: !o.titulo.includes("Cajero") })));
    break;
  case "cribado_todo_falso":
    cribado(ofertasDelCribado().map((o) => ({ id: o.id, relevante: false })));
    break;
  case "cribado_invalido":
    responder({
      type: "result",
      subtype: "success",
      is_error: false,
      result: "",
      structured_output: { resultados: "no es una lista" },
    });
    break;
  case "cribado_id_inventado":
    cribado([
      ...ofertasDelCribado().map((o) => ({ id: o.id, relevante: false })),
      { id: 999999, relevante: false },
    ]);
    break;
  case "cribado_id_repetido": {
    const [primera, ...resto] = ofertasDelCribado();
    cribado([
      { id: primera.id, relevante: false },
      { id: primera.id, relevante: false },
      ...resto.map((o) => ({ id: o.id, relevante: false })),
    ]);
    break;
  }
  case "cribado_elemento_invalido": {
    const [primera, ...resto] = ofertasDelCribado();
    cribado([
      { id: primera.id, relevante: "no" },
      ...resto.map((o) => ({ id: o.id, relevante: false })),
    ]);
    break;
  }
  case "cribado_mixto_con_usage":
    cribado(
      ofertasDelCribado().map((o) => ({ id: o.id, relevante: !o.titulo.includes("Cajero") })),
      { usage: usoFalso, total_cost_usd: 0.0123 },
    );
    break;
  case "cribado_invalido_con_usage":
    cribado("no es una lista", { usage: usoFalso, total_cost_usd: 0.0123 });
    break;
  case "con_usage":
    responder({ ...resultadoOk, usage: usoFalso, total_cost_usd: 0.0123 });
    break;
  case "con_usage_sin_coste":
    responder({ ...resultadoOk, usage: usoFalso });
    break;
  case "con_usage_invalido":
    responder({ ...resultadoOk, usage: { ...usoFalso, input_tokens: "mil" }, total_cost_usd: 0.0123 });
    break;
  case "con_usage_error":
    responder({
      type: "result",
      subtype: "success",
      is_error: true,
      result: "Credit balance is too low",
      usage: usoFalso,
      total_cost_usd: 0.0123,
    });
    break;
  case "rechaza":
    responder(
      variante({ valoracion: { veredicto: "rechazar", motivo_veredicto: "Exige ingles nativo" } }),
    );
    break;
  case "sin_veredicto":
    responder({
      ...resultadoOk,
      structured_output: {
        datos_extraidos: datosOk,
        valoracion: sinClaves(valoracionOk, ["veredicto", "motivo_veredicto"]),
      },
    });
    break;
  case "veredicto_invalido":
    responder(variante({ valoracion: { veredicto: "quizas", motivo_veredicto: "Dudoso" } }));
    break;
  case "ok":
    responder(resultadoOk);
    break;
  case "sin_resumen":
    responder({
      ...resultadoOk,
      structured_output: {
        datos_extraidos: datosOk,
        valoracion: sinClaves(valoracionOk, ["resumen"]),
      },
    });
    break;
  case "resumen_vacio":
    responder(variante({ valoracion: { resumen: "   " } }));
    break;
  case "resumen_tipo":
    responder(variante({ valoracion: { resumen: 42 } }));
    break;
  case "resumen_largo":
    responder(variante({ valoracion: { resumen: "x".repeat(601) } }));
    break;
  case "fuera_rango":
    responder(variante({ valoracion: { puesto: "jefe", motivos: ["Fuera de rango"] } }));
    break;
  case "contrato_en_valoracion":
    // El contrato vive en datos_extraidos: dentro de valoracion es una clave extra.
    responder(variante({ valoracion: { contrato: "indefinido" } }));
    break;
  case "campo_extra":
    responder(variante({ datos: { secreto_extra: "valor-que-no-debe-aparecer" } }));
    break;
  case "sueldo_invertido":
    responder(
      variante({
        datos: { sueldo_min: 40000, sueldo_max: 30000, sueldo_moneda: "EUR", sueldo_periodo: "ano" },
      }),
    );
    break;
  case "sueldo_sin_moneda":
    responder(variante({ datos: { sueldo_min: 28000, sueldo_max: 30000, sueldo_periodo: "ano" } }));
    break;
  case "evidencia_inventada":
    responder(
      variante({
        datos: {
          evidencias: { ...datosOk.evidencias, requisitos: "Experiencia con COBOL en mainframes" },
        },
      }),
    );
    break;
  case "experiencia_seis":
    responder(variante({ datos: { experiencia_anos_min: 6 } }));
    break;
  case "nivel_senior":
    responder(variante({ datos: { nivel_puesto: "senior" } }));
    break;
  case "nivel_fuera_de_enum":
    responder(variante({ datos: { nivel_puesto: "trainee" } }));
    break;
  case "nivel_ausente":
    responder({
      ...resultadoOk,
      structured_output: {
        datos_extraidos: {
          ...sinClaves(datosOk, ["nivel_puesto"]),
          evidencias: sinClaves(datosOk.evidencias, ["nivel_puesto"]),
        },
        valoracion: valoracionOk,
      },
    });
    break;
  case "getafe":
    responder(
      variante({
        datos: {
          zona_ubicacion: "espana",
          ubicacion_normalizada: "Getafe, Madrid",
          modalidad: "presencial",
          evidencias: { ...datosOk.evidencias, ubicacion: "Getafe" },
        },
      }),
    );
    break;
  case "sin_structured":
    responder({ type: "result", subtype: "success", is_error: false, result: "" });
    break;
  case "no_json":
    process.stdout.write("esto no es json\n");
    process.exit(0);
    break;
  case "is_error":
    responder({
      type: "result",
      subtype: "success",
      is_error: true,
      result: "Credit balance is too low",
    });
    break;
  case "salida_1":
    process.stderr.write(
      `Error de autenticacion con el token ${process.env.CLAUDE_CODE_OAUTH_TOKEN}\n`,
    );
    process.exit(1);
    break;
  case "lento":
    setTimeout(() => responder(resultadoOk), 10_000);
    break;
  case "lento_con_usage":
    // Escribe el sobre con usage y no termina: el tiempo de espera lo corta con la salida ya recibida.
    process.stdout.write(`${JSON.stringify({ ...resultadoOk, usage: usoFalso, total_cost_usd: 0.0123 })}\n`);
    setTimeout(() => process.exit(0), 10_000);
    break;
  case "salida_1_con_usage":
    // Escribe el sobre con usage y termina con codigo 1.
    process.stdout.write(`${JSON.stringify({ ...resultadoOk, usage: usoFalso, total_cost_usd: 0.0123 })}\n`);
    process.exit(1);
    break;
  default:
    process.stderr.write(`Modo desconocido: ${modo}\n`);
    process.exit(2);
}
