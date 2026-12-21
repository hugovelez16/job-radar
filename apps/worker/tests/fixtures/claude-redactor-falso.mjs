#!/usr/bin/env node
// Ejecutable falso que imita `claude -p --output-format json` para el redactor de cartas.
// Solo para tests: no contacta con ningun servicio ni usa credenciales reales.
//
// Modo segun CLAUDE_FALSO_MODO: ok (def.), asunto_salto, asunto_control, asunto_formato,
// cuerpo_formato, asunto_vacio,
// asunto_largo, cuerpo_vacio, cuerpo_largo, cuerpo_limite, campo_extra, sin_structured,
// no_json, is_error, salida_1, lento, destinatario_inventado, con_usage, con_usage_error,
// salida_invalida_con_usage.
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

function sobre(salida) {
  return { type: "result", subtype: "success", is_error: false, result: "", structured_output: salida };
}

const carta = {
  asunto: "Candidatura: Platform Engineer",
  cuerpo: "Hola,\n\nMe interesa el puesto de Platform Engineer. Adjunto mi CV.\n\nUn saludo.",
};

// Uso de tokens del sobre: entrada 1200 + 300 + 500 = 2000; salida 250. Coste 0.0123 USD.
const usoFalso = {
  input_tokens: 1200,
  cache_creation_input_tokens: 300,
  cache_read_input_tokens: 500,
  output_tokens: 250,
};

switch (modo) {
  case "ok":
    responder(sobre(carta));
    break;
  case "asunto_salto":
    responder(sobre({ ...carta, asunto: "Candidatura\nBcc: otra@acme-ejemplo.test" }));
    break;
  case "asunto_control":
    responder(sobre({ ...carta, asunto: "Candidatura\u0007 Platform" }));
    break;
  case "asunto_formato":
    responder(sobre({ ...carta, asunto: "Candidatura\u202Eexe.pdf" }));
    break;
  case "cuerpo_formato":
    responder(sobre({ ...carta, cuerpo: `${carta.cuerpo}\u200B` }));
    break;
  case "asunto_vacio":
    responder(sobre({ ...carta, asunto: "" }));
    break;
  case "asunto_largo":
    responder(sobre({ ...carta, asunto: "a".repeat(151) }));
    break;
  case "cuerpo_vacio":
    responder(sobre({ ...carta, cuerpo: "" }));
    break;
  case "cuerpo_largo":
    responder(sobre({ ...carta, cuerpo: "x".repeat(3001) }));
    break;
  case "cuerpo_limite":
    responder(sobre({ ...carta, cuerpo: "x".repeat(3000) }));
    break;
  case "campo_extra":
    responder(sobre({ ...carta, destinatario: "otra@acme-ejemplo.test" }));
    break;
  case "destinatario_inventado":
    responder(sobre({ ...carta, cuerpo: `${carta.cuerpo}\nEscribeme a otra@acme-ejemplo.test` }));
    break;
  case "sin_structured":
    responder({ type: "result", subtype: "success", is_error: false, result: "" });
    break;
  case "no_json":
    process.stdout.write("esto no es json\n");
    process.exit(0);
    break;
  case "is_error":
    responder({ type: "result", subtype: "success", is_error: true, result: "Credit balance is too low" });
    break;
  case "salida_1":
    process.stderr.write(
      `Error de autenticacion con el token ${process.env.CLAUDE_CODE_OAUTH_TOKEN}\n`,
    );
    process.exit(1);
    break;
  case "lento":
    setTimeout(() => responder(sobre(carta)), 10_000);
    break;
  case "lento_con_usage":
    // Escribe el sobre con usage y no termina: el tiempo de espera lo corta con la salida ya recibida.
    process.stdout.write(`${JSON.stringify({ ...sobre(carta), usage: usoFalso, total_cost_usd: 0.0123 })}\n`);
    setTimeout(() => process.exit(0), 10_000);
    break;
  case "salida_1_con_usage":
    // Escribe el sobre con usage y termina con codigo 1.
    process.stdout.write(`${JSON.stringify({ ...sobre(carta), usage: usoFalso, total_cost_usd: 0.0123 })}\n`);
    process.exit(1);
    break;
  case "con_usage":
    responder({ ...sobre(carta), usage: usoFalso, total_cost_usd: 0.0123 });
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
  case "salida_invalida_con_usage":
    responder({ ...sobre({ ...carta, asunto: "" }), usage: usoFalso, total_cost_usd: 0.0123 });
    break;
  default:
    process.stderr.write(`Modo desconocido: ${modo}\n`);
    process.exit(2);
}
