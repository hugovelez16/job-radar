import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import {
  captureSqlState,
  insertarEmpresa,
  insertarOferta,
  openTestDb,
  truncateTables,
  type Db,
  type TestDb,
} from "../../tests/helpers";
import { borradoresCandidatura, ofertas } from "../schema.js";
import {
  actualizarCuerpoBorrador,
  descartarBorrador,
  fijarMensajeBorrador,
  guardarBorrador,
  marcarBorradorEnviado,
  marcarEsperandoEdicion,
  consumirVersionBorrador,
  obtenerBorrador,
  obtenerBorradorEsperandoEdicion,
  obtenerOfertaParaCandidatura,
  renovarVersionBorrador,
} from "./borradores.js";

describe.skipIf(!process.env.TEST_DATABASE_URL)("queries de borradores de candidatura", () => {
  let base: TestDb;
  let db: Db;
  let empresaId: number;
  let ofertaId: number;

  beforeAll(async () => {
    base = await openTestDb();
    db = base.db;
  }, 60_000);

  beforeEach(async () => {
    await truncateTables(db);
    empresaId = await insertarEmpresa(db, { nombre: "Acme" });
    ofertaId = await insertarOferta(db, { empresaId, idExterno: "1", titulo: "Backend Node" });
  });

  afterAll(async () => {
    await base.close();
  });

  function datos(
    sobrescribir: Partial<{
      ofertaId: number;
      destinatario: string;
      asunto: string;
      cuerpo: string;
    }> = {},
  ) {
    return {
      ofertaId,
      destinatario: "rrhh@acme.example",
      asunto: "Candidatura: Backend Node",
      cuerpo: "Hola, me interesa la vacante.",
      ...sobrescribir,
    };
  }

  describe("guardarBorrador", () => {
    it("crea el borrador pendiente con los valores por defecto", async () => {
      const borrador = await guardarBorrador(db, datos());

      expect(borrador).toEqual(
        expect.objectContaining({
          ofertaId,
          destinatario: "rrhh@acme.example",
          asunto: "Candidatura: Backend Node",
          cuerpo: "Hola, me interesa la vacante.",
          estado: "pendiente",
          mensajeId: null,
          esperandoEdicion: false,
        }),
      );
      expect(borrador?.id).toEqual(expect.any(Number));
    });

    it("hace upsert por oferta: reemplaza datos y resetea estado, esperando_edicion y mensaje_id", async () => {
      await guardarBorrador(db, datos());
      await fijarMensajeBorrador(db, ofertaId, 4242);
      await marcarEsperandoEdicion(db, ofertaId);
      await descartarBorrador(db, ofertaId);

      const nuevo = await guardarBorrador(
        db,
        datos({ asunto: "Asunto nuevo", cuerpo: "Cuerpo nuevo", destinatario: "otro@acme.example" }),
      );

      expect(nuevo).toEqual(
        expect.objectContaining({
          ofertaId,
          destinatario: "otro@acme.example",
          asunto: "Asunto nuevo",
          cuerpo: "Cuerpo nuevo",
          estado: "pendiente",
          mensajeId: null,
          esperandoEdicion: false,
        }),
      );
      const filas = await db.select().from(borradoresCandidatura);
      expect(filas).toHaveLength(1);
    });

    it("resetea esperando_edicion y mensaje_id al regenerar un borrador pendiente", async () => {
      await guardarBorrador(db, datos());
      await fijarMensajeBorrador(db, ofertaId, 7);
      await marcarEsperandoEdicion(db, ofertaId);

      const nuevo = await guardarBorrador(db, datos({ cuerpo: "Otro cuerpo" }));

      expect(nuevo?.mensajeId).toBeNull();
      expect(nuevo?.esperandoEdicion).toBe(false);
      expect(nuevo?.cuerpo).toBe("Otro cuerpo");
    });

    it("devuelve null y no toca la fila si el borrador ya esta enviado", async () => {
      await guardarBorrador(db, datos());
      await marcarBorradorEnviado(db, ofertaId);

      const resultado = await guardarBorrador(db, datos({ cuerpo: "No debe guardarse" }));

      expect(resultado).toBeNull();
      const actual = await obtenerBorrador(db, ofertaId);
      expect(actual?.estado).toBe("enviado");
      expect(actual?.cuerpo).toBe("Hola, me interesa la vacante.");
    });
  });

  describe("obtenerBorrador", () => {
    it("devuelve el borrador de la oferta", async () => {
      await guardarBorrador(db, datos());

      const borrador = await obtenerBorrador(db, ofertaId);

      expect(borrador).toEqual(expect.objectContaining({ ofertaId, estado: "pendiente" }));
    });

    it("devuelve null si no hay borrador", async () => {
      expect(await obtenerBorrador(db, ofertaId)).toBeNull();
    });
  });

  describe("fijarMensajeBorrador", () => {
    it("guarda el id del mensaje de Telegram", async () => {
      await guardarBorrador(db, datos());

      await fijarMensajeBorrador(db, ofertaId, 9001);

      expect((await obtenerBorrador(db, ofertaId))?.mensajeId).toBe(9001);
    });

    it("no falla si el borrador no existe", async () => {
      await expect(fijarMensajeBorrador(db, ofertaId, 1)).resolves.toBeUndefined();
      expect(await obtenerBorrador(db, ofertaId)).toBeNull();
    });
  });

  describe("actualizarCuerpoBorrador", () => {
    it("reemplaza el cuerpo de un borrador pendiente, limpia esperando_edicion y deja el asunto", async () => {
      await guardarBorrador(db, datos());
      await marcarEsperandoEdicion(db, ofertaId);

      const resultado = await actualizarCuerpoBorrador(db, ofertaId, "Cuerpo editado");

      expect(resultado).toBe(true);
      const borrador = await obtenerBorrador(db, ofertaId);
      expect(borrador?.cuerpo).toBe("Cuerpo editado");
      expect(borrador?.esperandoEdicion).toBe(false);
      expect(borrador?.asunto).toBe("Candidatura: Backend Node");
    });

    it("devuelve false y no cambia nada si el borrador no esta pendiente", async () => {
      await guardarBorrador(db, datos());
      await descartarBorrador(db, ofertaId);

      const resultado = await actualizarCuerpoBorrador(db, ofertaId, "Cuerpo editado");

      expect(resultado).toBe(false);
      expect((await obtenerBorrador(db, ofertaId))?.cuerpo).toBe("Hola, me interesa la vacante.");
    });

    it("devuelve false si el borrador no existe", async () => {
      expect(await actualizarCuerpoBorrador(db, ofertaId, "x")).toBe(false);
    });
  });

  describe("marcarEsperandoEdicion y obtenerBorradorEsperandoEdicion", () => {
    it("marca el borrador pendiente y lo devuelve como esperando edicion", async () => {
      await guardarBorrador(db, datos());

      expect(await marcarEsperandoEdicion(db, ofertaId)).toBe(true);

      const esperando = await obtenerBorradorEsperandoEdicion(db);
      expect(esperando).toEqual(expect.objectContaining({ ofertaId, esperandoEdicion: true }));
    });

    it("deja esperando_edicion en false en los demas borradores", async () => {
      const otraOferta = await insertarOferta(db, { empresaId, idExterno: "2", titulo: "Otra" });
      await guardarBorrador(db, datos());
      await guardarBorrador(db, datos({ ofertaId: otraOferta }));
      await marcarEsperandoEdicion(db, ofertaId);

      expect(await marcarEsperandoEdicion(db, otraOferta)).toBe(true);

      expect((await obtenerBorrador(db, ofertaId))?.esperandoEdicion).toBe(false);
      expect((await obtenerBorrador(db, otraOferta))?.esperandoEdicion).toBe(true);
      const esperando = await obtenerBorradorEsperandoEdicion(db);
      expect(esperando?.ofertaId).toBe(otraOferta);
    });

    it("devuelve false si el borrador no esta pendiente y no marca nada", async () => {
      await guardarBorrador(db, datos());
      await marcarBorradorEnviado(db, ofertaId);

      expect(await marcarEsperandoEdicion(db, ofertaId)).toBe(false);
      expect(await obtenerBorradorEsperandoEdicion(db)).toBeNull();
    });

    it("devuelve false si el borrador no existe", async () => {
      expect(await marcarEsperandoEdicion(db, ofertaId)).toBe(false);
    });

    it("obtenerBorradorEsperandoEdicion devuelve null si ninguno espera", async () => {
      await guardarBorrador(db, datos());

      expect(await obtenerBorradorEsperandoEdicion(db)).toBeNull();
    });
  });

  describe("descartarBorrador", () => {
    it("pasa un borrador pendiente a descartado y limpia esperando_edicion", async () => {
      await guardarBorrador(db, datos());
      await marcarEsperandoEdicion(db, ofertaId);

      expect(await descartarBorrador(db, ofertaId)).toBe(true);

      const borrador = await obtenerBorrador(db, ofertaId);
      expect(borrador?.estado).toBe("descartado");
      expect(borrador?.esperandoEdicion).toBe(false);
    });

    it("devuelve false si ya esta enviado o descartado, o no existe", async () => {
      await guardarBorrador(db, datos());
      await marcarBorradorEnviado(db, ofertaId);

      expect(await descartarBorrador(db, ofertaId)).toBe(false);
      expect((await obtenerBorrador(db, ofertaId))?.estado).toBe("enviado");
      expect(await descartarBorrador(db, ofertaId + 999)).toBe(false);
    });
  });

  describe("marcarBorradorEnviado", () => {
    it("pasa un borrador pendiente a enviado", async () => {
      await guardarBorrador(db, datos());

      expect(await marcarBorradorEnviado(db, ofertaId)).toBe(true);

      expect((await obtenerBorrador(db, ofertaId))?.estado).toBe("enviado");
    });

    it("devuelve false si el borrador no esta pendiente", async () => {
      await guardarBorrador(db, datos());
      await descartarBorrador(db, ofertaId);

      expect(await marcarBorradorEnviado(db, ofertaId)).toBe(false);
      expect((await obtenerBorrador(db, ofertaId))?.estado).toBe("descartado");
    });

    it("devuelve false si el borrador no existe", async () => {
      expect(await marcarBorradorEnviado(db, ofertaId)).toBe(false);
    });

    it("no se puede marcar enviado dos veces", async () => {
      await guardarBorrador(db, datos());
      expect(await marcarBorradorEnviado(db, ofertaId)).toBe(true);

      expect(await marcarBorradorEnviado(db, ofertaId)).toBe(false);
    });
  });

  describe("obtenerOfertaParaCandidatura", () => {
    it("devuelve id, titulo, empresa y texto de la oferta", async () => {
      await db
        .update(ofertas)
        .set({ texto: "Escribe a rrhh@acme.example" })
        .where(eq(ofertas.id, ofertaId));

      const oferta = await obtenerOfertaParaCandidatura(db, ofertaId);

      expect(oferta).toEqual({
        id: ofertaId,
        titulo: "Backend Node",
        empresa: "Acme",
        texto: "Escribe a rrhh@acme.example",
      });
    });

    it("devuelve null si la oferta no existe", async () => {
      expect(await obtenerOfertaParaCandidatura(db, ofertaId + 999)).toBeNull();
    });
  });

  describe("restricciones", () => {
    it("rechaza con CHECK (23514) un destinatario sin normalizar", async () => {
      const sqlState = await captureSqlState(
        guardarBorrador(db, datos({ destinatario: "RRHH@Acme.example" })),
      );

      expect(sqlState).toBe("23514");
    });

    it("rechaza con CHECK (23514) un destinatario con espacios en los bordes", async () => {
      const sqlState = await captureSqlState(
        guardarBorrador(db, datos({ destinatario: " rrhh@acme.example " })),
      );

      expect(sqlState).toBe("23514");
    });

    it("rechaza con CHECK (23514) un destinatario vacio", async () => {
      const sqlState = await captureSqlState(guardarBorrador(db, datos({ destinatario: "" })));

      expect(sqlState).toBe("23514");
    });

    it("borra el borrador en cascada al borrar la oferta", async () => {
      await guardarBorrador(db, datos());

      await db.delete(ofertas).where(eq(ofertas.id, ofertaId));

      expect(await db.select().from(borradoresCandidatura)).toHaveLength(0);
    });
  });

  describe("version del borrador", () => {
    it("un borrador nuevo empieza en version 1", async () => {
      const borrador = await guardarBorrador(db, datos());

      expect(borrador?.version).toBe(1);
    });

    it("guardarBorrador sobre un borrador pendiente sube la version en 1 cada vez", async () => {
      await guardarBorrador(db, datos());

      const segundo = await guardarBorrador(db, datos({ cuerpo: "Nuevo" }));
      const tercero = await guardarBorrador(db, datos({ cuerpo: "Otro" }));

      expect(segundo?.version).toBe(2);
      expect(tercero?.version).toBe(3);
    });

    it("guardarBorrador sobre un borrador descartado sube la version", async () => {
      await guardarBorrador(db, datos());
      await descartarBorrador(db, ofertaId);

      const reemplazado = await guardarBorrador(db, datos());

      expect(reemplazado?.version).toBe(2);
      expect(reemplazado?.estado).toBe("pendiente");
    });

    it("guardarBorrador sobre un borrador enviado no toca la version", async () => {
      await guardarBorrador(db, datos());
      await marcarBorradorEnviado(db, ofertaId);

      await guardarBorrador(db, datos({ cuerpo: "No debe guardarse" }));

      expect((await obtenerBorrador(db, ofertaId))?.version).toBe(1);
    });

    it("actualizarCuerpoBorrador sube la version", async () => {
      await guardarBorrador(db, datos());

      await actualizarCuerpoBorrador(db, ofertaId, "Cuerpo editado");

      expect((await obtenerBorrador(db, ofertaId))?.version).toBe(2);
    });

    it("actualizarCuerpoBorrador sobre un borrador no pendiente no sube la version", async () => {
      await guardarBorrador(db, datos());
      await descartarBorrador(db, ofertaId);

      await actualizarCuerpoBorrador(db, ofertaId, "Cuerpo editado");

      expect((await obtenerBorrador(db, ofertaId))?.version).toBe(1);
    });
  });

  describe("consumirVersionBorrador", () => {
    it("con la version vigente devuelve la fila con version + 1 y el cuerpo actual", async () => {
      await guardarBorrador(db, datos());

      const consumido = await consumirVersionBorrador(db, ofertaId, 1);

      expect(consumido).toEqual(
        expect.objectContaining({
          ofertaId,
          estado: "pendiente",
          cuerpo: "Hola, me interesa la vacante.",
          version: 2,
        }),
      );
      expect((await obtenerBorrador(db, ofertaId))?.version).toBe(2);
    });

    it("una segunda consumicion con la misma version devuelve null", async () => {
      await guardarBorrador(db, datos());
      await consumirVersionBorrador(db, ofertaId, 1);

      expect(await consumirVersionBorrador(db, ofertaId, 1)).toBeNull();
      expect((await obtenerBorrador(db, ofertaId))?.version).toBe(2);
    });

    it("con una version distinta de la vigente devuelve null y no cambia la fila", async () => {
      await guardarBorrador(db, datos());
      await actualizarCuerpoBorrador(db, ofertaId, "Cuerpo editado");

      expect(await consumirVersionBorrador(db, ofertaId, 1)).toBeNull();
      expect(await consumirVersionBorrador(db, ofertaId, 0)).toBeNull();
      const actual = await obtenerBorrador(db, ofertaId);
      expect(actual?.version).toBe(2);
      expect(actual?.cuerpo).toBe("Cuerpo editado");
    });

    it("un borrador no pendiente devuelve null aunque la version coincida", async () => {
      await guardarBorrador(db, datos());
      await descartarBorrador(db, ofertaId);

      expect(await consumirVersionBorrador(db, ofertaId, 1)).toBeNull();
      expect((await obtenerBorrador(db, ofertaId))?.version).toBe(1);
    });

    it("una oferta sin borrador devuelve null", async () => {
      expect(await consumirVersionBorrador(db, ofertaId, 1)).toBeNull();
    });

    it("dos consumos concurrentes con la misma version: solo uno gana", async () => {
      await guardarBorrador(db, datos());

      const resultados = await Promise.all([
        consumirVersionBorrador(db, ofertaId, 1),
        consumirVersionBorrador(db, ofertaId, 1),
      ]);

      expect(resultados.filter((r) => r !== null)).toHaveLength(1);
      expect((await obtenerBorrador(db, ofertaId))?.version).toBe(2);
    });
  });

  describe("renovarVersionBorrador", () => {
    it("sube la version de un borrador pendiente y devuelve la fila", async () => {
      await guardarBorrador(db, datos());

      const renovado = await renovarVersionBorrador(db, ofertaId);

      expect(renovado).toEqual(
        expect.objectContaining({ ofertaId, estado: "pendiente", version: 2 }),
      );
      expect((await obtenerBorrador(db, ofertaId))?.version).toBe(2);
    });

    it("invalida el boton emitido antes de la renovacion", async () => {
      await guardarBorrador(db, datos());

      await renovarVersionBorrador(db, ofertaId);

      expect(await consumirVersionBorrador(db, ofertaId, 1)).toBeNull();
      expect(await consumirVersionBorrador(db, ofertaId, 2)).not.toBeNull();
    });

    it("sobre un borrador no pendiente devuelve null y no cambia la version", async () => {
      await guardarBorrador(db, datos());
      await marcarBorradorEnviado(db, ofertaId);

      expect(await renovarVersionBorrador(db, ofertaId)).toBeNull();
      expect((await obtenerBorrador(db, ofertaId))?.version).toBe(1);
    });

    it("sobre una oferta sin borrador devuelve null", async () => {
      expect(await renovarVersionBorrador(db, ofertaId)).toBeNull();
    });
  });
});
