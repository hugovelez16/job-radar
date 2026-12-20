#!/usr/bin/env node
// Ejecutable falso que imita la salida de `claude -p --output-format json`.
// Solo para tests: no contacta con ningun servicio ni usa credenciales reales.
//
// Modo segun CLAUDE_FALSO_MODO: ok (def.), fuera_rango, sin_structured, no_json,
// is_error, salida_1, lento, rechaza, sin_veredicto, veredicto_invalido,
// sin_resumen, resumen_vacio, resumen_tipo, resumen_largo.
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

const resultadoOk = {
  type: "result",
  subtype: "success",
  is_error: false,
  result: "",
  structured_output: {
    puesto: "prioritario",
    aprendizaje: "alto",
    tipo_empresa: "preferida",
    contrato: "indefinido",
    idioma: "compatible",
    region_contratacion: "compatible",
    huso_horario: "compatible",
    motivos: ["Puesto DevOps", "Remoto en Espana"],
    veredicto: "aceptar",
    motivo_veredicto: "Encaja con el perfil",
    resumen: "Puesto de plataforma en remoto desde Espana, con Kubernetes y Terraform.",
  },
};

const juicioSinVeredicto = {
  puesto: "prioritario",
  aprendizaje: "alto",
  tipo_empresa: "preferida",
  contrato: "indefinido",
  idioma: "compatible",
  region_contratacion: "compatible",
  huso_horario: "compatible",
  motivos: ["Puesto DevOps", "Remoto en Espana"],
  resumen: "Puesto de plataforma en remoto desde Espana, con Kubernetes y Terraform.",
};

// Salida con veredicto pero con el campo resumen alterado o ausente.
const conResumen = (resumen) => ({
  ...resultadoOk.structured_output,
  resumen,
});

switch (modo) {
  case "rechaza":
    responder({
      ...resultadoOk,
      structured_output: {
        ...resultadoOk.structured_output,
        veredicto: "rechazar",
        motivo_veredicto: "Exige ingles nativo",
      },
    });
    break;
  case "sin_veredicto":
    responder({ ...resultadoOk, structured_output: juicioSinVeredicto });
    break;
  case "veredicto_invalido":
    responder({
      ...resultadoOk,
      structured_output: {
        ...juicioSinVeredicto,
        veredicto: "quizas",
        motivo_veredicto: "Dudoso",
      },
    });
    break;
  case "ok":
    responder(resultadoOk);
    break;
  case "sin_resumen": {
    const sinResumen = { ...resultadoOk.structured_output };
    delete sinResumen.resumen;
    responder({ ...resultadoOk, structured_output: sinResumen });
    break;
  }
  case "resumen_vacio":
    responder({ ...resultadoOk, structured_output: conResumen("   ") });
    break;
  case "resumen_tipo":
    responder({ ...resultadoOk, structured_output: conResumen(42) });
    break;
  case "resumen_largo":
    responder({ ...resultadoOk, structured_output: conResumen("x".repeat(601)) });
    break;
  case "fuera_rango":
    responder({
      ...resultadoOk,
      structured_output: { ...resultadoOk.structured_output, puesto: "jefe", motivos: ["Fuera de rango"] },
    });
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
  default:
    process.stderr.write(`Modo desconocido: ${modo}\n`);
    process.exit(2);
}
