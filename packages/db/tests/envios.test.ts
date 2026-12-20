import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  RESERVA_CADUCA_MINUTOS,
  marcarEnvioEnviado,
  marcarEnvioFallido,
  obtenerEnvio,
  reservarEnvio,
} from "../src/queries/envios";
import { envios } from "../src/schema";
import {
  insertarEmpresa,
  insertarOferta,
  openTestDb,
  truncateTables,
  type Db,
  type TestDb,
} from "./helpers";

const AHORA = new Date("2026-04-10T10:00:00.000Z");

describe.skipIf(!process.env.TEST_DATABASE_URL)("queries de envios", () => {
  let base: TestDb;
  let db: Db;
  let empresaId: number;

  beforeAll(async () => {
    base = await openTestDb();
    db = base.db;
  }, 60_000);

  beforeEach(async () => {
    await truncateTables(db);
    empresaId = await insertarEmpresa(db, {
      nombre: "Acme",
      estado: "aprobada",
      ats: "greenhouse",
      atsSlug: "acme",
    });
  });

  afterAll(async () => {
    await base.close();
  });

  it("reserva un envio por oferta y lo marca como enviado", async () => {
    const ofertaId = await insertarOferta(db, { empresaId, idExterno: "1" });

    const reserva = await reservarEnvio(db, {
      destino: { tipo: "oferta", ofertaId },
      destinatario: "  RRHH@Example.INVALID ",
      origenDestinatario: "oferta",
      asunto: "Candidatura DevOps",
      aprobadoEn: AHORA,
      ahora: AHORA,
      maxEnviosDia: 10,
      pausaMinimaMinutos: 10,
    });

    expect(reserva).toEqual({ estado: "reservado", envioId: expect.any(Number) });
    if (reserva.estado !== "reservado") {
      throw new Error("Reserva esperada");
    }

    const reservado = await obtenerEnvio(db, reserva.envioId);
    expect(reservado).toMatchObject({
      ofertaId,
      empresaId: null,
      destinatario: "rrhh@example.invalid",
      origenDestinatario: "oferta",
      asunto: "Candidatura DevOps",
      estado: "pendiente",
      aprobadoEn: AHORA,
      reservadoEn: AHORA,
      enviadoEn: null,
      error: null,
    });

    const enviadoEn = new Date("2026-04-10T10:00:05.000Z");
    await marcarEnvioEnviado(db, reserva.envioId, enviadoEn);

    const enviado = await obtenerEnvio(db, reserva.envioId);
    expect(enviado).toMatchObject({
      estado: "enviado",
      reservadoEn: null,
      enviadoEn,
      error: null,
    });
  });

  it("reserva un envio por empresa y lo marca como fallido con mensaje", async () => {
    const reserva = await reservarEnvio(db, {
      destino: { tipo: "empresa", empresaId },
      destinatario: "talento@example.invalid",
      origenDestinatario: "manual",
      asunto: "Candidatura espontanea",
      aprobadoEn: AHORA,
      ahora: AHORA,
      maxEnviosDia: 10,
      pausaMinimaMinutos: 10,
    });

    expect(reserva.estado).toBe("reservado");
    if (reserva.estado !== "reservado") {
      throw new Error("Reserva esperada");
    }

    await marcarEnvioFallido(db, reserva.envioId, "Error SMTP 550");

    const fallido = await obtenerEnvio(db, reserva.envioId);
    expect(fallido).toMatchObject({
      ofertaId: null,
      empresaId,
      estado: "fallido",
      reservadoEn: null,
      enviadoEn: null,
      error: "Error SMTP 550",
    });
  });

  describe("tope diario (dia UTC)", () => {
    it("rechaza al superar maxEnviosDia y deja la fila pendiente sin perderla", async () => {
      const oferta1 = await insertarOferta(db, { empresaId, idExterno: "1" });
      const oferta2 = await insertarOferta(db, { empresaId, idExterno: "2" });

      const r1 = await reservarEnvio(db, {
        destino: { tipo: "oferta", ofertaId: oferta1 },
        destinatario: "uno@example.invalid",
        origenDestinatario: "oferta",
        asunto: "Uno",
        aprobadoEn: AHORA,
        ahora: new Date("2026-04-10T08:00:00.000Z"),
        maxEnviosDia: 1,
        pausaMinimaMinutos: 0,
      });
      if (r1.estado !== "reservado") throw new Error("Se esperaba reservado");
      await marcarEnvioEnviado(db, r1.envioId, new Date("2026-04-10T08:00:02.000Z"));

      const r2 = await reservarEnvio(db, {
        destino: { tipo: "oferta", ofertaId: oferta2 },
        destinatario: "dos@example.invalid",
        origenDestinatario: "oferta",
        asunto: "Dos",
        aprobadoEn: AHORA,
        ahora: new Date("2026-04-10T09:00:00.000Z"),
        maxEnviosDia: 1,
        pausaMinimaMinutos: 0,
      });

      expect(r2).toEqual({
        estado: "tope_diario",
        envioId: expect.any(Number),
        enviadosHoy: 1,
        maximo: 1,
      });
      if (r2.estado !== "tope_diario") throw new Error("Se esperaba tope_diario");

      const pendiente = await obtenerEnvio(db, r2.envioId);
      expect(pendiente).toMatchObject({
        ofertaId: oferta2,
        estado: "pendiente",
        reservadoEn: null,
        enviadoEn: null,
      });

      // Al dia UTC siguiente, la misma fila pendiente se puede reservar y enviar sin duplicar.
      const r2DiaSiguiente = await reservarEnvio(db, {
        destino: { tipo: "oferta", ofertaId: oferta2 },
        destinatario: "dos@example.invalid",
        origenDestinatario: "oferta",
        asunto: "Dos",
        aprobadoEn: AHORA,
        ahora: new Date("2026-04-11T00:00:01.000Z"),
        maxEnviosDia: 1,
        pausaMinimaMinutos: 0,
      });

      expect(r2DiaSiguiente).toEqual({ estado: "reservado", envioId: r2.envioId });
      const filasOferta2 = await db
        .select()
        .from(envios)
        .where(eq(envios.ofertaId, oferta2));
      expect(filasOferta2).toHaveLength(1);
    });

    it("no cuenta envios del dia UTC anterior ni envios fallidos", async () => {
      const ofertaAyer = await insertarOferta(db, { empresaId, idExterno: "ayer" });
      const ofertaFallida = await insertarOferta(db, { empresaId, idExterno: "fallida" });
      const ofertaHoy = await insertarOferta(db, { empresaId, idExterno: "hoy" });

      await db.insert(envios).values({
        ofertaId: ofertaAyer,
        destinatario: "ayer@example.invalid",
        origenDestinatario: "oferta",
        asunto: "Ayer",
        estado: "enviado",
        enviadoEn: new Date("2026-04-09T23:59:59.999Z"),
      });
      await db.insert(envios).values({
        ofertaId: ofertaFallida,
        destinatario: "fallida@example.invalid",
        origenDestinatario: "oferta",
        asunto: "Fallida",
        estado: "fallido",
        error: "Rechazado",
      });

      const rHoy = await reservarEnvio(db, {
        destino: { tipo: "oferta", ofertaId: ofertaHoy },
        destinatario: "hoy@example.invalid",
        origenDestinatario: "oferta",
        asunto: "Hoy",
        aprobadoEn: new Date("2026-04-10T00:00:00.000Z"),
        ahora: new Date("2026-04-10T00:00:00.000Z"),
        maxEnviosDia: 1,
        pausaMinimaMinutos: 0,
      });

      expect(rHoy.estado).toBe("reservado");
    });
  });

  describe("pausa minima entre envios", () => {
    it("rechaza dentro de la pausa minima, incluso cruzando medianoche UTC, y permite tras cumplirla", async () => {
      const oferta1 = await insertarOferta(db, { empresaId, idExterno: "p1" });
      const oferta2 = await insertarOferta(db, { empresaId, idExterno: "p2" });

      await db.insert(envios).values({
        ofertaId: oferta1,
        destinatario: "p1@example.invalid",
        origenDestinatario: "oferta",
        asunto: "P1",
        estado: "enviado",
        enviadoEn: new Date("2026-04-09T23:55:00.000Z"),
      });

      const antes = await reservarEnvio(db, {
        destino: { tipo: "oferta", ofertaId: oferta2 },
        destinatario: "p2@example.invalid",
        origenDestinatario: "oferta",
        asunto: "P2",
        aprobadoEn: new Date("2026-04-10T00:02:00.000Z"),
        ahora: new Date("2026-04-10T00:02:00.000Z"),
        maxEnviosDia: 10,
        pausaMinimaMinutos: 10,
      });

      expect(antes).toEqual({
        estado: "pausa_minima",
        envioId: expect.any(Number),
        ultimaActividad: new Date("2026-04-09T23:55:00.000Z"),
        pausaMinimaMinutos: 10,
      });

      const despues = await reservarEnvio(db, {
        destino: { tipo: "oferta", ofertaId: oferta2 },
        destinatario: "p2@example.invalid",
        origenDestinatario: "oferta",
        asunto: "P2",
        aprobadoEn: new Date("2026-04-10T00:05:00.000Z"),
        ahora: new Date("2026-04-10T00:05:00.000Z"),
        maxEnviosDia: 10,
        pausaMinimaMinutos: 10,
      });

      expect(despues.estado).toBe("reservado");
    });
  });

  describe("duplicados y reservas en curso", () => {
    it("detecta duplicado cuando ya esta enviado o fallido y en_curso cuando esta reservado", async () => {
      const oferta1 = await insertarOferta(db, { empresaId, idExterno: "d1" });
      const oferta2 = await insertarOferta(db, { empresaId, idExterno: "d2" });

      const r1 = await reservarEnvio(db, {
        destino: { tipo: "oferta", ofertaId: oferta1 },
        destinatario: "rrhh@example.invalid",
        origenDestinatario: "oferta",
        asunto: "D1",
        aprobadoEn: AHORA,
        ahora: AHORA,
        maxEnviosDia: 10,
        pausaMinimaMinutos: 0,
      });
      if (r1.estado !== "reservado") throw new Error("Se esperaba reservado");

      const enCurso = await reservarEnvio(db, {
        destino: { tipo: "oferta", ofertaId: oferta1 },
        destinatario: "RRHH@example.invalid",
        origenDestinatario: "oferta",
        asunto: "D1",
        aprobadoEn: AHORA,
        ahora: AHORA,
        maxEnviosDia: 10,
        pausaMinimaMinutos: 0,
      });
      expect(enCurso).toEqual({ estado: "en_curso", envioId: r1.envioId });

      await marcarEnvioEnviado(db, r1.envioId, AHORA);

      const duplicadoEnviado = await reservarEnvio(db, {
        destino: { tipo: "oferta", ofertaId: oferta1 },
        destinatario: "rrhh@example.invalid",
        origenDestinatario: "oferta",
        asunto: "D1",
        aprobadoEn: AHORA,
        ahora: AHORA,
        maxEnviosDia: 10,
        pausaMinimaMinutos: 0,
      });
      expect(duplicadoEnviado).toEqual({
        estado: "duplicado",
        envioId: r1.envioId,
        estadoActual: "enviado",
      });

      await db.insert(envios).values({
        ofertaId: oferta2,
        destinatario: "fallo@example.invalid",
        origenDestinatario: "oferta",
        asunto: "D2",
        estado: "fallido",
        error: "Error previo",
      });

      const duplicadoFallido = await reservarEnvio(db, {
        destino: { tipo: "oferta", ofertaId: oferta2 },
        destinatario: "fallo@example.invalid",
        origenDestinatario: "oferta",
        asunto: "D2",
        aprobadoEn: AHORA,
        ahora: AHORA,
        maxEnviosDia: 10,
        pausaMinimaMinutos: 0,
      });
      expect(duplicadoFallido).toMatchObject({
        estado: "duplicado",
        estadoActual: "fallido",
      });
    });
  });

  describe("atomicidad ante concurrencia", () => {
    it("dos reservas simultaneas con 1 hueco de tope diario conceden exactamente una", async () => {
      const oferta1 = await insertarOferta(db, { empresaId, idExterno: "c1" });
      const oferta2 = await insertarOferta(db, { empresaId, idExterno: "c2" });

      const [res1, res2] = await Promise.all([
        reservarEnvio(db, {
          destino: { tipo: "oferta", ofertaId: oferta1 },
          destinatario: "c1@example.invalid",
          origenDestinatario: "oferta",
          asunto: "C1",
          aprobadoEn: AHORA,
          ahora: AHORA,
          maxEnviosDia: 1,
          pausaMinimaMinutos: 0,
        }),
        reservarEnvio(db, {
          destino: { tipo: "oferta", ofertaId: oferta2 },
          destinatario: "c2@example.invalid",
          origenDestinatario: "oferta",
          asunto: "C2",
          aprobadoEn: AHORA,
          ahora: AHORA,
          maxEnviosDia: 1,
          pausaMinimaMinutos: 0,
        }),
      ]);

      const estados = [res1.estado, res2.estado].sort();
      expect(estados).toEqual(["reservado", "tope_diario"]);
    });

    it("dos reservas simultaneas para ofertas distintas respetan la pausa minima", async () => {
      const oferta1 = await insertarOferta(db, { empresaId, idExterno: "cp1" });
      const oferta2 = await insertarOferta(db, { empresaId, idExterno: "cp2" });

      const [res1, res2] = await Promise.all([
        reservarEnvio(db, {
          destino: { tipo: "oferta", ofertaId: oferta1 },
          destinatario: "cp1@example.invalid",
          origenDestinatario: "oferta",
          asunto: "CP1",
          aprobadoEn: AHORA,
          ahora: AHORA,
          maxEnviosDia: 10,
          pausaMinimaMinutos: 10,
        }),
        reservarEnvio(db, {
          destino: { tipo: "oferta", ofertaId: oferta2 },
          destinatario: "cp2@example.invalid",
          origenDestinatario: "oferta",
          asunto: "CP2",
          aprobadoEn: AHORA,
          ahora: AHORA,
          maxEnviosDia: 10,
          pausaMinimaMinutos: 10,
        }),
      ]);

      const estados = [res1.estado, res2.estado].sort();
      expect(estados).toEqual(["pausa_minima", "reservado"]);
    });

    it("dos reservas simultaneas para la misma oferta y destinatario conceden exactamente una", async () => {
      const ofertaId = await insertarOferta(db, { empresaId, idExterno: "misma" });

      const [res1, res2] = await Promise.all([
        reservarEnvio(db, {
          destino: { tipo: "oferta", ofertaId },
          destinatario: "misma@example.invalid",
          origenDestinatario: "oferta",
          asunto: "Misma",
          aprobadoEn: AHORA,
          ahora: AHORA,
          maxEnviosDia: 10,
          pausaMinimaMinutos: 0,
        }),
        reservarEnvio(db, {
          destino: { tipo: "oferta", ofertaId },
          destinatario: "misma@example.invalid",
          origenDestinatario: "oferta",
          asunto: "Misma",
          aprobadoEn: AHORA,
          ahora: AHORA,
          maxEnviosDia: 10,
          pausaMinimaMinutos: 0,
        }),
      ]);

      const estados = [res1.estado, res2.estado].sort();
      expect(estados).toEqual(["en_curso", "reservado"]);
    });
  });

  // Fecha `minutos` antes de AHORA (AHORA es las 10:00 UTC, asi que no cruza el dia).
  function minutosAntes(minutos: number): Date {
    return new Date(AHORA.getTime() - minutos * 60_000);
  }

  describe("reservas huerfanas caducadas", () => {
    async function insertarFila(
      valores: Partial<typeof envios.$inferInsert> & { ofertaId: number; destinatario: string },
    ): Promise<number> {
      const [fila] = await db
        .insert(envios)
        .values({
          origenDestinatario: "oferta",
          asunto: "Candidatura de prueba",
          estado: "pendiente",
          ...valores,
        })
        .returning({ id: envios.id });
      if (!fila) {
        throw new Error("[ERROR] insertarFila no devolvio ninguna fila");
      }
      return fila.id;
    }

    function solicitudOferta(
      ofertaId: number,
      destinatario: string,
      cambios: {
        aprobadoEn?: Date;
        maxEnviosDia?: number;
        pausaMinimaMinutos?: number;
      } = {},
    ) {
      return {
        destino: { tipo: "oferta" as const, ofertaId },
        destinatario,
        origenDestinatario: "oferta" as const,
        asunto: "Candidatura",
        aprobadoEn: cambios.aprobadoEn ?? AHORA,
        ahora: AHORA,
        maxEnviosDia: cambios.maxEnviosDia ?? 10,
        pausaMinimaMinutos: cambios.pausaMinimaMinutos ?? 0,
      };
    }

    it("exporta RESERVA_CADUCA_MINUTOS con valor 30", () => {
      expect(RESERVA_CADUCA_MINUTOS).toBe(30);
    });

    it("trata una pendiente reservada hace 31 min como huerfana: no es en_curso y se vuelve a reservar", async () => {
      const ofertaId = await insertarOferta(db, { empresaId, idExterno: "h31" });
      const huerfanaId = await insertarFila({
        ofertaId,
        destinatario: "h31@example.invalid",
        reservadoEn: minutosAntes(31),
      });

      const reserva = await reservarEnvio(
        db,
        solicitudOferta(ofertaId, "h31@example.invalid"),
      );

      expect(reserva).toEqual({ estado: "reservado", envioId: huerfanaId });
      expect(await obtenerEnvio(db, huerfanaId)).toMatchObject({
        estado: "pendiente",
        reservadoEn: AHORA,
        error: null,
      });
    });

    it("mantiene en_curso una pendiente reservada hace 29 min", async () => {
      const ofertaId = await insertarOferta(db, { empresaId, idExterno: "h29" });
      const reservaId = await insertarFila({
        ofertaId,
        destinatario: "h29@example.invalid",
        reservadoEn: minutosAntes(29),
      });

      const reserva = await reservarEnvio(
        db,
        solicitudOferta(ofertaId, "h29@example.invalid"),
      );

      expect(reserva).toEqual({ estado: "en_curso", envioId: reservaId });
    });

    it("una huerfana de 31 min no consume cupo del tope diario", async () => {
      const ofertaHuerfana = await insertarOferta(db, { empresaId, idExterno: "cupo31" });
      const ofertaNueva = await insertarOferta(db, { empresaId, idExterno: "cupo31b" });
      await insertarFila({
        ofertaId: ofertaHuerfana,
        destinatario: "cupo31@example.invalid",
        reservadoEn: minutosAntes(31),
      });

      const reserva = await reservarEnvio(
        db,
        solicitudOferta(ofertaNueva, "cupo31b@example.invalid", { maxEnviosDia: 1 }),
      );

      expect(reserva.estado).toBe("reservado");
    });

    it("una huerfana de 29 min sigue consumiendo cupo del tope diario", async () => {
      const ofertaHuerfana = await insertarOferta(db, { empresaId, idExterno: "cupo29" });
      const ofertaNueva = await insertarOferta(db, { empresaId, idExterno: "cupo29b" });
      await insertarFila({
        ofertaId: ofertaHuerfana,
        destinatario: "cupo29@example.invalid",
        reservadoEn: minutosAntes(29),
      });

      const reserva = await reservarEnvio(
        db,
        solicitudOferta(ofertaNueva, "cupo29b@example.invalid", { maxEnviosDia: 1 }),
      );

      expect(reserva).toEqual({
        estado: "tope_diario",
        envioId: expect.any(Number),
        enviadosHoy: 1,
        maximo: 1,
      });
    });

    it("una huerfana de 31 min no activa la pausa minima", async () => {
      const ofertaHuerfana = await insertarOferta(db, { empresaId, idExterno: "pausa31" });
      const ofertaNueva = await insertarOferta(db, { empresaId, idExterno: "pausa31b" });
      await insertarFila({
        ofertaId: ofertaHuerfana,
        destinatario: "pausa31@example.invalid",
        reservadoEn: minutosAntes(31),
      });

      const reserva = await reservarEnvio(
        db,
        solicitudOferta(ofertaNueva, "pausa31b@example.invalid", { pausaMinimaMinutos: 60 }),
      );

      expect(reserva.estado).toBe("reservado");
    });

    it("una huerfana de 29 min activa la pausa minima", async () => {
      const ofertaHuerfana = await insertarOferta(db, { empresaId, idExterno: "pausa29" });
      const ofertaNueva = await insertarOferta(db, { empresaId, idExterno: "pausa29b" });
      await insertarFila({
        ofertaId: ofertaHuerfana,
        destinatario: "pausa29@example.invalid",
        reservadoEn: minutosAntes(29),
      });

      const reserva = await reservarEnvio(
        db,
        solicitudOferta(ofertaNueva, "pausa29b@example.invalid", { pausaMinimaMinutos: 60 }),
      );

      expect(reserva.estado).toBe("pausa_minima");
    });
  });

  describe("reintento de envios fallidos con nueva aprobacion", () => {
    const APROBACION_ANTERIOR = new Date("2026-04-10T08:00:00.000Z");

    async function insertarFallido(
      ofertaId: number,
      destinatario: string,
      aprobadoEn: Date | null,
    ): Promise<number> {
      const [fila] = await db
        .insert(envios)
        .values({
          ofertaId,
          destinatario,
          origenDestinatario: "oferta",
          asunto: "Candidatura de prueba",
          estado: "fallido",
          error: "Error SMTP 550",
          aprobadoEn,
        })
        .returning({ id: envios.id });
      if (!fila) {
        throw new Error("[ERROR] insertarFallido no devolvio ninguna fila");
      }
      return fila.id;
    }

    function solicitudOferta(
      ofertaId: number,
      destinatario: string,
      cambios: { aprobadoEn?: Date; maxEnviosDia?: number; pausaMinimaMinutos?: number } = {},
    ) {
      return {
        destino: { tipo: "oferta" as const, ofertaId },
        destinatario,
        origenDestinatario: "oferta" as const,
        asunto: "Candidatura",
        aprobadoEn: cambios.aprobadoEn ?? AHORA,
        ahora: AHORA,
        maxEnviosDia: cambios.maxEnviosDia ?? 10,
        pausaMinimaMinutos: cambios.pausaMinimaMinutos ?? 0,
      };
    }

    it("reintenta un fallido cuando la aprobacion es posterior al aprobado_en de la fila", async () => {
      const ofertaId = await insertarOferta(db, { empresaId, idExterno: "re1" });
      const fallidoId = await insertarFallido(ofertaId, "re1@example.invalid", APROBACION_ANTERIOR);

      const reserva = await reservarEnvio(db, solicitudOferta(ofertaId, "re1@example.invalid"));

      expect(reserva).toEqual({ estado: "reservado", envioId: fallidoId });
      expect(await obtenerEnvio(db, fallidoId)).toMatchObject({
        estado: "pendiente",
        reservadoEn: AHORA,
        error: null,
      });
    });

    it.each([
      ["igual", new Date("2026-04-10T10:00:00.000Z")],
      ["anterior", new Date("2026-04-10T09:00:00.000Z")],
    ])(
      "mantiene duplicado fallido si la aprobacion es %s al aprobado_en de la fila",
      async (_, aprobadoEnSolicitud) => {
        const ofertaId = await insertarOferta(db, {
          empresaId,
          idExterno: `dup-${aprobadoEnSolicitud.toISOString()}`,
        });
        const fallidoId = await insertarFallido(
          ofertaId,
          "dup@example.invalid",
          new Date("2026-04-10T10:00:00.000Z"),
        );

        const reserva = await reservarEnvio(
          db,
          solicitudOferta(ofertaId, "dup@example.invalid", { aprobadoEn: aprobadoEnSolicitud }),
        );

        expect(reserva).toEqual({
          estado: "duplicado",
          envioId: fallidoId,
          estadoActual: "fallido",
        });
      },
    );

    it("mantiene duplicado fallido si la fila fallida no tiene aprobado_en", async () => {
      const ofertaId = await insertarOferta(db, { empresaId, idExterno: "sinap" });
      const fallidoId = await insertarFallido(ofertaId, "sinap@example.invalid", null);

      const reserva = await reservarEnvio(db, solicitudOferta(ofertaId, "sinap@example.invalid"));

      expect(reserva).toEqual({
        estado: "duplicado",
        envioId: fallidoId,
        estadoActual: "fallido",
      });
    });

    it("el reintento de un fallido respeta maxEnviosDia 0 y deja la fila sin reserva", async () => {
      const ofertaId = await insertarOferta(db, { empresaId, idExterno: "tope0" });
      const fallidoId = await insertarFallido(ofertaId, "tope0@example.invalid", APROBACION_ANTERIOR);

      const reserva = await reservarEnvio(
        db,
        solicitudOferta(ofertaId, "tope0@example.invalid", { maxEnviosDia: 0 }),
      );

      expect(reserva).toEqual({
        estado: "tope_diario",
        envioId: fallidoId,
        enviadosHoy: 0,
        maximo: 0,
      });
      expect(await obtenerEnvio(db, fallidoId)).toMatchObject({ reservadoEn: null });
    });

    it("el reintento de un fallido respeta el cupo diario ya lleno", async () => {
      const ofertaEnviada = await insertarOferta(db, { empresaId, idExterno: "cupo-env" });
      const ofertaFallida = await insertarOferta(db, { empresaId, idExterno: "cupo-fal" });
      await db.insert(envios).values({
        ofertaId: ofertaEnviada,
        destinatario: "cupo-env@example.invalid",
        origenDestinatario: "oferta",
        asunto: "Enviada",
        estado: "enviado",
        enviadoEn: new Date("2026-04-10T08:00:00.000Z"),
      });
      const fallidoId = await insertarFallido(ofertaFallida, "cupo-fal@example.invalid", APROBACION_ANTERIOR);

      const reserva = await reservarEnvio(
        db,
        solicitudOferta(ofertaFallida, "cupo-fal@example.invalid", { maxEnviosDia: 1 }),
      );

      expect(reserva).toEqual({
        estado: "tope_diario",
        envioId: fallidoId,
        enviadosHoy: 1,
        maximo: 1,
      });
      expect(await obtenerEnvio(db, fallidoId)).toMatchObject({ reservadoEn: null });
    });

    it("el reintento de un fallido respeta la pausa minima", async () => {
      const ofertaEnviada = await insertarOferta(db, { empresaId, idExterno: "pausa-env" });
      const ofertaFallida = await insertarOferta(db, { empresaId, idExterno: "pausa-fal" });
      await db.insert(envios).values({
        ofertaId: ofertaEnviada,
        destinatario: "pausa-env@example.invalid",
        origenDestinatario: "oferta",
        asunto: "Enviada",
        estado: "enviado",
        enviadoEn: minutosAntes(5),
      });
      const fallidoId = await insertarFallido(ofertaFallida, "pausa-fal@example.invalid", APROBACION_ANTERIOR);

      const reserva = await reservarEnvio(
        db,
        solicitudOferta(ofertaFallida, "pausa-fal@example.invalid", { pausaMinimaMinutos: 10 }),
      );

      expect(reserva).toEqual({
        estado: "pausa_minima",
        envioId: fallidoId,
        ultimaActividad: minutosAntes(5),
        pausaMinimaMinutos: 10,
      });
    });
  });
});
