import { randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { firmarSesion } from "../auth/sesion";
import { autorizar, reiniciarLimitesParaTests } from "./acceso";

const NOMBRE_VARIABLE = "INCIDENCIAS_API_TOKEN";
const INICIO = new Date("2026-12-21T10:00:00.000Z");
const MINUTO_MS = 60_000;
const VENTANA_FALLIDOS_MS = 15 * MINUTO_MS;
const MAX_VALIDOS_POR_MINUTO = 60;
const MAX_FALLIDOS_POR_ORIGEN = 10;
const MAX_FALLIDOS_GLOBAL = 100;

const valorAnterior = process.env[NOMBRE_VARIABLE];
const cookieAnterior = process.env.COOKIE_SECRET;

// Token de prueba generado en cada ejecucion; nunca literal.
function tokenAleatorio(bytes = 32): string {
  return randomBytes(bytes).toString("hex");
}

interface OpcionesPeticion {
  cabeceraAuth?: string;
  origen?: string;
  cookie?: string;
}

function peticion(opciones: OpcionesPeticion = {}): NextRequest {
  const headers = new Headers();
  if (opciones.cabeceraAuth !== undefined) {
    headers.set("authorization", opciones.cabeceraAuth);
  }
  if (opciones.origen !== undefined) {
    headers.set("x-forwarded-for", opciones.origen);
  }
  if (opciones.cookie !== undefined) {
    headers.set("cookie", opciones.cookie);
  }
  return new NextRequest("http://localhost/api/incidencias/pendientes", { headers });
}

function conToken(token: string, origen?: string): NextRequest {
  return peticion({ cabeceraAuth: `Bearer ${token}`, origen });
}

// Origen distinto y determinista para cada indice (IPv4 de prueba).
function origenNumero(indice: number): string {
  return `10.0.0.${indice}`;
}

async function esRechazoSinCuerpo(respuesta: Response | null, status: number): Promise<void> {
  if (respuesta === null) {
    throw new Error("[ERROR] se esperaba un rechazo y la peticion paso");
  }
  expect(respuesta.status).toBe(status);
  expect(await respuesta.text()).toBe("");
}

function esPaso(respuesta: Response | null): void {
  expect(respuesta).toBeNull();
}

function avanzar(ms: number): void {
  vi.setSystemTime(Date.now() + ms);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(INICIO);
  process.env[NOMBRE_VARIABLE] = tokenAleatorio();
  process.env.COOKIE_SECRET = tokenAleatorio();
  reiniciarLimitesParaTests();
});

afterEach(() => {
  vi.useRealTimers();
});

afterAll(() => {
  if (valorAnterior === undefined) {
    delete process.env[NOMBRE_VARIABLE];
  } else {
    process.env[NOMBRE_VARIABLE] = valorAnterior;
  }
  if (cookieAnterior === undefined) {
    delete process.env.COOKIE_SECRET;
  } else {
    process.env.COOKIE_SECRET = cookieAnterior;
  }
  reiniciarLimitesParaTests();
});

describe("autorizar sin token configurado o demasiado corto", () => {
  it("sin INCIDENCIAS_API_TOKEN rechaza con 401 sin cuerpo, aunque la cabecera tenga un valor cualquiera", async () => {
    delete process.env[NOMBRE_VARIABLE];

    await esRechazoSinCuerpo(autorizar(conToken(tokenAleatorio())), 401);
  });

  it("con INCIDENCIAS_API_TOKEN vacio rechaza con 401 aunque la cabecera este vacia", async () => {
    process.env[NOMBRE_VARIABLE] = "";

    await esRechazoSinCuerpo(autorizar(peticion({ cabeceraAuth: "Bearer " })), 401);
  });

  it("un token configurado de menos de 32 caracteres no autentica ni coincidiendo exactamente", async () => {
    const corto = tokenAleatorio(15);
    process.env[NOMBRE_VARIABLE] = corto;

    await esRechazoSinCuerpo(autorizar(conToken(corto)), 401);
  });

  it("un token configurado de exactamente 32 caracteres si autentica", () => {
    const minimo = tokenAleatorio(16);
    process.env[NOMBRE_VARIABLE] = minimo;

    esPaso(autorizar(conToken(minimo)));
  });
});

describe("autorizar: autenticacion por token", () => {
  it("con el token correcto en Authorization: Bearer devuelve null (la peticion sigue)", () => {
    const token = process.env[NOMBRE_VARIABLE] ?? "";

    esPaso(autorizar(conToken(token)));
  });

  it("sin cabecera Authorization rechaza con 401 sin cuerpo", async () => {
    await esRechazoSinCuerpo(autorizar(peticion()), 401);
  });

  it("con un token de la misma longitud pero distinto rechaza con 401", async () => {
    await esRechazoSinCuerpo(autorizar(conToken(tokenAleatorio())), 401);
  });

  it("con un token mas corto que el configurado rechaza con 401 sin lanzar excepcion", async () => {
    const valido = process.env[NOMBRE_VARIABLE] ?? "";

    await esRechazoSinCuerpo(autorizar(conToken(valido.slice(0, valido.length - 1))), 401);
  });

  it("con el token correcto mas un caracter extra rechaza con 401", async () => {
    const valido = process.env[NOMBRE_VARIABLE] ?? "";

    await esRechazoSinCuerpo(autorizar(conToken(`${valido}x`)), 401);
  });

  it("con otro esquema de autorizacion (Basic) rechaza con 401", async () => {
    const valido = process.env[NOMBRE_VARIABLE] ?? "";

    await esRechazoSinCuerpo(autorizar(peticion({ cabeceraAuth: `Basic ${valido}` })), 401);
  });

  it("con Bearer sin token rechaza con 401", async () => {
    await esRechazoSinCuerpo(autorizar(peticion({ cabeceraAuth: "Bearer" })), 401);
  });

  it("una cookie de sesion valida de la web no sirve en la API de incidencias", async () => {
    const secreto = process.env.COOKIE_SECRET ?? "";
    const cookie = `sesion=${firmarSesion(secreto, Date.now(), MINUTO_MS * 60)}`;

    await esRechazoSinCuerpo(autorizar(peticion({ cookie })), 401);
  });
});

describe("autorizar: limite de peticiones con token valido", () => {
  it("permite 60 peticiones validas en el mismo minuto y rechaza la 61 con 429 sin cuerpo", async () => {
    const token = process.env[NOMBRE_VARIABLE] ?? "";
    for (let i = 0; i < MAX_VALIDOS_POR_MINUTO; i++) {
      esPaso(autorizar(conToken(token)));
    }

    await esRechazoSinCuerpo(autorizar(conToken(token)), 429);
  });

  it("vuelve a permitir peticiones validas al pasar la ventana de un minuto", async () => {
    const token = process.env[NOMBRE_VARIABLE] ?? "";
    for (let i = 0; i < MAX_VALIDOS_POR_MINUTO; i++) {
      autorizar(conToken(token));
    }
    await esRechazoSinCuerpo(autorizar(conToken(token)), 429);

    avanzar(MINUTO_MS + 1_000);

    esPaso(autorizar(conToken(token)));
  });

  it("el limite de peticiones validas es global: cambiar de origen no lo evita", async () => {
    const token = process.env[NOMBRE_VARIABLE] ?? "";
    for (let i = 0; i < MAX_VALIDOS_POR_MINUTO; i++) {
      esPaso(autorizar(conToken(token, origenNumero(i))));
    }

    await esRechazoSinCuerpo(autorizar(conToken(token, origenNumero(999))), 429);
  });
});

describe("autorizar: limite de intentos sin token valido", () => {
  it("por origen: 10 fallos pasan a 401 y el undecimo se rechaza con 429 sin cuerpo", async () => {
    const origen = origenNumero(1);
    for (let i = 0; i < MAX_FALLIDOS_POR_ORIGEN; i++) {
      await esRechazoSinCuerpo(autorizar(conToken(tokenAleatorio(), origen)), 401);
    }

    await esRechazoSinCuerpo(autorizar(conToken(tokenAleatorio(), origen)), 429);
  });

  it("un origen bloqueado no afecta a otro origen con fallos", async () => {
    const origen = origenNumero(2);
    for (let i = 0; i < MAX_FALLIDOS_POR_ORIGEN; i++) {
      autorizar(conToken(tokenAleatorio(), origen));
    }
    await esRechazoSinCuerpo(autorizar(conToken(tokenAleatorio(), origen)), 429);

    await esRechazoSinCuerpo(autorizar(conToken(tokenAleatorio(), origenNumero(3))), 401);
  });

  it("el origen es el ultimo valor de x-forwarded-for; los anteriores los controla el cliente", async () => {
    const origenReal = origenNumero(4);
    for (let i = 0; i < MAX_FALLIDOS_POR_ORIGEN; i++) {
      autorizar(peticion({ cabeceraAuth: `Bearer ${tokenAleatorio()}`, origen: `${origenNumero(i + 50)}, ${origenReal}` }));
    }

    await esRechazoSinCuerpo(
      autorizar(peticion({ cabeceraAuth: `Bearer ${tokenAleatorio()}`, origen: `1.2.3.4, ${origenReal}` })),
      429,
    );
  });

  it("sin cabecera x-forwarded-for todas las peticiones comparten el origen y se limitan juntas", async () => {
    for (let i = 0; i < MAX_FALLIDOS_POR_ORIGEN; i++) {
      await esRechazoSinCuerpo(autorizar(peticion({ cabeceraAuth: `Bearer ${tokenAleatorio()}` })), 401);
    }

    await esRechazoSinCuerpo(autorizar(peticion({ cabeceraAuth: `Bearer ${tokenAleatorio()}` })), 429);
  });

  it("las peticiones sin cabecera Authorization cuentan como fallos del origen", async () => {
    const origen = origenNumero(5);
    for (let i = 0; i < MAX_FALLIDOS_POR_ORIGEN; i++) {
      await esRechazoSinCuerpo(autorizar(peticion({ origen })), 401);
    }

    await esRechazoSinCuerpo(autorizar(conToken(tokenAleatorio(), origen)), 429);
  });

  it("tras 15 minutos el origen vuelve a recibir 401 en lugar de 429", async () => {
    const origen = origenNumero(6);
    for (let i = 0; i < MAX_FALLIDOS_POR_ORIGEN; i++) {
      autorizar(conToken(tokenAleatorio(), origen));
    }
    await esRechazoSinCuerpo(autorizar(conToken(tokenAleatorio(), origen)), 429);

    avanzar(VENTANA_FALLIDOS_MS + 1_000);

    await esRechazoSinCuerpo(autorizar(conToken(tokenAleatorio(), origen)), 401);
  });

  it("global: 100 fallos de origenes distintos pasan a 401 y el 101 se rechaza con 429", async () => {
    for (let i = 0; i < MAX_FALLIDOS_GLOBAL; i++) {
      await esRechazoSinCuerpo(autorizar(conToken(tokenAleatorio(), origenNumero(i))), 401);
    }

    await esRechazoSinCuerpo(autorizar(conToken(tokenAleatorio(), origenNumero(200))), 429);
  });

  it("los fallos no bloquean a quien presenta el token valido, ni siquiera con el limite global agotado", () => {
    const token = process.env[NOMBRE_VARIABLE] ?? "";
    for (let i = 0; i < MAX_FALLIDOS_GLOBAL; i++) {
      autorizar(conToken(tokenAleatorio(), origenNumero(i)));
    }

    esPaso(autorizar(conToken(token, origenNumero(200))));
  });

  it("reiniciarLimitesParaTests borra los fallos acumulados", async () => {
    const origen = origenNumero(7);
    for (let i = 0; i < MAX_FALLIDOS_POR_ORIGEN; i++) {
      autorizar(conToken(tokenAleatorio(), origen));
    }
    await esRechazoSinCuerpo(autorizar(conToken(tokenAleatorio(), origen)), 429);

    reiniciarLimitesParaTests();

    await esRechazoSinCuerpo(autorizar(conToken(tokenAleatorio(), origen)), 401);
  });
});
