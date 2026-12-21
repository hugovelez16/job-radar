import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  insertarEmpresa,
  insertarOferta,
  openTestDb,
  truncateTables,
  type Db,
  type TestDb,
} from "../../tests/helpers";
import { ejecuciones, estadosOferta, puntuaciones } from "../schema";
import {
  clasificarErrorEjecucion,
  contarEjecuciones,
  LIMITE_EJECUCIONES_POR_DEFECTO,
  listarEjecuciones,
  MAX_LONGITUD_MENSAJE_ERROR,
  obtenerDetalleEjecucion,
  sanearMensajeErrorEjecucion,
} from "./ejecuciones";

describe("clasificarErrorEjecucion", () => {
  it("clasifica los errores conocidos en codigos cerrados sin conservar el mensaje crudo", () => {
    expect(
      clasificarErrorEjecucion({
        empresaId: 3,
        mensaje: 'Sin conector para ats "workable"',
      }),
    ).toEqual({ codigo: "sin_conector", esAviso: false });

    expect(
      clasificarErrorEjecucion({
        empresaId: 3,
        mensaje: "[WARNING] Sin ofertas desde hace 5 dias",
      }),
    ).toEqual({ codigo: "sin_ofertas", esAviso: true });

    expect(
      clasificarErrorEjecucion({
        empresaId: 0,
        mensaje: "[WARNING] Tope diario de claude -p alcanzado: 4 ofertas sin puntuar",
      }),
    ).toEqual({ codigo: "tope_diario", esAviso: true });

    expect(
      clasificarErrorEjecucion({
        empresaId: 3,
        mensaje: "Oferta 12 sin puntuar: stderr con ruta /app/secretos",
      }),
    ).toEqual({ codigo: "error_puntuacion", esAviso: true });

    expect(
      clasificarErrorEjecucion({
        empresaId: 3,
        mensaje: "Error HTTP 500 en https://interno.local/token=secreto",
      }),
    ).toEqual({ codigo: "error_conector", esAviso: false });

    expect(
      clasificarErrorEjecucion({
        empresaId: 0,
        mensaje: "ECONNREFUSED 127.0.0.1:5432 password=oculto",
      }),
    ).toEqual({ codigo: "error_general", esAviso: false });
  });
});

describe("sanearMensajeErrorEjecucion", () => {
  it("conserva mensajes operativos normales sin alterar su contenido util", () => {
    expect(sanearMensajeErrorEjecucion('Sin conector para ats "workable"')).toBe(
      'Sin conector para ats "workable"',
    );
    expect(sanearMensajeErrorEjecucion("[WARNING] Sin ofertas desde hace 5 dias")).toBe(
      "[WARNING] Sin ofertas desde hace 5 dias",
    );
    expect(
      sanearMensajeErrorEjecucion(
        "[WARNING] Tope diario de claude -p alcanzado: 4 ofertas sin puntuar",
      ),
    ).toBe("[WARNING] Tope diario de claude -p alcanzado: 4 ofertas sin puntuar");
    expect(
      sanearMensajeErrorEjecucion(
        "Workday: HTTP 502 en https://ag.wd3.myworkdayjobs.com/wday/cxs/ag/Airbus/jobs",
      ),
    ).toBe("Workday: HTTP 502 en https://ag.wd3.myworkdayjobs.com/wday/cxs/ag/Airbus/jobs");
  });

  it("redacta credenciales en URLs, tokens, cabeceras, parametros y claves privadas", () => {
    const claveDb = randomBytes(12).toString("hex");
    const tokenTg = `${Math.floor(100000 + randomBytes(2).readUInt16BE(0))}:${randomBytes(16).toString("base64url")}`;
    const tokenSk = `sk-ant-${randomBytes(16).toString("hex")}`;
    const tokenGh = `ghp_${randomBytes(16).toString("hex")}`;
    const tokenBearer = randomBytes(18).toString("base64url");
    const cookieVal = randomBytes(12).toString("hex");
    const apiKeyVal = randomBytes(12).toString("hex");
    const smtpPass = randomBytes(12).toString("base64url");

    const urlDb = sanearMensajeErrorEjecucion(
      `Fallo al conectar a postgresql://radar:${claveDb}@db:5432/job_radar`,
    );
    expect(urlDb).toBe("Fallo al conectar a postgresql://***@db:5432/job_radar");
    expect(urlDb).not.toContain(claveDb);

    const msgTg = sanearMensajeErrorEjecucion(
      `Error HTTP https://api.telegram.org/bot${tokenTg}/sendMessage`,
    );
    expect(msgTg).toBe("Error HTTP https://api.telegram.org/bot***/sendMessage");
    expect(msgTg).not.toContain(tokenTg);

    const msgPrefijos = sanearMensajeErrorEjecucion(
      `Tokens invalidos ${tokenSk} y ${tokenGh}`,
    );
    expect(msgPrefijos).toBe("Tokens invalidos *** y ***");
    expect(msgPrefijos).not.toContain(tokenSk);
    expect(msgPrefijos).not.toContain(tokenGh);

    const msgCabeceras = sanearMensajeErrorEjecucion(
      `Authorization: Bearer ${tokenBearer} | Cookie: session=${cookieVal}; path=/ | X-Api-Key: ${apiKeyVal} | Bearer ${tokenBearer}`,
    );
    expect(msgCabeceras).not.toContain(tokenBearer);
    expect(msgCabeceras).not.toContain(cookieVal);
    expect(msgCabeceras).not.toContain(apiKeyVal);
    expect(msgCabeceras).toContain("***");

    const msgParams = sanearMensajeErrorEjecucion(
      `Fallo url?token=${tokenBearer}&password=${claveDb}&secret=${apiKeyVal} {"api_key":"${apiKeyVal}","smtp_pass":"${smtpPass}"}`,
    );
    expect(msgParams).not.toContain(tokenBearer);
    expect(msgParams).not.toContain(claveDb);
    expect(msgParams).not.toContain(apiKeyVal);
    expect(msgParams).not.toContain(smtpPass);

    const msgPem = sanearMensajeErrorEjecucion(
      `Error TLS -----BEGIN RSA PRIVATE KEY-----\n${randomBytes(24).toString("base64")}\n-----END RSA PRIVATE KEY----- fin`,
    );
    expect(msgPem).toBe("Error TLS [clave privada redactada] fin");
  });

  it("elimina trazas de pila, colapsa espacios, maneja vacios y trunca mensajes largos", () => {
    const conTraza =
      "Error inesperado\n    at ejecutarPasada (/srv/app/run.ts:42:10)\n    at async main (/srv/app/index.ts:12:3)";
    expect(sanearMensajeErrorEjecucion(conTraza)).toBe("Error inesperado");

    expect(sanearMensajeErrorEjecucion("   \n\t\x00  ")).toBe("Sin detalle del error");

    const largo = "A".repeat(MAX_LONGITUD_MENSAJE_ERROR + 50);
    const saneado = sanearMensajeErrorEjecucion(largo);
    expect(saneado.length).toBe(MAX_LONGITUD_MENSAJE_ERROR);
    expect(saneado.endsWith("...")).toBe(true);
  });
});

describe("obtenerDetalleEjecucion validacion", () => {
  it("devuelve null para ids no validos sin consultar la base de datos", async () => {
    const dbFalsa = {} as Db;
    expect(await obtenerDetalleEjecucion(dbFalsa, 0)).toBeNull();
    expect(await obtenerDetalleEjecucion(dbFalsa, -5)).toBeNull();
    expect(await obtenerDetalleEjecucion(dbFalsa, 1.5)).toBeNull();
    expect(await obtenerDetalleEjecucion(dbFalsa, Number.NaN)).toBeNull();
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("consultas de ejecuciones", () => {
  let base: TestDb;
  let db: Db;

  beforeAll(async () => {
    base = await openTestDb();
    db = base.db;
  }, 60_000);

  beforeEach(async () => {
    await truncateTables(db);
  });

  afterAll(async () => {
    await base.close();
  });

  it("devuelve una lista vacia y total 0 si no hay ejecuciones", async () => {
    expect(await listarEjecuciones(db)).toEqual([]);
    expect(await contarEjecuciones(db)).toBe(0);
  });

  it("lista las pasadas mas recientes primero con duracion, resultado, ofertas nuevas y errores saneados por empresa", async () => {
    const empresaA = await insertarEmpresa(db, {
      nombre: "NubeSur",
      estado: "aprobada",
      ats: "greenhouse",
      atsSlug: "nubesur",
    });
    const empresaB = await insertarEmpresa(db, {
      nombre: "VegaTech",
      estado: "aprobada",
      ats: "workable",
      atsSlug: "vegatech",
    });

    const inicio1 = new Date("2026-12-10T08:00:00Z");
    const fin1 = new Date("2026-12-10T08:01:30Z");
    const inicio2 = new Date("2026-12-10T20:00:00Z");
    const fin2 = new Date("2026-12-10T20:00:45Z");

    const [ej1] = await db
      .insert(ejecuciones)
      .values({
        inicio: inicio1,
        fin: fin1,
        resultado: "ok",
        errores: [],
      })
      .returning({ id: ejecuciones.id });

    const [ej2] = await db
      .insert(ejecuciones)
      .values({
        inicio: inicio2,
        fin: fin2,
        resultado: "parcial",
        errores: [
          { empresaId: empresaB, mensaje: 'Sin conector para ats "workable"' },
          { empresaId: empresaA, mensaje: "Oferta 1 sin puntuar: stack interno /srv/app.ts:42" },
          { empresaId: empresaA, mensaje: "Oferta 2 sin puntuar: timeout interno" },
          { empresaId: 0, mensaje: "PostgreSQL error en 10.0.0.1:5432" },
        ],
      })
      .returning({ id: ejecuciones.id });

    // Ofertas creadas en pasada 1 y pasada 2 (mas una anterior fuera de ambas).
    await insertarOferta(db, {
      empresaId: empresaA,
      idExterno: "old",
      primeraVez: new Date("2026-12-09T08:00:00Z"),
    });
    await insertarOferta(db, {
      empresaId: empresaA,
      idExterno: "p1-a",
      primeraVez: inicio1,
    });
    await insertarOferta(db, {
      empresaId: empresaA,
      idExterno: "p1-b",
      primeraVez: new Date("2026-12-10T08:00:45Z"),
    });
    await insertarOferta(db, {
      empresaId: empresaA,
      idExterno: "p2-a",
      primeraVez: inicio2,
    });

    const filas = await listarEjecuciones(db);

    expect(filas).toHaveLength(2);
    expect(filas[0]).toEqual({
      id: ej2?.id,
      inicio: inicio2,
      fin: fin2,
      duracionMs: 45_000,
      resultado: "parcial",
      ofertasNuevas: 1,
      tipo: "pasada",
      errores: [
        {
          empresaId: empresaB,
          empresaNombre: "VegaTech",
          codigo: "sin_conector",
          esAviso: false,
          ocurrencias: 1,
        },
        {
          empresaId: empresaA,
          empresaNombre: "NubeSur",
          codigo: "error_puntuacion",
          esAviso: true,
          ocurrencias: 2,
        },
        {
          empresaId: 0,
          empresaNombre: null,
          codigo: "error_general",
          esAviso: false,
          ocurrencias: 1,
        },
      ],
    });

    // Ningun detalle interno aparece serializado en la respuesta.
    const serializado = JSON.stringify(filas);
    expect(serializado).not.toContain("/srv/app.ts");
    expect(serializado).not.toContain("10.0.0.1");

    expect(filas[1]).toEqual({
      id: ej1?.id,
      inicio: inicio1,
      fin: fin1,
      duracionMs: 90_000,
      resultado: "ok",
      ofertasNuevas: 2,
      tipo: "pasada",
      errores: [],
    });
  });

  it("maneja ejecuciones en curso (fin y resultado nulos) y paginacion", async () => {
    expect(LIMITE_EJECUCIONES_POR_DEFECTO).toBe(50);

    const inicioEnCurso = new Date("2026-12-12T08:00:00Z");
    const empresaId = await insertarEmpresa(db, { nombre: "Acme", estado: "aprobada" });
    await insertarOferta(db, { empresaId, idExterno: "en-curso", primeraVez: inicioEnCurso });

    await db.insert(ejecuciones).values([
      {
        inicio: new Date("2026-12-11T08:00:00Z"),
        fin: new Date("2026-12-11T08:01:00Z"),
        resultado: "ok",
        errores: [],
      },
      {
        inicio: new Date("2026-12-11T20:00:00Z"),
        fin: new Date("2026-12-11T20:01:00Z"),
        resultado: "error",
        errores: [{ empresaId: 999, mensaje: "HTTP 502" }],
      },
      {
        inicio: inicioEnCurso,
        fin: null,
        resultado: null,
        errores: [],
      },
    ]);

    expect(await contarEjecuciones(db)).toBe(3);

    const pagina1 = await listarEjecuciones(db, { limite: 2, desplazamiento: 0 });
    expect(pagina1).toHaveLength(2);
    expect(pagina1[0]).toMatchObject({
      inicio: inicioEnCurso,
      fin: null,
      duracionMs: null,
      resultado: null,
      ofertasNuevas: 1,
    });
    expect(pagina1[1]?.errores).toEqual([
      {
        empresaId: 999,
        empresaNombre: null,
        codigo: "error_conector",
        esAviso: false,
        ocurrencias: 1,
      },
    ]);

    const pagina2 = await listarEjecuciones(db, { limite: 2, desplazamiento: 2 });
    expect(pagina2).toHaveLength(1);
    expect(pagina2[0]?.resultado).toBe("ok");
  });

  it("obtenerDetalleEjecucion devuelve null si la ejecucion no existe", async () => {
    expect(await obtenerDetalleEjecucion(db, 999_999)).toBeNull();
  });

  it("obtenerDetalleEjecucion devuelve errores completos saneados, ofertas nuevas ordenadas y contadores de puntuacion", async () => {
    const empresaA = await insertarEmpresa(db, {
      nombre: "NubeSur",
      estado: "aprobada",
      ats: "greenhouse",
      atsSlug: "nubesur",
    });
    const empresaB = await insertarEmpresa(db, {
      nombre: "VegaTech",
      estado: "aprobada",
      ats: "workable",
      atsSlug: "vegatech",
    });

    const inicio = new Date("2026-12-10T08:00:00Z");
    const fin = new Date("2026-12-10T08:05:00Z");
    const secretoPrueba = randomBytes(12).toString("hex");

    const [ej] = await db
      .insert(ejecuciones)
      .values({
        inicio,
        fin,
        resultado: "parcial",
        errores: [
          { empresaId: empresaB, mensaje: 'Sin conector para ats "workable"' },
          {
            empresaId: empresaA,
            mensaje: `Oferta 1 sin puntuar: token=${secretoPrueba}\n    at puntuar (/srv/app.ts:42:1)`,
          },
          { empresaId: empresaA, mensaje: "Oferta 2 sin puntuar: timeout" },
          { empresaId: 0, mensaje: "Error general en pasada" },
          { empresaId: 9999, mensaje: "HTTP 502 Bad Gateway" },
        ],
      })
      .returning({ id: ejecuciones.id });

    const ofertaAntigua = await insertarOferta(db, {
      empresaId: empresaA,
      idExterno: "antigua",
      titulo: "Oferta antigua",
      primeraVez: new Date("2026-12-09T08:00:00Z"),
    });
    const ofertaNuevaAlta = await insertarOferta(db, {
      empresaId: empresaA,
      idExterno: "nueva-alta",
      titulo: "Platform Engineer",
      ubicacion: "Madrid",
      primeraVez: new Date("2026-12-10T08:01:00Z"),
    });
    const ofertaNuevaRechazada = await insertarOferta(db, {
      empresaId: empresaA,
      idExterno: "nueva-rechazada",
      titulo: "Junior QA",
      ubicacion: null,
      desaparecida: true,
      primeraVez: new Date("2026-12-10T08:02:00Z"),
    });
    const ofertaNuevaSinPuntuar = await insertarOferta(db, {
      empresaId: empresaB,
      idExterno: "nueva-sin-puntuar",
      titulo: "DevOps",
      primeraVez: new Date("2026-12-10T08:03:00Z"),
    });
    await insertarOferta(db, {
      empresaId: empresaA,
      idExterno: "posterior",
      titulo: "Oferta posterior",
      primeraVez: new Date("2026-12-10T20:00:00Z"),
    });

    await db.insert(estadosOferta).values([
      { ofertaId: ofertaNuevaAlta, estado: "interesa" },
      { ofertaId: ofertaNuevaRechazada, estado: "rechazada_por_agente" },
    ]);

    await db.insert(puntuaciones).values([
      {
        ofertaId: ofertaAntigua,
        puntuacion: 75,
        motivo: "Pendiente puntuada en esta pasada",
        creadaEn: new Date("2026-12-10T08:04:00Z"),
      },
      {
        ofertaId: ofertaNuevaAlta,
        puntuacion: 90,
        motivo: "Encaje alto",
        creadaEn: new Date("2026-12-10T08:04:10Z"),
      },
      {
        ofertaId: ofertaNuevaRechazada,
        puntuacion: 30,
        motivo: "Rechazada por el agente: perfil distinto",
        creadaEn: new Date("2026-12-10T08:04:20Z"),
      },
    ]);

    const detalle = await obtenerDetalleEjecucion(db, ej!.id);
    expect(detalle).not.toBeNull();
    expect(detalle).toMatchObject({
      id: ej!.id,
      inicio,
      fin,
      duracionMs: 300_000,
      resultado: "parcial",
      ofertasNuevasTotal: 3,
      puntuacion: {
        puntuadas: 3,
        rechazadasPorAgente: 1,
        nuevasSinPuntuar: 1,
      },
    });

    // No agrupa errores repetidos de una misma empresa y sanea secretos/trazas.
    expect(detalle!.errores).toHaveLength(5);
    expect(detalle!.errores[0]).toEqual({
      empresaId: empresaB,
      empresaNombre: "VegaTech",
      codigo: "sin_conector",
      esAviso: false,
      mensaje: 'Sin conector para ats "workable"',
    });
    expect(detalle!.errores[1]).toEqual({
      empresaId: empresaA,
      empresaNombre: "NubeSur",
      codigo: "error_puntuacion",
      esAviso: true,
      mensaje: "Oferta 1 sin puntuar: token=***",
    });
    expect(detalle!.errores[2]?.empresaNombre).toBe("NubeSur");
    expect(detalle!.errores[3]?.empresaNombre).toBeNull();
    expect(detalle!.errores[4]?.empresaNombre).toBeNull();
    expect(JSON.stringify(detalle)).not.toContain(secretoPrueba);
    expect(JSON.stringify(detalle)).not.toContain("/srv/app.ts");

    // Ofertas nuevas ordenadas por puntuacion desc nulls last, id desc.
    expect(detalle!.ofertasNuevas).toEqual([
      {
        id: ofertaNuevaAlta,
        titulo: "Platform Engineer",
        empresaNombre: "NubeSur",
        ubicacion: "Madrid",
        puntuacion: 90,
        estado: "interesa",
        desaparecida: false,
      },
      {
        id: ofertaNuevaRechazada,
        titulo: "Junior QA",
        empresaNombre: "NubeSur",
        ubicacion: null,
        puntuacion: 30,
        estado: "rechazada_por_agente",
        desaparecida: true,
      },
      {
        id: ofertaNuevaSinPuntuar,
        titulo: "DevOps",
        empresaNombre: "VegaTech",
        ubicacion: null,
        puntuacion: null,
        estado: "nueva",
        desaparecida: false,
      },
    ]);
  });

  it("obtenerDetalleEjecucion maneja ejecucion en curso con fin y resultado nulos", async () => {
    const inicio = new Date("2026-12-12T08:00:00Z");
    const empresaId = await insertarEmpresa(db, { nombre: "Acme", estado: "aprobada" });
    const ofertaId = await insertarOferta(db, {
      empresaId,
      idExterno: "en-curso-det",
      primeraVez: inicio,
    });
    const [ej] = await db
      .insert(ejecuciones)
      .values({ inicio, fin: null, resultado: null, errores: [] })
      .returning({ id: ejecuciones.id });

    const detalle = await obtenerDetalleEjecucion(db, ej!.id);
    expect(detalle).toEqual({
      id: ej!.id,
      inicio,
      fin: null,
      duracionMs: null,
      resultado: null,
      errores: [],
      ofertasNuevasTotal: 1,
      ofertasNuevas: [
        {
          id: ofertaId,
          titulo: "Ingeniero backend",
          empresaNombre: "Acme",
          ubicacion: null,
          puntuacion: null,
          estado: "nueva",
          desaparecida: false,
        },
      ],
      puntuacion: {
        puntuadas: 0,
        rechazadasPorAgente: 0,
        nuevasSinPuntuar: 1,
      },
    });
  });
});
