import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  insertarEmpresa,
  insertarOferta,
  insertarPuntuacion,
  openTestDb,
  truncateTables,
  type Db,
  type TestDb,
} from "../../tests/helpers";
import { asistenteMensajes, estadosOferta, type DesglosePuntuacion } from "../schema";
import { crearPropuesta, registrarMensaje } from "./asistente";
import {
  buscarOfertasAsistente,
  contarOfertasAsistente,
  finalizarMensajeAsistente,
  listarMensajesSesionAsistente,
  listarPropuestasPendientesSesion,
  obtenerPuntuacionAsistente,
  resumirSesionAsistente,
} from "./asistente-lectura";

const AHORA = new Date("2026-12-20T12:00:00.000Z");
const DIA_MS = 24 * 60 * 60 * 1000;

interface DatosOferta {
  titulo?: string;
  empresa?: string;
  ubicacion?: string | null;
  texto?: string;
  primeraVez?: Date;
  desaparecida?: boolean;
  estado?: "nueva" | "interesa" | "aplicada" | "entrevista" | "descartada" | "rechazada_por_agente";
  puntuacion?: number;
}

async function crearOferta(db: Db, datos: DatosOferta = {}): Promise<number> {
  const empresaId = await insertarEmpresa(db, { nombre: datos.empresa ?? "Acme" });
  const id = await insertarOferta(db, {
    empresaId,
    idExterno: randomUUID(),
    titulo: datos.titulo ?? "Ingeniero backend",
    ubicacion: datos.ubicacion ?? null,
    texto: datos.texto ?? "Descripcion neutra",
    ...(datos.primeraVez ? { primeraVez: datos.primeraVez } : {}),
    ...(datos.desaparecida ? { desaparecida: true } : {}),
  });
  if (datos.estado) {
    await db.insert(estadosOferta).values({ ofertaId: id, estado: datos.estado });
  }
  if (datos.puntuacion !== undefined) {
    await insertarPuntuacion(db, { ofertaId: id, puntuacion: datos.puntuacion });
  }
  return id;
}

describe.skipIf(!process.env.TEST_DATABASE_URL)("consultas de lectura del asistente", () => {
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

  describe("buscarOfertasAsistente", () => {
    it("filtra por texto en titulo y empresa, escapando comodines", async () => {
      const a = await crearOferta(db, { titulo: "Ingeniero Rust", empresa: "Alfa" });
      const b = await crearOferta(db, { titulo: "Analista", empresa: "Rustaceos SL" });
      await crearOferta(db, { titulo: "Disenador", empresa: "Beta" });
      await crearOferta(db, { titulo: "Ventas 100% remoto", empresa: "Gamma" });

      const r = await buscarOfertasAsistente(db, { texto: "rust", orden: "fecha", limite: 10 });
      expect(r.map((o) => o.id).sort()).toEqual([a, b].sort());

      const comodin = await buscarOfertasAsistente(db, { texto: "%", orden: "fecha", limite: 10 });
      expect(comodin).toHaveLength(1);
      expect(comodin[0]?.titulo).toBe("Ventas 100% remoto");
    });

    it("devuelve los campos esperados con estado efectivo nueva", async () => {
      const id = await crearOferta(db, {
        titulo: "Dev",
        empresa: "Acme",
        ubicacion: "Madrid",
        primeraVez: AHORA,
        puntuacion: 70,
      });
      const [fila] = await buscarOfertasAsistente(db, { orden: "fecha", limite: 5 });
      expect(fila).toEqual({
        id,
        titulo: "Dev",
        empresa: "Acme",
        ubicacion: "Madrid",
        modalidad: expect.any(String),
        estado: "nueva",
        puntuacion: 70,
        vistaPrimeraVez: AHORA,
      });
    });

    it("filtra por estado efectivo y excluye desaparecidas", async () => {
      const nueva = await crearOferta(db, {});
      await crearOferta(db, { estado: "interesa" });
      await crearOferta(db, { desaparecida: true });
      const r = await buscarOfertasAsistente(db, { estado: "nueva", orden: "fecha", limite: 10 });
      expect(r.map((o) => o.id)).toEqual([nueva]);
      const todas = await buscarOfertasAsistente(db, { orden: "fecha", limite: 10 });
      expect(todas).toHaveLength(2);
    });

    it("filtra por rango de puntuacion mas reciente y deja fuera las no puntuadas", async () => {
      const baja = await crearOferta(db, { puntuacion: 20 });
      const media = await crearOferta(db, { puntuacion: 60 });
      const alta = await crearOferta(db, { puntuacion: 90 });
      await crearOferta(db, {});
      // Una puntuacion posterior sustituye a la anterior.
      await insertarPuntuacion(db, { ofertaId: baja, puntuacion: 95 });

      const r = await buscarOfertasAsistente(db, {
        puntuacionMin: 50,
        puntuacionMax: 92,
        orden: "puntuacion",
        limite: 10,
      });
      expect(r.map((o) => o.id)).toEqual([alta, media]);
      const min = await buscarOfertasAsistente(db, {
        puntuacionMin: 90,
        orden: "puntuacion",
        limite: 10,
      });
      expect(min.map((o) => o.id)).toEqual([baja, alta]);
    });

    it("filtra por modalidad calculada y respeta el limite", async () => {
      const remota = await crearOferta(db, { ubicacion: "Remoto", titulo: "A" });
      await crearOferta(db, { ubicacion: "Madrid", titulo: "B", texto: "Trabajo en oficina" });
      const remota2 = await crearOferta(db, { ubicacion: "Remote", titulo: "C" });
      const r = await buscarOfertasAsistente(db, {
        modalidad: "remoto",
        orden: "fecha",
        limite: 10,
      });
      expect(r.map((o) => o.id).sort()).toEqual([remota, remota2].sort());
      expect(r.every((o) => o.modalidad === "remoto")).toBe(true);
      const uno = await buscarOfertasAsistente(db, { modalidad: "remoto", orden: "fecha", limite: 1 });
      expect(uno).toHaveLength(1);
    });

    it("filtra por desde sobre primera_vez", async () => {
      await crearOferta(db, { primeraVez: new Date(AHORA.getTime() - 10 * DIA_MS) });
      const reciente = await crearOferta(db, { primeraVez: new Date(AHORA.getTime() - DIA_MS) });
      const r = await buscarOfertasAsistente(db, {
        desde: new Date(AHORA.getTime() - 3 * DIA_MS),
        orden: "fecha",
        limite: 10,
      });
      expect(r.map((o) => o.id)).toEqual([reciente]);
    });

    it("ordena por puntuacion (nulos al final) o por fecha", async () => {
      const vieja = await crearOferta(db, {
        puntuacion: 80,
        primeraVez: new Date(AHORA.getTime() - 5 * DIA_MS),
      });
      const nueva = await crearOferta(db, {
        puntuacion: 80,
        primeraVez: new Date(AHORA.getTime() - DIA_MS),
      });
      const sinPuntuar = await crearOferta(db, { primeraVez: AHORA });
      const alta = await crearOferta(db, {
        puntuacion: 95,
        primeraVez: new Date(AHORA.getTime() - 9 * DIA_MS),
      });

      const porPuntuacion = await buscarOfertasAsistente(db, { orden: "puntuacion", limite: 10 });
      expect(porPuntuacion.map((o) => o.id)).toEqual([alta, nueva, vieja, sinPuntuar]);
      const porFecha = await buscarOfertasAsistente(db, { orden: "fecha", limite: 10 });
      expect(porFecha.map((o) => o.id)).toEqual([sinPuntuar, nueva, vieja, alta]);
    });

    it("recorta el limite a 1..20", async () => {
      for (let i = 0; i < 25; i++) {
        await crearOferta(db, { empresa: `E${i}` });
      }
      expect(await buscarOfertasAsistente(db, { orden: "fecha", limite: 100 })).toHaveLength(20);
      expect(await buscarOfertasAsistente(db, { orden: "fecha", limite: 0 })).toHaveLength(1);
      expect(await buscarOfertasAsistente(db, { orden: "fecha", limite: -3 })).toHaveLength(1);
    });
  });

  describe("contarOfertasAsistente", () => {
    it("agrupa por estado efectivo, sin desaparecidas y solo grupos con total", async () => {
      await crearOferta(db, {});
      await crearOferta(db, {});
      await crearOferta(db, { estado: "interesa" });
      await crearOferta(db, { desaparecida: true });
      const r = await contarOfertasAsistente(db, { agruparPor: "estado" });
      expect(r).toEqual([
        { grupo: "interesa", total: 1 },
        { grupo: "nueva", total: 2 },
      ]);
    });

    it("agrupa por modalidad incluyendo desconocida", async () => {
      await crearOferta(db, { ubicacion: "Remoto" });
      await crearOferta(db, { ubicacion: "Remote" });
      await crearOferta(db, { ubicacion: "Madrid" });
      const r = await contarOfertasAsistente(db, { agruparPor: "modalidad" });
      expect(r.find((g) => g.grupo === "remoto")?.total).toBe(2);
      expect(r.reduce((suma, g) => suma + g.total, 0)).toBe(3);
      expect(r.every((g) => g.total > 0)).toBe(true);
    });

    it("agrupa por rango de puntuacion", async () => {
      await crearOferta(db, {});
      await crearOferta(db, { puntuacion: 0 });
      await crearOferta(db, { puntuacion: 39 });
      await crearOferta(db, { puntuacion: 40 });
      await crearOferta(db, { puntuacion: 79 });
      await crearOferta(db, { puntuacion: 80 });
      await crearOferta(db, { puntuacion: 100 });
      const r = await contarOfertasAsistente(db, { agruparPor: "rango_puntuacion" });
      expect(Object.fromEntries(r.map((g) => [g.grupo, g.total]))).toEqual({
        sin_puntuacion: 1,
        "0-39": 2,
        "40-59": 1,
        "60-79": 1,
        "80-100": 2,
      });
    });

    it("respeta desde", async () => {
      await crearOferta(db, { primeraVez: new Date(AHORA.getTime() - 10 * DIA_MS) });
      await crearOferta(db, { primeraVez: new Date(AHORA.getTime() - DIA_MS) });
      const r = await contarOfertasAsistente(db, {
        agruparPor: "estado",
        desde: new Date(AHORA.getTime() - 3 * DIA_MS),
      });
      expect(r).toEqual([{ grupo: "nueva", total: 1 }]);
    });
  });

  describe("obtenerPuntuacionAsistente", () => {
    it("devuelve existeOferta false si la oferta no existe", async () => {
      expect(await obtenerPuntuacionAsistente(db, 999)).toEqual({
        existeOferta: false,
        puntuacion: null,
      });
    });

    it("devuelve existeOferta true y null sin puntuaciones", async () => {
      const id = await crearOferta(db, {});
      expect(await obtenerPuntuacionAsistente(db, id)).toEqual({
        existeOferta: true,
        puntuacion: null,
      });
    });

    it("devuelve la mas reciente con el desglose identico al insertado", async () => {
      const id = await crearOferta(db, {});
      const desglose: DesglosePuntuacion = {
        version: 1,
        prioridad: "alta",
        variables: [{ variable: "stack", peso: 30, factor: 0.5, puntos: 15, detalle: "parcial" }],
        penalizaciones: [{ variable: "zona", puntos: -5, detalle: "lejos" }],
        total: 10,
      };
      await insertarPuntuacion(db, {
        ofertaId: id,
        puntuacion: 30,
        creadaEn: new Date(AHORA.getTime() - DIA_MS),
      });
      await insertarPuntuacion(db, {
        ofertaId: id,
        puntuacion: 10,
        motivo: "Reciente",
        modelo: "modelo-x",
        desglose,
        resumen: "Resumen",
        creadaEn: AHORA,
      });
      const r = await obtenerPuntuacionAsistente(db, id);
      expect(r.existeOferta).toBe(true);
      expect(r.puntuacion).toEqual({
        puntuacion: 10,
        motivo: "Reciente",
        modelo: "modelo-x",
        creadaEn: AHORA,
        desglose,
        resumen: "Resumen",
      });
    });

    it("devuelve desglose null en filas antiguas", async () => {
      const id = await crearOferta(db, { puntuacion: 55 });
      const r = await obtenerPuntuacionAsistente(db, id);
      expect(r.puntuacion?.desglose).toBeNull();
      expect(r.puntuacion?.resumen).toBeNull();
    });
  });

  describe("mensajes de sesion", () => {
    async function mensaje(sesionId: string, texto: string, minutos: number, rol: "usuario" | "asistente" = "usuario") {
      return registrarMensaje(db, {
        sesionId,
        rol,
        texto,
        resultado: "ok",
        creadoEn: new Date(AHORA.getTime() + minutos * 60_000),
      });
    }

    it("lista en orden cronologico y devuelve los ultimos N en orden ascendente", async () => {
      const sesion = randomUUID();
      await mensaje(randomUUID(), "otra sesion", 0);
      await mensaje(sesion, "m3", 3);
      await mensaje(sesion, "m1", 1);
      await mensaje(sesion, "m2", 2);
      await mensaje(sesion, "m4", 4);
      const todos = await listarMensajesSesionAsistente(db, sesion);
      expect(todos.map((m) => m.texto)).toEqual(["m1", "m2", "m3", "m4"]);
      const ultimos = await listarMensajesSesionAsistente(db, sesion, 2);
      expect(ultimos.map((m) => m.texto)).toEqual(["m3", "m4"]);
    });

    it("resume la sesion: mensajes de usuario y ultima actividad", async () => {
      const sesion = randomUUID();
      await mensaje(sesion, "u1", 1);
      await mensaje(sesion, "a1", 2, "asistente");
      await mensaje(sesion, "u2", 3);
      await mensaje(sesion, "a2", 5, "asistente");
      const r = await resumirSesionAsistente(db, sesion);
      expect(r.mensajesUsuario).toBe(2);
      expect(r.ultimaActividad?.getTime()).toBe(AHORA.getTime() + 5 * 60_000);
      expect(await resumirSesionAsistente(db, randomUUID())).toEqual({
        mensajesUsuario: 0,
        ultimaActividad: null,
      });
    });
  });

  describe("finalizarMensajeAsistente", () => {
    it("finaliza solo si esta en curso y recorta el texto a 4000", async () => {
      const fila = await registrarMensaje(db, {
        sesionId: randomUUID(),
        rol: "asistente",
        texto: "",
        resultado: "en_curso",
      });
      const final = await finalizarMensajeAsistente(db, fila.id, {
        texto: "x".repeat(5000),
        resultado: "ok",
        turnos: 3,
        usage: { input_tokens: 10 },
        totalCostUsd: "0.012300",
        herramientas: [{ nombre: "buscar" }],
      });
      expect(final?.resultado).toBe("ok");
      expect(final?.texto).toHaveLength(4000);
      expect(final?.turnos).toBe(3);
      expect(final?.usage).toEqual({ input_tokens: 10 });
      expect(final?.herramientas).toEqual([{ nombre: "buscar" }]);

      const segunda = await finalizarMensajeAsistente(db, fila.id, {
        texto: "otro",
        resultado: "error",
        turnos: 1,
      });
      expect(segunda).toBeNull();
      const [guardada] = await db
        .select()
        .from(asistenteMensajes)
        .where(eq(asistenteMensajes.id, fila.id));
      expect(guardada?.resultado).toBe("ok");
    });

    it("devuelve null si el mensaje no existe", async () => {
      expect(
        await finalizarMensajeAsistente(db, 12345, { texto: "x", resultado: "ok", turnos: 0 }),
      ).toBeNull();
    });
  });

  describe("listarPropuestasPendientesSesion", () => {
    it("excluye caducadas, resueltas y de otra sesion; orden por creacion", async () => {
      const sesion = randomUUID();
      const ofertaId = await crearOferta(db, {});
      const base = {
        tipo: "cambiar_estado" as const,
        ofertaId,
        ofertaTitulo: "Ingeniero backend",
        parametros: { estado: "aplicada" },
        motivoModelo: "motivo",
      };
      // creada_en usa el reloj de la base; el orden de insercion fija el orden esperado.
      const primera = await crearPropuesta(db, {
        ...base,
        sesionId: sesion,
        ahora: new Date(AHORA.getTime() - 2 * 60_000),
      });
      const segunda = await crearPropuesta(db, {
        ...base,
        sesionId: sesion,
        ahora: new Date(AHORA.getTime() - 60_000),
      });
      await crearPropuesta(db, {
        ...base,
        sesionId: sesion,
        ahora: new Date(AHORA.getTime() - 60 * 60_000),
      });
      await crearPropuesta(db, { ...base, sesionId: randomUUID(), ahora: AHORA });

      const r = await listarPropuestasPendientesSesion(db, sesion, AHORA);
      expect(r.map((a) => a.id)).toEqual([primera.id, segunda.id]);
    });
  });
});
