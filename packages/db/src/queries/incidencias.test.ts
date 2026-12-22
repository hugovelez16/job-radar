import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  captureSqlState,
  openTestDb,
  truncateTables,
  type Db,
  type TestDb,
} from "../../tests/helpers";
import {
  AJUSTE_INCIDENCIAS_ACTIVO,
  agruparPorTope,
  apagarAgentePorRegresion,
  calcularHuella,
  hayArregloEnObservacion,
  RESULTADO_TOPE_HORA,
  contarIncidenciasNuevasDesde,
  contarIncidenciasPorEstado,
  contarIntentosCausa,
  ESTADOS_INCIDENCIA,
  liberarAviso,
  listarIncidenciasVigiladas,
  reclamarAviso,
  reclamarInforme,
  restaurarInforme,
  guardarAjuste,
  guardarInformeIncidencia,
  listarEventosIncidencia,
  listarIncidenciasPorEstado,
  normalizarMensaje,
  obtenerAjuste,
  obtenerIncidencia,
  registrarArregloLanzado,
  registrarEventoIncidencia,
  registrarIncidencia,
  registrarIntento,
  TRANSICIONES_INCIDENCIA,
  TransicionIncidenciaInvalidaError,
  transicionarIncidencia,
  type DatosIncidencia,
} from "./incidencias";

const AHORA = new Date("2026-12-20T12:00:00.000Z");
const HORA_MS = 3_600_000;

function componenteUnico(): string {
  return `componente-${randomUUID()}`;
}

function datosIncidencia(sobrescribir: Partial<DatosIncidencia> = {}): DatosIncidencia {
  return {
    componente: componenteUnico(),
    tipo: "excepcion",
    codigo: "E_PRUEBA",
    mensaje: "Fallo de prueba",
    paquete: { origen: "prueba" },
    ahora: AHORA,
    ...sobrescribir,
  };
}

describe("normalizarMensaje y calcularHuella (sin base de datos)", () => {
  it("pasa a minusculas, colapsa espacios y sustituye numeros por <n>", () => {
    expect(normalizarMensaje("  Timeout   tras 30 s  ")).toBe("timeout tras <n> s");
  });

  it("sustituye rutas absolutas, relativas y de Windows por <ruta>", () => {
    expect(normalizarMensaje("Error en /srv/app/src/a.ts")).toBe("error en <ruta>");
    expect(normalizarMensaje("fallo en src/x/y.ts")).toBe("fallo en <ruta>");
    expect(normalizarMensaje("fallo en C:\\x\\y")).toBe("fallo en <ruta>");
  });

  it("sustituye UUID, fechas ISO y cadenas hexadecimales por <id> y <fecha>", () => {
    expect(normalizarMensaje(`job ${randomUUID()}`)).toBe("job <id>");
    expect(normalizarMensaje("visto 2026-12-20T12:00:00.000Z")).toBe("visto <fecha>");
    expect(normalizarMensaje("commit deadbeef01")).toBe("commit <id>");
  });

  it("mensajes que solo difieren en numeros, ids, fechas o rutas dan la misma huella", () => {
    const base = { componente: "worker", tipo: "excepcion", codigo: "E_X" };
    const primera = calcularHuella({
      ...base,
      mensaje: `Job ${randomUUID()} fallo a las 2026-12-20T10:00:00Z en /srv/a/b.ts linea 12`,
    });
    const segunda = calcularHuella({
      ...base,
      mensaje: `Job ${randomUUID()} fallo a las 2026-12-21T18:45:00Z en /otra/ruta/c.ts linea 407`,
    });
    expect(segunda).toBe(primera);
  });

  it("cambiar componente, tipo, codigo o texto no numerico cambia la huella", () => {
    const entrada = {
      componente: "worker",
      tipo: "excepcion",
      codigo: "E_X",
      mensaje: "Timeout al consultar el portal",
    };
    const original = calcularHuella(entrada);

    expect(calcularHuella({ ...entrada, componente: "web" })).not.toBe(original);
    expect(calcularHuella({ ...entrada, tipo: "http" })).not.toBe(original);
    expect(calcularHuella({ ...entrada, codigo: "E_Y" })).not.toBe(original);
    expect(calcularHuella({ ...entrada, mensaje: "Error de parseo del portal" })).not.toBe(
      original,
    );
  });

  it("trata codigo null y codigo ausente como el mismo valor", () => {
    const base = { componente: "worker", tipo: "excepcion", mensaje: "Fallo" };
    expect(calcularHuella({ ...base, codigo: null })).toBe(calcularHuella(base));
  });

  it("devuelve un sha256 en hexadecimal de 64 caracteres", () => {
    expect(
      calcularHuella({ componente: "worker", tipo: "excepcion", mensaje: "Fallo" }),
    ).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("consultas del registro de incidencias", () => {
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

  it("las tablas incidencias, incidencias_eventos y ajustes existen tras las migraciones", async () => {
    const { rows } = await db.execute(sql`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name IN ('incidencias', 'incidencias_eventos', 'ajustes')
      ORDER BY table_name
    `);
    expect(rows.map((fila) => (fila as { table_name: string }).table_name)).toEqual([
      "ajustes",
      "incidencias",
      "incidencias_eventos",
    ]);
  });

  describe("deduplicacion por huella", () => {
    it("dos registros del mismo error con numeros distintos dan una fila: nueva true y luego false", async () => {
      const componente = componenteUnico();
      const primera = await registrarIncidencia(
        db,
        datosIncidencia({ componente, mensaje: "Timeout tras 30 s en la pasada 12" }),
      );
      const segunda = await registrarIncidencia(
        db,
        datosIncidencia({
          componente,
          mensaje: "Timeout tras 45 s en la pasada 13",
          ahora: new Date(AHORA.getTime() + 1000),
        }),
      );

      expect(primera.nueva).toBe(true);
      expect(segunda.nueva).toBe(false);
      expect(segunda.incidencia.id).toBe(primera.incidencia.id);
      expect(await listarIncidenciasPorEstado(db, "nuevo")).toHaveLength(1);
    });

    it("el contador de apariciones sube, ultimaVez se actualiza y primeraVez, estado y paquete se conservan", async () => {
      const componente = componenteUnico();
      const t0 = AHORA;
      const t1 = new Date(AHORA.getTime() + HORA_MS);
      const t2 = new Date(AHORA.getTime() + 2 * HORA_MS);

      await registrarIncidencia(
        db,
        datosIncidencia({ componente, mensaje: "Error 1", paquete: { orden: "primero" }, ahora: t0 }),
      );
      await registrarIncidencia(
        db,
        datosIncidencia({ componente, mensaje: "Error 2", paquete: { orden: "segundo" }, ahora: t1 }),
      );
      const tercera = await registrarIncidencia(
        db,
        datosIncidencia({ componente, mensaje: "Error 3", paquete: { orden: "tercero" }, ahora: t2 }),
      );

      expect(tercera.nueva).toBe(false);
      const fila = await obtenerIncidencia(db, tercera.incidencia.id);
      expect(fila?.apariciones).toBe(3);
      expect(fila?.ultimaVez.getTime()).toBe(t2.getTime());
      expect(fila?.primeraVez.getTime()).toBe(t0.getTime());
      expect(fila?.estado).toBe("nuevo");
      expect(fila?.paquete).toEqual({ orden: "primero" });
      expect(fila?.intentos).toBe(0);
    });

    it("huellas distintas generan filas distintas", async () => {
      await registrarIncidencia(db, datosIncidencia({ mensaje: "Fallo A" }));
      await registrarIncidencia(db, datosIncidencia({ mensaje: "Fallo B" }));

      expect(await listarIncidenciasPorEstado(db, "nuevo")).toHaveLength(2);
    });

    it("rechaza con error [ERROR] un paquete de mas de 16384 bytes sin tocar la base", async () => {
      await expect(
        registrarIncidencia(db, datosIncidencia({ paquete: { texto: "x".repeat(17_000) } })),
      ).rejects.toThrow(/\[ERROR\]/);

      expect(await listarIncidenciasPorEstado(db, "nuevo")).toEqual([]);
    });
  });

  describe("reaparicion de una incidencia resuelta", () => {
    const TEXTO_REAPARICION = "reaparicion tras resuelta";

    async function llevarAResuelta(id: number): Promise<void> {
      await transicionarIncidencia(db, { id, a: "diagnosticando", ahora: AHORA });
      await transicionarIncidencia(db, { id, a: "explicado", ahora: AHORA });
      await transicionarIncidencia(db, { id, a: "resuelta", ahora: AHORA });
    }

    async function eventosReaparicion(id: number) {
      const eventos = await listarEventosIncidencia(db, id);
      return eventos
        .filter((evento) => evento.tipo === "fallo" && evento.texto === TEXTO_REAPARICION)
        .map((evento) => ({ tipo: evento.tipo, texto: evento.texto }));
    }

    it("la primera aparicion no es reaparicion", async () => {
      const primera = await registrarIncidencia(db, datosIncidencia());

      expect(primera.nueva).toBe(true);
      expect(primera.reaparecida).toBe(false);
    });

    it("una huella resuelta reaparece: reaparecida true, suma aparicion y conserva resuelta", async () => {
      const componente = componenteUnico();
      const { incidencia } = await registrarIncidencia(db, datosIncidencia({ componente }));
      await llevarAResuelta(incidencia.id);

      const reaparicion = await registrarIncidencia(
        db,
        datosIncidencia({ componente, ahora: new Date(AHORA.getTime() + HORA_MS) }),
      );

      expect(reaparicion.nueva).toBe(false);
      expect(reaparicion.reaparecida).toBe(true);
      expect(reaparicion.incidencia.id).toBe(incidencia.id);
      expect(reaparicion.incidencia.estado).toBe("resuelta");
      const fila = await obtenerIncidencia(db, incidencia.id);
      expect(fila?.estado).toBe("resuelta");
      expect(fila?.apariciones).toBe(2);
    });

    it("anade un unico evento fallo con el texto fijo aunque reaparezca varias veces", async () => {
      const componente = componenteUnico();
      const { incidencia } = await registrarIncidencia(db, datosIncidencia({ componente }));
      await llevarAResuelta(incidencia.id);

      for (let i = 1; i <= 3; i += 1) {
        const reaparicion = await registrarIncidencia(
          db,
          datosIncidencia({ componente, ahora: new Date(AHORA.getTime() + i * HORA_MS) }),
        );
        expect(reaparicion.reaparecida).toBe(true);
      }

      expect(await eventosReaparicion(incidencia.id)).toEqual([
        { tipo: "fallo", texto: TEXTO_REAPARICION },
      ]);
      expect((await obtenerIncidencia(db, incidencia.id))?.apariciones).toBe(4);
    });

    it("registros concurrentes de una huella resuelta dan un solo evento y suman todas las apariciones", async () => {
      const componente = componenteUnico();
      const { incidencia } = await registrarIncidencia(db, datosIncidencia({ componente }));
      await llevarAResuelta(incidencia.id);

      const resultados = await Promise.all(
        Array.from({ length: 5 }, (_, i) =>
          registrarIncidencia(
            db,
            datosIncidencia({ componente, ahora: new Date(AHORA.getTime() + (i + 1) * 1000) }),
          ),
        ),
      );

      expect(resultados.every((resultado) => resultado.reaparecida)).toBe(true);
      expect(resultados.every((resultado) => resultado.incidencia.estado === "resuelta")).toBe(
        true,
      );
      expect(await eventosReaparicion(incidencia.id)).toHaveLength(1);
      const fila = await obtenerIncidencia(db, incidencia.id);
      expect(fila?.estado).toBe("resuelta");
      expect(fila?.apariciones).toBe(6);
    });

    it.each([
      ["nuevo", async () => undefined],
      [
        "diagnosticando",
        async (id: number) => {
          await transicionarIncidencia(db, { id, a: "diagnosticando", ahora: AHORA });
        },
      ],
      [
        "explicado",
        async (id: number) => {
          await transicionarIncidencia(db, { id, a: "diagnosticando", ahora: AHORA });
          await transicionarIncidencia(db, { id, a: "explicado", ahora: AHORA });
        },
      ],
      [
        "observando",
        async (id: number) => {
          await transicionarIncidencia(db, { id, a: "diagnosticando", ahora: AHORA });
          await transicionarIncidencia(db, { id, a: "explicado", ahora: AHORA });
          await transicionarIncidencia(db, { id, a: "issue_creada", issueNumero: 10, ahora: AHORA });
          await transicionarIncidencia(db, { id, a: "en_pr", prNumero: 11, ahora: AHORA });
          await transicionarIncidencia(db, { id, a: "observando", ahora: AHORA });
        },
      ],
      [
        "escalada",
        async (id: number) => {
          await transicionarIncidencia(db, { id, a: "escalada", ahora: AHORA });
        },
      ],
      [
        "ignorada",
        async (id: number) => {
          await transicionarIncidencia(db, { id, a: "ignorada", ahora: AHORA });
        },
      ],
    ])(
      "en %s no es reaparicion: reaparecida false, estado intacto y sin evento",
      async (estado, llevar) => {
        const componente = componenteUnico();
        const { incidencia } = await registrarIncidencia(db, datosIncidencia({ componente }));
        await llevar(incidencia.id);

        const otra = await registrarIncidencia(
          db,
          datosIncidencia({ componente, ahora: new Date(AHORA.getTime() + HORA_MS) }),
        );

        expect(otra.nueva).toBe(false);
        expect(otra.reaparecida).toBe(false);
        expect(otra.incidencia.estado).toBe(estado);
        expect(await eventosReaparicion(incidencia.id)).toEqual([]);
      },
    );
  });

  describe("transiciones de estado", () => {
    it("recorre nuevo -> diagnosticando -> explicado -> issue_creada -> en_pr -> observando -> resuelta", async () => {
      const { incidencia } = await registrarIncidencia(db, datosIncidencia());
      const id = incidencia.id;

      await transicionarIncidencia(db, { id, a: "diagnosticando", ahora: AHORA });
      await transicionarIncidencia(db, {
        id,
        a: "explicado",
        causaProbable: "Parseo de respuesta incompleto",
        clasificacion: "codigo",
        ahora: AHORA,
      });
      await transicionarIncidencia(db, { id, a: "issue_creada", issueNumero: 10, ahora: AHORA });
      await transicionarIncidencia(db, { id, a: "en_pr", prNumero: 11, ahora: AHORA });
      await transicionarIncidencia(db, { id, a: "observando", ahora: AHORA });
      const resuelta = await transicionarIncidencia(db, { id, a: "resuelta", ahora: AHORA });

      expect(resuelta.estado).toBe("resuelta");
      expect(resuelta.issueNumero).toBe(10);
      expect(resuelta.prNumero).toBe(11);
      expect(resuelta.causaProbable).toBe("Parseo de respuesta incompleto");
      expect(resuelta.clasificacion).toBe("codigo");
    });

    it("rechaza nuevo -> resuelta con motivo transicion y no cambia la fila", async () => {
      const { incidencia } = await registrarIncidencia(db, datosIncidencia());
      const antes = await obtenerIncidencia(db, incidencia.id);

      await expect(
        transicionarIncidencia(db, { id: incidencia.id, a: "resuelta", prNumero: 1, ahora: AHORA }),
      ).rejects.toMatchObject({ motivo: "transicion" });
      await expect(
        transicionarIncidencia(db, { id: incidencia.id, a: "resuelta", prNumero: 1, ahora: AHORA }),
      ).rejects.toBeInstanceOf(TransicionIncidenciaInvalidaError);

      expect(await obtenerIncidencia(db, incidencia.id)).toEqual(antes);
    });

    it("rechaza resuelta -> nuevo con motivo transicion", async () => {
      const { incidencia } = await registrarIncidencia(db, datosIncidencia());
      await transicionarIncidencia(db, { id: incidencia.id, a: "diagnosticando", ahora: AHORA });
      await transicionarIncidencia(db, { id: incidencia.id, a: "explicado", ahora: AHORA });
      await transicionarIncidencia(db, { id: incidencia.id, a: "resuelta", ahora: AHORA });

      await expect(
        transicionarIncidencia(db, { id: incidencia.id, a: "nuevo", ahora: AHORA }),
      ).rejects.toMatchObject({ motivo: "transicion" });
    });

    it("ignorada no transiciona a ningun estado, ni a si misma", async () => {
      const { incidencia } = await registrarIncidencia(db, datosIncidencia());
      await transicionarIncidencia(db, { id: incidencia.id, a: "ignorada", ahora: AHORA });

      for (const destino of ESTADOS_INCIDENCIA) {
        await expect(
          transicionarIncidencia(db, { id: incidencia.id, a: destino, prNumero: 1, issueNumero: 1, ahora: AHORA }),
        ).rejects.toMatchObject({ motivo: "transicion" });
      }
      expect(TRANSICIONES_INCIDENCIA.ignorada).toEqual([]);
    });

    it("rechaza la transicion a si mismo con motivo transicion", async () => {
      const { incidencia } = await registrarIncidencia(db, datosIncidencia());

      await expect(
        transicionarIncidencia(db, { id: incidencia.id, a: "nuevo", ahora: AHORA }),
      ).rejects.toMatchObject({ motivo: "transicion" });
    });

    it("rechaza issue_creada sin issue_numero con motivo requisito", async () => {
      const { incidencia } = await registrarIncidencia(db, datosIncidencia());
      await transicionarIncidencia(db, { id: incidencia.id, a: "diagnosticando", ahora: AHORA });
      await transicionarIncidencia(db, { id: incidencia.id, a: "explicado", ahora: AHORA });

      await expect(
        transicionarIncidencia(db, { id: incidencia.id, a: "issue_creada", ahora: AHORA }),
      ).rejects.toMatchObject({ motivo: "requisito" });
      expect((await obtenerIncidencia(db, incidencia.id))?.estado).toBe("explicado");
    });

    it("rechaza en_pr sin pr_numero con motivo requisito", async () => {
      const { incidencia } = await registrarIncidencia(db, datosIncidencia());
      await transicionarIncidencia(db, { id: incidencia.id, a: "diagnosticando", ahora: AHORA });
      await transicionarIncidencia(db, { id: incidencia.id, a: "explicado", ahora: AHORA });
      await transicionarIncidencia(db, { id: incidencia.id, a: "issue_creada", issueNumero: 5, ahora: AHORA });

      await expect(
        transicionarIncidencia(db, { id: incidencia.id, a: "en_pr", ahora: AHORA }),
      ).rejects.toMatchObject({ motivo: "requisito" });
      expect((await obtenerIncidencia(db, incidencia.id))?.estado).toBe("issue_creada");
    });

    it("un id inexistente se rechaza con motivo inexistente", async () => {
      await expect(
        transicionarIncidencia(db, { id: 987_654, a: "diagnosticando", ahora: AHORA }),
      ).rejects.toMatchObject({ motivo: "inexistente" });
    });

    it("transicionarIncidencia no modifica intentos ni apariciones", async () => {
      const componente = componenteUnico();
      const { incidencia } = await registrarIncidencia(db, datosIncidencia({ componente }));
      await registrarIncidencia(db, datosIncidencia({ componente, ahora: AHORA }));
      await registrarIntento(db, incidencia.id, AHORA);
      await registrarIntento(db, incidencia.id, AHORA);

      await transicionarIncidencia(db, { id: incidencia.id, a: "diagnosticando", ahora: AHORA });

      const fila = await obtenerIncidencia(db, incidencia.id);
      expect(fila?.estado).toBe("diagnosticando");
      expect(fila?.intentos).toBe(2);
      expect(fila?.apariciones).toBe(2);
    });

    it("con de igual al estado actual transiciona e inserta el evento con creadoEn = ahora", async () => {
      const { incidencia } = await registrarIncidencia(db, datosIncidencia());

      const fila = await transicionarIncidencia(db, {
        id: incidencia.id,
        a: "diagnosticando",
        de: "nuevo",
        evento: { tipo: "diagnostico", texto: "estado nuevo -> diagnosticando" },
        ahora: AHORA,
      });

      expect(fila.estado).toBe("diagnosticando");
      const eventos = await listarEventosIncidencia(db, incidencia.id);
      expect(eventos).toHaveLength(1);
      expect(eventos[0]).toMatchObject({
        tipo: "diagnostico",
        texto: "estado nuevo -> diagnosticando",
        creadoEn: AHORA,
      });
    });

    it("con de distinto del estado actual rechaza con motivo concurrencia sin cambiar nada", async () => {
      const { incidencia } = await registrarIncidencia(db, datosIncidencia());

      await expect(
        transicionarIncidencia(db, {
          id: incidencia.id,
          a: "escalada",
          de: "explicado",
          evento: { tipo: "escalada", texto: "no debe guardarse" },
          ahora: AHORA,
        }),
      ).rejects.toMatchObject({ motivo: "concurrencia" });
      expect((await obtenerIncidencia(db, incidencia.id))?.estado).toBe("nuevo");
      expect(await listarEventosIncidencia(db, incidencia.id)).toHaveLength(0);
    });

    it("si el evento no se puede insertar la transicion se deshace", async () => {
      const { incidencia } = await registrarIncidencia(db, datosIncidencia());

      await expect(
        transicionarIncidencia(db, {
          id: incidencia.id,
          a: "diagnosticando",
          evento: { tipo: "diagnostico", texto: "x".repeat(501) },
          ahora: AHORA,
        }),
      ).rejects.toThrow();
      expect((await obtenerIncidencia(db, incidencia.id))?.estado).toBe("nuevo");
      expect(await listarEventosIncidencia(db, incidencia.id)).toHaveLength(0);
    });
  });

  describe("intentos y conteo por causa", () => {
    it("registrarIntento incrementa intentos y lanza si el id no existe", async () => {
      const { incidencia } = await registrarIncidencia(db, datosIncidencia());

      expect((await registrarIntento(db, incidencia.id, AHORA)).intentos).toBe(1);
      expect((await registrarIntento(db, incidencia.id, AHORA)).intentos).toBe(2);
      await expect(registrarIntento(db, 987_654, AHORA)).rejects.toThrow();
    });

    it("contarIntentosCausa suma los intentos de las incidencias con el mismo componente y codigo", async () => {
      const componente = componenteUnico();
      const a = await registrarIncidencia(
        db,
        datosIncidencia({ componente, codigo: "E_CAUSA", mensaje: "Causa uno" }),
      );
      const b = await registrarIncidencia(
        db,
        datosIncidencia({ componente, codigo: "E_CAUSA", mensaje: "Causa dos" }),
      );
      const otroCodigo = await registrarIncidencia(
        db,
        datosIncidencia({ componente, codigo: "E_OTRA", mensaje: "Causa tres" }),
      );

      await registrarIntento(db, a.incidencia.id, AHORA);
      await registrarIntento(db, a.incidencia.id, AHORA);
      await registrarIntento(db, b.incidencia.id, AHORA);
      await registrarIntento(db, otroCodigo.incidencia.id, AHORA);

      expect(await contarIntentosCausa(db, { componente, codigo: "E_CAUSA" })).toBe(3);
      expect(await contarIntentosCausa(db, { componente, codigo: "E_OTRA" })).toBe(1);
    });

    it("contarIntentosCausa cuenta las incidencias con codigo null usando IS NULL", async () => {
      const componente = componenteUnico();
      const sinCodigo = await registrarIncidencia(
        db,
        datosIncidencia({ componente, codigo: null, mensaje: "Sin codigo" }),
      );
      await registrarIncidencia(
        db,
        datosIncidencia({ componente, codigo: "E_CON_CODIGO", mensaje: "Con codigo" }),
      );

      await registrarIntento(db, sinCodigo.incidencia.id, AHORA);
      await registrarIntento(db, sinCodigo.incidencia.id, AHORA);

      expect(await contarIntentosCausa(db, { componente, codigo: null })).toBe(2);
    });
  });

  describe("consultas de listado y conteo", () => {
    it("contarIncidenciasNuevasDesde cuenta las primeraVez mayores o iguales que desde", async () => {
      const desde = new Date("2026-12-20T00:00:00.000Z");
      await registrarIncidencia(
        db,
        datosIncidencia({ ahora: new Date("2026-12-19T23:59:59.999Z") }),
      );
      await registrarIncidencia(db, datosIncidencia({ ahora: desde }));
      await registrarIncidencia(db, datosIncidencia({ ahora: new Date("2026-12-20T09:00:00.000Z") }));

      expect(await contarIncidenciasNuevasDesde(db, desde)).toBe(2);
    });

    it("contarIncidenciasNuevasDesde con hasta cuenta solo primeraVez entre desde y hasta, ambos incluidos", async () => {
      const desde = new Date("2026-12-20T00:00:00.000Z");
      const hasta = new Date("2026-12-20T12:00:00.000Z");
      await registrarIncidencia(db, datosIncidencia({ ahora: new Date(desde.getTime() - 1) }));
      await registrarIncidencia(db, datosIncidencia({ ahora: desde }));
      await registrarIncidencia(db, datosIncidencia({ ahora: new Date("2026-12-20T06:00:00.000Z") }));
      await registrarIncidencia(db, datosIncidencia({ ahora: hasta }));
      await registrarIncidencia(db, datosIncidencia({ ahora: new Date(hasta.getTime() + 1) }));

      expect(await contarIncidenciasNuevasDesde(db, desde, hasta)).toBe(3);
    });

    it("contarIncidenciasNuevasDesde con hasta sin incidencias en el rango devuelve 0", async () => {
      await registrarIncidencia(db, datosIncidencia({ ahora: AHORA }));

      expect(
        await contarIncidenciasNuevasDesde(
          db,
          new Date(AHORA.getTime() - HORA_MS),
          new Date(AHORA.getTime() - 1),
        ),
      ).toBe(0);
    });

    it("listarIncidenciasPorEstado ordena por ultimaVez asc, id asc y respeta el limite", async () => {
      const tarde = await registrarIncidencia(
        db,
        datosIncidencia({ ahora: new Date(AHORA.getTime() + 2 * HORA_MS) }),
      );
      const temprana = await registrarIncidencia(
        db,
        datosIncidencia({ ahora: AHORA }),
      );
      const media = await registrarIncidencia(
        db,
        datosIncidencia({ ahora: new Date(AHORA.getTime() + HORA_MS) }),
      );

      const nuevas = await listarIncidenciasPorEstado(db, "nuevo");
      expect(nuevas.map((i) => i.id)).toEqual([
        temprana.incidencia.id,
        media.incidencia.id,
        tarde.incidencia.id,
      ]);

      const limitada = await listarIncidenciasPorEstado(db, "nuevo", 2);
      expect(limitada.map((i) => i.id)).toEqual([temprana.incidencia.id, media.incidencia.id]);

      await transicionarIncidencia(db, { id: temprana.incidencia.id, a: "diagnosticando", ahora: AHORA });
      const diagnosticando = await listarIncidenciasPorEstado(db, "diagnosticando");
      expect(diagnosticando.map((i) => i.id)).toEqual([temprana.incidencia.id]);
    });
  });

  describe("eventos de incidencia", () => {
    it("listarEventosIncidencia devuelve los eventos por creadoEn asc y id asc", async () => {
      const { incidencia } = await registrarIncidencia(db, datosIncidencia());
      const t1 = new Date(AHORA.getTime() + HORA_MS);

      const tardio = await registrarEventoIncidencia(db, {
        incidenciaId: incidencia.id,
        tipo: "diagnostico",
        texto: "Diagnostico tardio",
        ahora: t1,
      });
      const primero = await registrarEventoIncidencia(db, {
        incidenciaId: incidencia.id,
        tipo: "aviso",
        texto: "Primer aviso",
        ahora: AHORA,
      });
      const empate = await registrarEventoIncidencia(db, {
        incidenciaId: incidencia.id,
        tipo: "fallo",
        texto: "Mismo instante",
        ahora: t1,
      });

      const eventos = await listarEventosIncidencia(db, incidencia.id);
      expect(eventos.map((e) => e.id)).toEqual([primero.id, tardio.id, empate.id]);
    });

    it("acepta un texto de 500 caracteres y rechaza uno de 501 con check_violation (23514)", async () => {
      const { incidencia } = await registrarIncidencia(db, datosIncidencia());

      const aceptado = await registrarEventoIncidencia(db, {
        incidenciaId: incidencia.id,
        tipo: "diagnostico",
        texto: "a".repeat(500),
        ahora: AHORA,
      });
      expect(aceptado.id).toEqual(expect.any(Number));

      const sqlState = await captureSqlState(
        registrarEventoIncidencia(db, {
          incidenciaId: incidencia.id,
          tipo: "diagnostico",
          texto: "a".repeat(501),
          ahora: AHORA,
        }),
      );
      expect(sqlState).toBe("23514");
    });

    it("borrar la incidencia borra sus eventos en cascada", async () => {
      const { incidencia } = await registrarIncidencia(db, datosIncidencia());
      await registrarEventoIncidencia(db, {
        incidenciaId: incidencia.id,
        tipo: "issue",
        texto: "Issue creada",
        ahora: AHORA,
      });

      await db.execute(sql`DELETE FROM incidencias WHERE id = ${incidencia.id}`);

      const { rows } = await db.execute(
        sql`SELECT count(*)::int AS total FROM incidencias_eventos WHERE incidencia_id = ${incidencia.id}`,
      );
      expect((rows[0] as { total: number }).total).toBe(0);
    });
  });

  describe("informe y arreglo lanzado de la API", () => {
    type EstadoPrevio = "nuevo" | "diagnosticando" | "explicado" | "issue_creada" | "en_pr" | "escalada";

    // Lleva una incidencia nueva al estado indicado usando solo transiciones validas.
    async function crearEn(estado: EstadoPrevio): Promise<number> {
      const { incidencia } = await registrarIncidencia(db, datosIncidencia());
      const id = incidencia.id;
      if (estado === "nuevo") {
        return id;
      }
      if (estado === "escalada") {
        await transicionarIncidencia(db, { id, a: "escalada", ahora: AHORA });
        return id;
      }
      await transicionarIncidencia(db, { id, a: "diagnosticando", ahora: AHORA });
      if (estado === "diagnosticando") {
        return id;
      }
      await transicionarIncidencia(db, {
        id,
        a: "explicado",
        causaProbable: "Causa previa",
        clasificacion: "codigo",
        ahora: AHORA,
      });
      if (estado === "explicado") {
        return id;
      }
      await transicionarIncidencia(db, { id, a: "issue_creada", issueNumero: 10, ahora: AHORA });
      if (estado === "issue_creada") {
        return id;
      }
      await transicionarIncidencia(db, { id, a: "en_pr", prNumero: 11, ahora: AHORA });
      return id;
    }

    async function leer(id: number) {
      const fila = await obtenerIncidencia(db, id);
      if (!fila) {
        throw new Error(`[ERROR] la incidencia ${id} no existe en el test`);
      }
      return fila;
    }

    // Devuelve el motivo del error de transicion, o undefined si la promesa se resuelve.
    async function motivoDe(promesa: Promise<unknown>): Promise<string | undefined> {
      try {
        await promesa;
        return undefined;
      } catch (error) {
        return error instanceof TransicionIncidenciaInvalidaError
          ? error.motivo
          : `otro error: ${String(error)}`;
      }
    }

    describe("guardarInformeIncidencia", () => {
      it("en nuevo guarda clasificacion, causa, resultado JSON y aviso pendiente sin cambiar el estado", async () => {
        const id = await crearEn("nuevo");

        await guardarInformeIncidencia(db, {
          id,
          clasificacion: "codigo",
          causaProbable: "Parseo incompleto",
          explicacion: "Detalle del fallo",
          ahora: AHORA,
        });

        const fila = await leer(id);
        expect(fila).toMatchObject({
          estado: "nuevo",
          clasificacion: "codigo",
          causaProbable: "Parseo incompleto",
          avisoPendiente: true,
        });
        expect(JSON.parse(fila.resultado ?? "null")).toEqual({
          explicacion: "Detalle del fallo",
          accionPropietario: null,
        });
        expect(fila.actualizadaEn).toEqual(AHORA);
      });

      it("en diagnosticando tambien se admite y guarda la accion del propietario", async () => {
        const id = await crearEn("diagnosticando");

        await guardarInformeIncidencia(db, {
          id,
          clasificacion: "externo",
          causaProbable: "Portal caido",
          explicacion: "El portal responde 503 desde hace horas.",
          accionPropietario: "Esperar a que el portal se recupere",
          ahora: AHORA,
        });

        const fila = await leer(id);
        expect(fila.estado).toBe("diagnosticando");
        expect(JSON.parse(fila.resultado ?? "null")).toEqual({
          explicacion: "El portal responde 503 desde hace horas.",
          accionPropietario: "Esperar a que el portal se recupere",
        });
      });

      it("anade un evento diagnostico cuyo texto es la causa probable", async () => {
        const id = await crearEn("nuevo");

        await guardarInformeIncidencia(db, {
          id,
          clasificacion: "codigo",
          causaProbable: "Parseo incompleto",
          explicacion: "Detalle",
          ahora: AHORA,
        });

        const diagnosticos = (await listarEventosIncidencia(db, id)).filter(
          (evento) => evento.tipo === "diagnostico",
        );
        expect(diagnosticos).toHaveLength(1);
        expect(diagnosticos[0]?.texto).toBe("Parseo incompleto");
      });

      it.each(["explicado", "issue_creada", "en_pr", "escalada"] as const)(
        "desde %s rechaza con motivo transicion y no cambia la fila ni añade eventos",
        async (estado) => {
          const id = await crearEn(estado);
          const antes = await leer(id);
          const eventosAntes = await listarEventosIncidencia(db, id);

          const motivo = await motivoDe(
            guardarInformeIncidencia(db, {
              id,
              clasificacion: "codigo",
              causaProbable: "Intento tardio",
              explicacion: "No debe guardarse",
              ahora: AHORA,
            }),
          );

          expect(motivo).toBe("transicion");
          const despues = await leer(id);
          expect(despues.estado).toBe(estado);
          expect(despues.causaProbable).toBe(antes.causaProbable);
          expect(despues.resultado).toBe(antes.resultado);
          expect(despues.avisoPendiente).toBe(false);
          expect(await listarEventosIncidencia(db, id)).toHaveLength(eventosAntes.length);
        },
      );

      it("un id inexistente rechaza con motivo inexistente", async () => {
        const motivo = await motivoDe(
          guardarInformeIncidencia(db, {
            id: 2_147_000_000,
            clasificacion: "codigo",
            causaProbable: "Sin incidencia",
            explicacion: "Sin incidencia",
            ahora: AHORA,
          }),
        );

        expect(motivo).toBe("inexistente");
      });
    });

    describe("registrarArregloLanzado", () => {
      it("desde issue_creada incrementa intentos en 1, anade el evento y conserva el estado", async () => {
        const id = await crearEn("issue_creada");

        await registrarArregloLanzado(db, { id, ahora: AHORA });

        const fila = await leer(id);
        expect(fila.intentos).toBe(1);
        expect(fila.estado).toBe("issue_creada");
        const eventos = await listarEventosIncidencia(db, id);
        expect(eventos.filter((evento) => evento.tipo === "arreglo_lanzado")).toHaveLength(1);
      });

      it("no modifica apariciones", async () => {
        const id = await crearEn("issue_creada");

        await registrarArregloLanzado(db, { id, ahora: AHORA });

        expect((await leer(id)).apariciones).toBe(1);
      });

      it("dos llamadas simultaneas suman dos intentos y dos eventos", async () => {
        const id = await crearEn("issue_creada");

        await Promise.all([
          registrarArregloLanzado(db, { id, ahora: AHORA }),
          registrarArregloLanzado(db, { id, ahora: AHORA }),
        ]);

        expect((await leer(id)).intentos).toBe(2);
        const eventos = await listarEventosIncidencia(db, id);
        expect(eventos.filter((evento) => evento.tipo === "arreglo_lanzado")).toHaveLength(2);
      });

      it.each(["nuevo", "diagnosticando", "explicado", "en_pr", "escalada"] as const)(
        "desde %s rechaza con motivo transicion sin tocar intentos ni eventos",
        async (estado) => {
          const id = await crearEn(estado);
          const eventosAntes = await listarEventosIncidencia(db, id);

          const motivo = await motivoDe(registrarArregloLanzado(db, { id, ahora: AHORA }));

          expect(motivo).toBe("transicion");
          expect((await leer(id)).intentos).toBe(0);
          expect(await listarEventosIncidencia(db, id)).toHaveLength(eventosAntes.length);
        },
      );

      it("un id inexistente rechaza con motivo inexistente", async () => {
        const motivo = await motivoDe(
          registrarArregloLanzado(db, { id: 2_147_000_000, ahora: AHORA }),
        );

        expect(motivo).toBe("inexistente");
      });
    });
  });

  describe("ajustes", () => {
    it("obtenerAjuste devuelve null si la clave no existe", async () => {
      expect(await obtenerAjuste(db, AJUSTE_INCIDENCIAS_ACTIVO)).toBeNull();
    });

    it("guardarAjuste hace upsert: la segunda escritura sustituye el valor", async () => {
      await guardarAjuste(db, AJUSTE_INCIDENCIAS_ACTIVO, "true", AHORA);
      expect(await obtenerAjuste(db, AJUSTE_INCIDENCIAS_ACTIVO)).toBe("true");

      await guardarAjuste(db, AJUSTE_INCIDENCIAS_ACTIVO, "false", AHORA);
      expect(await obtenerAjuste(db, AJUSTE_INCIDENCIAS_ACTIVO)).toBe("false");
    });
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("consultas de aviso por Telegram", () => {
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

  const DIA_MS = 24 * HORA_MS;
  const ANTIGUA = new Date(AHORA.getTime() - 30 * DIA_MS);
  const DESDE = new Date(AHORA.getTime() - 7 * DIA_MS);

  async function crear(ahora: Date = AHORA): Promise<number> {
    const { incidencia } = await registrarIncidencia(db, datosIncidencia({ ahora }));
    return incidencia.id;
  }

  async function avisos(id: number): Promise<string[]> {
    const eventos = await listarEventosIncidencia(db, id);
    return eventos.filter((e) => e.tipo === "aviso").map((e) => e.texto);
  }

  describe("listarIncidenciasVigiladas", () => {
    it("incluye abiertas, cerradas recientes y con aviso pendiente, ordenadas por id", async () => {
      const abierta = await crear(ANTIGUA);
      const cerradaAntigua = await crear(ANTIGUA);
      await transicionarIncidencia(db, { id: cerradaAntigua, a: "ignorada", ahora: ANTIGUA });
      const cerradaReciente = await crear(ANTIGUA);
      await transicionarIncidencia(db, { id: cerradaReciente, a: "ignorada", ahora: AHORA });
      const pendiente = await crear(ANTIGUA);
      await guardarInformeIncidencia(db, {
        id: pendiente,
        clasificacion: "externo",
        causaProbable: "causa",
        explicacion: "explicacion",
        ahora: ANTIGUA,
      });
      await transicionarIncidencia(db, { id: pendiente, a: "ignorada", ahora: ANTIGUA });

      const vigiladas = await listarIncidenciasVigiladas(db, DESDE);

      expect(vigiladas.map((v) => v.incidencia.id)).toEqual([abierta, cerradaReciente, pendiente]);
    });

    it("trae los eventos de cada incidencia ordenados por fecha e id", async () => {
      const id = await crear();
      const otra = await crear();
      const anotar = (texto: string, ahora: Date) =>
        registrarEventoIncidencia(db, { incidenciaId: id, tipo: "issue", texto, ahora });
      await anotar("tercero", new Date(AHORA.getTime() + HORA_MS));
      await anotar("primero", AHORA);
      await anotar("segundo", AHORA);

      const vigiladas = await listarIncidenciasVigiladas(db, DESDE);

      expect(vigiladas.map((v) => v.incidencia.id)).toEqual([id, otra]);
      expect(vigiladas[0]?.eventos.map((e) => e.texto)).toEqual(["primero", "segundo", "tercero"]);
      expect(vigiladas[1]?.eventos).toEqual([]);
    });

    it("sin incidencias devuelve una lista vacia", async () => {
      expect(await listarIncidenciasVigiladas(db, DESDE)).toEqual([]);
    });
  });

  describe("reclamarAviso y liberarAviso", () => {
    it("solo la primera reclamacion de una clave devuelve true", async () => {
      const id = await crear();

      expect(await reclamarAviso(db, { incidenciaId: id, clave: "escalada" })).toBe(true);
      expect(await reclamarAviso(db, { incidenciaId: id, clave: "escalada" })).toBe(false);
      expect(await reclamarAviso(db, { incidenciaId: id, clave: "sin_atender" })).toBe(true);
      expect(await avisos(id)).toEqual(["escalada", "sin_atender"]);
    });

    it("dos reclamaciones simultaneas dan un solo true y un solo evento", async () => {
      const id = await crear();

      const resultados = await Promise.all([
        reclamarAviso(db, { incidenciaId: id, clave: "escalada" }),
        reclamarAviso(db, { incidenciaId: id, clave: "escalada" }),
      ]);

      expect(resultados.filter(Boolean)).toHaveLength(1);
      expect(await avisos(id)).toHaveLength(1);
    });

    it("la misma clave es independiente entre incidencias", async () => {
      const primera = await crear();
      const segunda = await crear();

      expect(await reclamarAviso(db, { incidenciaId: primera, clave: "escalada" })).toBe(true);
      expect(await reclamarAviso(db, { incidenciaId: segunda, clave: "escalada" })).toBe(true);
    });

    it("una incidencia inexistente devuelve false", async () => {
      expect(await reclamarAviso(db, { incidenciaId: 2_147_000_000, clave: "escalada" })).toBe(
        false,
      );
    });

    it("liberarAviso borra solo ese aviso y permite reclamarlo de nuevo", async () => {
      const id = await crear();
      await registrarEventoIncidencia(db, { incidenciaId: id, tipo: "issue", texto: "escalada" });
      await reclamarAviso(db, { incidenciaId: id, clave: "escalada" });
      await reclamarAviso(db, { incidenciaId: id, clave: "sin_atender" });

      await liberarAviso(db, { incidenciaId: id, clave: "escalada" });

      expect(await avisos(id)).toEqual(["sin_atender"]);
      expect(await listarEventosIncidencia(db, id)).toHaveLength(2);
      expect(await reclamarAviso(db, { incidenciaId: id, clave: "escalada" })).toBe(true);
    });
  });

  describe("reclamarInforme y restaurarInforme", () => {
    async function conInforme(): Promise<number> {
      const id = await crear();
      await guardarInformeIncidencia(db, {
        id,
        clasificacion: "codigo",
        causaProbable: "causa",
        explicacion: "explicacion",
        ahora: AHORA,
      });
      return id;
    }

    it("reclama una sola vez, tambien en paralelo, y restaurar lo devuelve", async () => {
      const id = await conInforme();

      const resultados = await Promise.all([reclamarInforme(db, id), reclamarInforme(db, id)]);
      expect(resultados.filter(Boolean)).toHaveLength(1);
      expect((await obtenerIncidencia(db, id))?.avisoPendiente).toBe(false);

      await restaurarInforme(db, id);
      expect((await obtenerIncidencia(db, id))?.avisoPendiente).toBe(true);
      expect(await reclamarInforme(db, id)).toBe(true);
    });

    it("sin aviso pendiente o sin incidencia devuelve false", async () => {
      const id = await crear();

      expect(await reclamarInforme(db, id)).toBe(false);
      expect(await reclamarInforme(db, 2_147_000_000)).toBe(false);
    });
  });

  describe("contarIncidenciasPorEstado", () => {
    it("sin incidencias devuelve un objeto vacio", async () => {
      expect(await contarIncidenciasPorEstado(db)).toEqual({});
    });

    it("cuenta como numeros solo los estados presentes", async () => {
      await crear();
      await crear();
      const id = await crear();
      await transicionarIncidencia(db, { id, a: "escalada", ahora: AHORA });

      expect(await contarIncidenciasPorEstado(db)).toEqual({ nuevo: 2, escalada: 1 });
    });
  });
});

describe("RESULTADO_TOPE_HORA (sin base de datos)", () => {
  it("es el texto fijo de las incidencias agrupadas", () => {
    expect(RESULTADO_TOPE_HORA).toBe("agrupada por el tope de incidencias nuevas por hora");
  });
});

describe("agruparPorTope se exporta desde @job-radar/db (sin base de datos)", () => {
  it("el indice del paquete reexporta agruparPorTope como funcion", async () => {
    const indice = await import("../index");

    expect(typeof indice.agruparPorTope).toBe("function");
  });
});

type EstadoPrueba = (typeof ESTADOS_INCIDENCIA)[number];

// Camino de transiciones validas que lleva una incidencia nueva a cada estado.
const CAMINO_HASTA: Record<EstadoPrueba, readonly EstadoPrueba[]> = {
  nuevo: [],
  diagnosticando: ["diagnosticando"],
  explicado: ["diagnosticando", "explicado"],
  issue_creada: ["diagnosticando", "explicado", "issue_creada"],
  en_pr: ["diagnosticando", "explicado", "issue_creada", "en_pr"],
  observando: ["diagnosticando", "explicado", "issue_creada", "en_pr", "observando"],
  resuelta: ["diagnosticando", "explicado", "resuelta"],
  escalada: ["escalada"],
  ignorada: ["ignorada"],
};

describe.skipIf(!process.env.TEST_DATABASE_URL)("agruparPorTope", () => {
  let base: TestDb;
  let db: Db;
  const AHORA_TOPE = new Date(AHORA.getTime() + HORA_MS);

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

  async function en(estado: EstadoPrueba): Promise<number> {
    const { incidencia } = await registrarIncidencia(db, datosIncidencia());
    for (const a of CAMINO_HASTA[estado]) {
      await transicionarIncidencia(db, {
        id: incidencia.id,
        a,
        ahora: AHORA,
        issueNumero: 10,
        prNumero: 11,
      });
    }
    return incidencia.id;
  }

  it.each(["nuevo", "diagnosticando"] as const)(
    "una incidencia en %s pasa a escalada con el resultado del tope y actualizadaEn = ahora",
    async (estado) => {
      const id = await en(estado);

      expect(await agruparPorTope(db, { id, ahora: AHORA_TOPE })).toBe(true);

      const fila = await obtenerIncidencia(db, id);
      expect(fila).toMatchObject({ estado: "escalada", resultado: RESULTADO_TOPE_HORA });
      expect(fila?.actualizadaEn).toEqual(AHORA_TOPE);
    },
  );

  it.each(["nuevo", "diagnosticando"] as const)(
    "desde %s anota un evento escalada con el estado previo en el texto",
    async (estado) => {
      const id = await en(estado);

      await agruparPorTope(db, { id, ahora: AHORA_TOPE });

      const escaladas = (await listarEventosIncidencia(db, id)).filter(
        (evento) => evento.tipo === "escalada",
      );
      expect(escaladas).toHaveLength(1);
      expect(escaladas[0]?.texto).toBe(`estado ${estado} -> escalada (tope por hora)`);
    },
  );

  it.each(["explicado", "issue_creada", "en_pr", "observando", "resuelta", "escalada", "ignorada"] as const)(
    "en %s no cambia la incidencia ni anota eventos y devuelve false",
    async (estado) => {
      const id = await en(estado);
      const antes = await obtenerIncidencia(db, id);
      const eventosAntes = await listarEventosIncidencia(db, id);

      expect(await agruparPorTope(db, { id, ahora: AHORA_TOPE })).toBe(false);

      expect(await obtenerIncidencia(db, id)).toEqual(antes);
      expect(await listarEventosIncidencia(db, id)).toEqual(eventosAntes);
    },
  );

  it("una incidencia inexistente devuelve false", async () => {
    expect(await agruparPorTope(db, { id: 999_999, ahora: AHORA_TOPE })).toBe(false);
  });
});

describe.skipIf(!process.env.TEST_DATABASE_URL)("frenos del agente de incidencias", () => {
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

  async function crear(componente: string = componenteUnico()): Promise<number> {
    const { incidencia } = await registrarIncidencia(
      db,
      datosIncidencia({ componente, codigo: `E_${randomUUID()}` }),
    );
    return incidencia.id;
  }

  describe("hayArregloEnObservacion", () => {
    const DESDE = new Date(AHORA.getTime() - 24 * HORA_MS);

    // Lleva la incidencia a `observando` con el mismo evento que escribe la API.
    async function enObservacion(
      componente: string,
      fusionadoEn: Date = AHORA,
      evento: { tipo: "merge" | "diagnostico"; texto: string } | null = {
        tipo: "merge",
        texto: "estado en_pr -> observando (api)",
      },
    ): Promise<number> {
      const id = await crear(componente);
      const paso = { id, ahora: fusionadoEn };
      await transicionarIncidencia(db, { ...paso, a: "diagnosticando" });
      await transicionarIncidencia(db, { ...paso, a: "explicado" });
      await transicionarIncidencia(db, { ...paso, a: "issue_creada", issueNumero: 10 });
      await transicionarIncidencia(db, { ...paso, a: "en_pr", prNumero: 11 });
      await transicionarIncidencia(db, {
        ...paso,
        a: "observando",
        ...(evento !== null && { evento }),
      });
      return id;
    }

    const consultar = (componente: string, excluirId = 0, hasta: Date = AHORA) =>
      hayArregloEnObservacion(db, { componente, desde: DESDE, hasta, excluirId });

    it("sin incidencias devuelve false", async () => {
      expect(await consultar(componenteUnico())).toBe(false);
    });

    it("es true con otra incidencia del componente en observacion", async () => {
      const componente = componenteUnico();
      await enObservacion(componente);
      const nueva = await crear(componente);

      expect(await consultar(componente, nueva)).toBe(true);
    });

    it("incluye el merge ocurrido exactamente en desde y excluye el anterior", async () => {
      const enElLimite = componenteUnico();
      const anterior = componenteUnico();
      await enObservacion(enElLimite, DESDE);
      await enObservacion(anterior, new Date(DESDE.getTime() - 1));

      expect(await consultar(enElLimite)).toBe(true);
      expect(await consultar(anterior)).toBe(false);
    });

    it("ignora otros componentes", async () => {
      await enObservacion(componenteUnico());

      expect(await consultar(componenteUnico())).toBe(false);
    });

    it("ignora la incidencia excluida", async () => {
      const componente = componenteUnico();
      const id = await enObservacion(componente);

      expect(await consultar(componente, id)).toBe(false);
    });

    it.each(["resuelta", "issue_creada", "escalada", "ignorada"] as const)(
      "sigue contando el arreglo si la incidencia ya esta en %s",
      async (estado) => {
        const componente = componenteUnico();
        const id = await enObservacion(componente);
        await transicionarIncidencia(db, {
          id,
          a: estado,
          ahora: AHORA,
          ...(estado === "issue_creada" && { issueNumero: 10 }),
          evento: { tipo: "merge", texto: `estado observando -> ${estado} (api)` },
        });

        expect(await consultar(componente)).toBe(true);
      },
    );

    it("incluye el merge ocurrido exactamente en hasta y excluye el posterior", async () => {
      const enElLimite = componenteUnico();
      const posterior = componenteUnico();
      await enObservacion(enElLimite, AHORA);
      await enObservacion(posterior, new Date(AHORA.getTime() + 1));

      expect(await consultar(enElLimite)).toBe(true);
      expect(await consultar(posterior)).toBe(false);
    });

    it("en en_pr sin evento merge devuelve false", async () => {
      const componente = componenteUnico();
      const id = await crear(componente);
      const paso = { id, ahora: AHORA };
      await transicionarIncidencia(db, { ...paso, a: "diagnosticando" });
      await transicionarIncidencia(db, { ...paso, a: "explicado" });
      await transicionarIncidencia(db, { ...paso, a: "issue_creada", issueNumero: 10 });
      await transicionarIncidencia(db, { ...paso, a: "en_pr", prNumero: 11 });

      expect(await consultar(componente)).toBe(false);
    });

    it.each([
      ["sin evento", null],
      ["con un evento de otro tipo", { tipo: "diagnostico", texto: "estado en_pr -> observando" }],
      ["con un merge de otra transicion", { tipo: "merge", texto: "estado en_pr -> resuelta" }],
    ] as const)("en observando %s devuelve false", async (_caso, evento) => {
      const componente = componenteUnico();
      await enObservacion(componente, AHORA, evento);

      expect(await consultar(componente)).toBe(false);
    });
  });

  describe("apagarAgentePorRegresion", () => {
    const TEXTO = "apagado por regresion";

    const apagados = async (id: number) =>
      (await listarEventosIncidencia(db, id)).filter((e) => e.tipo === "apagado");

    it("con el agente activo lo apaga, anota el evento y devuelve true", async () => {
      const id = await crear();
      await guardarAjuste(db, AJUSTE_INCIDENCIAS_ACTIVO, "1", AHORA);

      const apagado = await apagarAgentePorRegresion(db, {
        incidenciaId: id,
        texto: TEXTO,
        ahora: AHORA,
      });

      expect(apagado).toBe(true);
      expect(await obtenerAjuste(db, AJUSTE_INCIDENCIAS_ACTIVO)).toBe("0");
      const eventos = await apagados(id);
      expect(eventos).toHaveLength(1);
      expect(eventos[0]).toMatchObject({ texto: TEXTO, creadoEn: AHORA });
    });

    it.each([null, "0"])("con el ajuste en %s devuelve false sin evento", async (valor) => {
      const id = await crear();
      if (valor !== null) {
        await guardarAjuste(db, AJUSTE_INCIDENCIAS_ACTIVO, valor, AHORA);
      }

      expect(await apagarAgentePorRegresion(db, { incidenciaId: id, texto: TEXTO })).toBe(false);
      expect(await obtenerAjuste(db, AJUSTE_INCIDENCIAS_ACTIVO)).toBe(valor);
      expect(await apagados(id)).toEqual([]);
    });

    it("dos llamadas simultaneas dan exactamente un true y un evento", async () => {
      const primera = await crear();
      const segunda = await crear();
      await guardarAjuste(db, AJUSTE_INCIDENCIAS_ACTIVO, "1", AHORA);

      const resultados = await Promise.all([
        apagarAgentePorRegresion(db, { incidenciaId: primera, texto: TEXTO }),
        apagarAgentePorRegresion(db, { incidenciaId: segunda, texto: TEXTO }),
      ]);

      expect(resultados.filter(Boolean)).toHaveLength(1);
      expect([...(await apagados(primera)), ...(await apagados(segunda))]).toHaveLength(1);
    });

    it("si el evento no se puede insertar el agente sigue activo", async () => {
      const id = await crear();
      await guardarAjuste(db, AJUSTE_INCIDENCIAS_ACTIVO, "1", AHORA);

      await expect(
        apagarAgentePorRegresion(db, { incidenciaId: id, texto: "x".repeat(501) }),
      ).rejects.toThrow();

      expect(await obtenerAjuste(db, AJUSTE_INCIDENCIAS_ACTIVO)).toBe("1");
      expect(await apagados(id)).toEqual([]);
    });
  });
});
