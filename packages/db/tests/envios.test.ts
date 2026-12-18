import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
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
});
