import { randomUUID } from "node:crypto";
import type {
  AsistenteAccion,
  DatosReemplazoPuntuacion,
  DesglosePuntuacion,
  OfertaParaRecalculo,
} from "@job-radar/db";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { motivoDePuntuacion } from "../run.js";
import type { ResultadoPuntuacion } from "../scoring/claude.js";
import {
  componerTarjeta,
  crearGestorAcciones,
  type GestorAcciones,
  type RecalculoAcciones,
  type RepositorioAcciones,
} from "./acciones.js";

const AHORA = new Date("2026-03-15T10:00:00Z");
const MINUTO = 60_000;

interface OfertaFalsa {
  id: number;
  titulo: string;
  empresa: string;
  estado: string;
}

interface PuntuacionFalsa {
  puntuacion: number;
  motivo: string;
  modelo: string | null;
  desglose: DesglosePuntuacion | null;
  resumen: string | null;
}

const DESGLOSE_ANTERIOR: DesglosePuntuacion = {
  version: 1,
  prioridad: "estabilidad",
  variables: [],
  penalizaciones: [],
  total: 40,
};

const DESGLOSE_NUEVO: DesglosePuntuacion = {
  version: 1,
  prioridad: "estabilidad",
  variables: [],
  penalizaciones: [],
  total: 72,
};

// Repositorio en memoria con la semantica de las consultas de packages/db para recalcular.
// La oferta 2 no tiene puntuacion.
function crearRepo(ofertas: OfertaFalsa[], puntuaciones: Map<number, PuntuacionFalsa>, reloj: { ahora: Date }) {
  const filas: AsistenteAccion[] = [];
  let secuencia = 0;
  const vigente = (ofertaId: number) => ofertas.find((o) => o.id === ofertaId);

  const repo = {
    async crearPropuesta(datos) {
      secuencia += 1;
      const fila: AsistenteAccion = {
        id: secuencia,
        sesionId: datos.sesionId,
        mensajeId: datos.mensajeId ?? null,
        tipo: datos.tipo,
        ofertaId: datos.ofertaId,
        ofertaTitulo: datos.ofertaTitulo,
        parametros: datos.parametros,
        estadoActual: datos.estadoActual ?? null,
        motivoModelo: datos.motivoModelo,
        estado: "propuesta",
        valoresAnteriores: null,
        resultado: null,
        creadaEn: reloj.ahora,
        caducaEn: new Date(reloj.ahora.getTime() + 15 * MINUTO),
        resueltaEn: null,
      };
      filas.push(fila);
      return { ...fila };
    },
    async transicionarPropuesta({ id, sesionId, a }) {
      const f = filas.find((x) => x.id === id);
      if (!f || f.sesionId !== sesionId || f.estado !== "propuesta" || f.caducaEn <= reloj.ahora) {
        return null;
      }
      f.estado = a;
      return { ...f };
    },
    async obtenerAccion(id) {
      const f = filas.find((x) => x.id === id);
      return f ? { ...f } : null;
    },
    async resolverAccion({ id, a, resultado, valoresAnteriores }) {
      const f = filas.find((x) => x.id === id);
      if (!f || f.estado !== "confirmada") {
        return null;
      }
      f.estado = a;
      f.resultado = resultado;
      if (valoresAnteriores !== undefined) f.valoresAnteriores = valoresAnteriores;
      return { ...f };
    },
    async caducarPropuesta({ id, sesionId }) {
      const f = filas.find((x) => x.id === id);
      if (!f || f.sesionId !== sesionId || f.estado !== "propuesta" || f.caducaEn > reloj.ahora) {
        return null;
      }
      f.estado = "caducada";
      return { ...f };
    },
    async contarPropuestasPendientes(sesionId) {
      return filas.filter(
        (f) => f.sesionId === sesionId && f.estado === "propuesta" && f.caducaEn > reloj.ahora,
      ).length;
    },
    async existePropuestaPendiente({ sesionId, ofertaId, tipo }) {
      return filas.some(
        (f) =>
          f.sesionId === sesionId &&
          f.ofertaId === ofertaId &&
          f.tipo === tipo &&
          f.estado === "propuesta" &&
          f.caducaEn > reloj.ahora,
      );
    },
    cambiarEstado: vi.fn(async (ofertaId: number, estado: string) => {
      const o = vigente(ofertaId);
      if (!o) return false;
      o.estado = estado;
      return true;
    }),
    async leerOferta(id) {
      const o = vigente(id);
      return o ? { id: o.id, titulo: o.titulo, empresa: o.empresa, estado: o.estado } : null;
    },
    async leerOfertaRecalculo(id): Promise<(OfertaParaRecalculo & { puntuacion: number | null }) | null> {
      const o = vigente(id);
      if (!o) return null;
      return {
        id: o.id,
        ats: "greenhouse",
        atsSlug: "acme",
        idExterno: String(o.id),
        titulo: o.titulo,
        texto: "Texto de la oferta",
        ubicacion: null,
        sueldo: null,
        url: `https://example.com/ofertas/${o.id}`,
        empresa: o.empresa,
        puntuacion: puntuaciones.get(id)?.puntuacion ?? null,
      };
    },
    reemplazarPuntuacion: vi.fn(async (datos: Omit<DatosReemplazoPuntuacion, "ahora">) => {
      const accion = filas.find((x) => x.id === datos.accionId);
      const actual = puntuaciones.get(datos.ofertaId);
      if (!accion || accion.estado !== "confirmada" || !actual) {
        return null;
      }
      const anterior = { ...actual };
      puntuaciones.set(datos.ofertaId, {
        puntuacion: datos.nueva.puntuacion,
        motivo: datos.nueva.motivo,
        modelo: datos.nueva.modelo,
        desglose: datos.nueva.desglose,
        resumen: datos.nueva.resumen ?? anterior.resumen,
      });
      const resultado = datos.resultado(anterior);
      accion.estado = "ejecutada";
      accion.resultado = resultado;
      accion.valoresAnteriores = anterior;
      accion.resueltaEn = reloj.ahora;
      return { anterior, resultado };
    }),
    devolverAPropuesta: vi.fn(async (id: number) => {
      const f = filas.find((x) => x.id === id);
      if (!f || f.estado !== "confirmada") {
        return null;
      }
      f.estado = "propuesta";
      f.resueltaEn = null;
      return { ...f };
    }),
  } satisfies Partial<RepositorioAcciones>;
  return { repo, filas };
}

type RepoRecalculo = ReturnType<typeof crearRepo>["repo"];

let ofertas: OfertaFalsa[];
let puntuaciones: Map<number, PuntuacionFalsa>;
let reloj: { ahora: Date };
let sesion: string;
let log: ReturnType<typeof vi.fn<(linea: string) => void>>;

function resultadoPuntuada(sobre: Partial<Record<string, unknown>> = {}): ResultadoPuntuacion {
  return {
    estado: "puntuada",
    puntuacion: 72,
    desglose: DESGLOSE_NUEVO,
    motivos: ["encaja con el perfil"],
    datosExtraidos: {},
    avisosEvidencia: [],
    filtroDuro: { descartar: false, motivos: [] },
    rechazoExperiencia: null,
    modelo: "sonnet",
    veredicto: "aceptar",
    motivoVeredicto: null,
    resumen: "Resumen nuevo",
    ...sobre,
  } as unknown as ResultadoPuntuacion;
}

function montar(opciones: { disponible?: boolean; puntuar?: RecalculoAcciones["puntuar"]; sinRecalculo?: boolean } = {}) {
  const { repo, filas } = crearRepo(ofertas, puntuaciones, reloj);
  const recalculo: RecalculoAcciones = {
    disponible: vi.fn(() => opciones.disponible ?? true),
    puntuar: vi.fn(opciones.puntuar ?? (async () => resultadoPuntuada())),
  };
  log = vi.fn<(linea: string) => void>();
  const gestor: GestorAcciones = crearGestorAcciones({
    repositorio: repo as unknown as RepositorioAcciones,
    ahora: () => reloj.ahora,
    log,
    ...(opciones.sinRecalculo ? {} : { recalculo }),
  });
  return { gestor, repo: repo as RepoRecalculo, filas, recalculo };
}

function proponer(gestor: GestorAcciones, ofertaId = 1, motivo = "revisar la puntuacion") {
  return gestor.proponerRecalculo({ sesionId: sesion, mensajeId: 10, ofertaId, motivo });
}

beforeEach(() => {
  ofertas = [
    { id: 1, titulo: "Backend", empresa: "Acme", estado: "nueva" },
    { id: 2, titulo: "Frontend", empresa: "Beta", estado: "nueva" },
    { id: 3, titulo: "Datos", empresa: "Gamma", estado: "nueva" },
    { id: 4, titulo: "Plataforma", empresa: "Delta", estado: "nueva" },
    { id: 5, titulo: "Seguridad", empresa: "Epsilon", estado: "nueva" },
    { id: 6, titulo: "Movil", empresa: "Zeta", estado: "nueva" },
  ];
  puntuaciones = new Map<number, PuntuacionFalsa>([
    [
      1,
      {
        puntuacion: 40,
        motivo: "Motivo anterior",
        modelo: "haiku",
        desglose: DESGLOSE_ANTERIOR,
        resumen: "Resumen anterior",
      },
    ],
    [3, { puntuacion: 50, motivo: "M", modelo: null, desglose: null, resumen: null }],
    [4, { puntuacion: 50, motivo: "M", modelo: null, desglose: null, resumen: null }],
    [5, { puntuacion: 50, motivo: "M", modelo: null, desglose: null, resumen: null }],
    [6, { puntuacion: 50, motivo: "M", modelo: null, desglose: null, resumen: null }],
  ]);
  reloj = { ahora: new Date(AHORA) };
  sesion = randomUUID();
});

describe("proponerRecalculo", () => {
  it("guarda la propuesta con la instantanea y no toca la oferta ni la puntuacion", async () => {
    const { gestor, filas, repo } = montar();

    const r = await proponer(gestor, 1, "MOTIVO-DEL-MODELO");

    expect(r).toEqual({ ok: true, propuestaId: 1 });
    expect(filas[0]).toMatchObject({
      tipo: "recalcular_puntuacion",
      ofertaId: 1,
      ofertaTitulo: "Backend",
      parametros: {},
      estadoActual: { puntuacion: 40, empresa: "Acme" },
      motivoModelo: "MOTIVO-DEL-MODELO",
      estado: "propuesta",
    });
    expect(repo.cambiarEstado).not.toHaveBeenCalled();
    expect(repo.reemplazarPuntuacion).not.toHaveBeenCalled();
    expect(puntuaciones.get(1)?.puntuacion).toBe(40);
  });

  it("rechaza una oferta inexistente", async () => {
    const { gestor } = montar();

    expect(await proponer(gestor, 99)).toEqual({ ok: false, error: "la oferta no existe" });
  });

  it("rechaza una oferta sin puntuacion", async () => {
    const { gestor, filas } = montar();

    expect(await proponer(gestor, 2)).toEqual({ ok: false, error: "la oferta no tiene puntuacion" });
    expect(filas).toHaveLength(0);
  });

  it("rechaza una propuesta de recalculo pendiente duplicada para la misma oferta", async () => {
    const { gestor } = montar();
    await proponer(gestor, 1);

    expect(await proponer(gestor, 1)).toEqual({
      ok: false,
      error: "ya hay una propuesta pendiente para esa oferta",
    });
  });

  it("una propuesta pendiente de cambio de estado no bloquea el recalculo", async () => {
    const { gestor } = montar();
    await gestor.proponerCambioEstado({
      sesionId: sesion,
      mensajeId: 10,
      ofertaId: 1,
      estado: "interesa",
      motivo: "cambio",
    });

    expect(await proponer(gestor, 1)).toEqual({ ok: true, propuestaId: 2 });
  });

  it("rechaza la sexta propuesta pendiente de la sesion", async () => {
    const { gestor } = montar();
    for (const ofertaId of [1, 3, 4, 5, 6]) {
      expect((await proponer(gestor, ofertaId)).ok).toBe(true);
    }

    expect(await proponer(gestor, 1)).toEqual({
      ok: false,
      error: "ya hay una propuesta pendiente para esa oferta",
    });
    ofertas.push({ id: 7, titulo: "Nueva", empresa: "Eta", estado: "nueva" });
    puntuaciones.set(7, { puntuacion: 50, motivo: "M", modelo: null, desglose: null, resumen: null });
    expect(await proponer(gestor, 7)).toEqual({
      ok: false,
      error: "hay demasiadas propuestas pendientes en la sesion",
    });
  });
});

describe("confirmar un recalculo", () => {
  it("sustituye la puntuacion, guarda los valores anteriores y responde 200 sin llamar a cambiarEstado", async () => {
    const { gestor, repo, filas, recalculo } = montar({
      puntuar: async () => resultadoPuntuada(),
    });
    await proponer(gestor, 1);

    const r = await gestor.confirmar(1, sesion);

    expect(r).toEqual({
      estado: 200,
      cuerpo: { id: "1", estado: "ejecutada", resultado: "puntuacion de 40 a 72" },
    });
    expect(recalculo.puntuar).toHaveBeenCalledTimes(1);
    expect(recalculo.puntuar).toHaveBeenCalledWith(
      expect.objectContaining({ id: 1, titulo: "Backend", empresa: "Acme", puntuacion: 40 }),
    );
    expect(repo.cambiarEstado).not.toHaveBeenCalled();
    expect(puntuaciones.get(1)).toEqual({
      puntuacion: 72,
      motivo: motivoDePuntuacion(resultadoPuntuada() as never),
      modelo: "sonnet",
      desglose: DESGLOSE_NUEVO,
      resumen: "Resumen nuevo",
    });
    expect(filas[0]).toMatchObject({
      estado: "ejecutada",
      resultado: "puntuacion de 40 a 72",
      valoresAnteriores: {
        puntuacion: 40,
        motivo: "Motivo anterior",
        modelo: "haiku",
        desglose: DESGLOSE_ANTERIOR,
        resumen: "Resumen anterior",
      },
    });
    expect(ofertas[0]?.estado).toBe("nueva");
  });

  it("sin resumen nuevo conserva el resumen anterior", async () => {
    const { gestor } = montar({
      puntuar: async () => resultadoPuntuada({ resumen: null }),
    });
    await proponer(gestor, 1);

    await gestor.confirmar(1, sesion);

    expect(puntuaciones.get(1)?.resumen).toBe("Resumen anterior");
  });

  it("con veredicto rechazar sustituye la puntuacion, indica que no cambia el estado y no lo toca", async () => {
    const { gestor, repo, filas } = montar({
      puntuar: async () => resultadoPuntuada({ veredicto: "rechazar", motivoVeredicto: "fuera de perfil" }),
    });
    await proponer(gestor, 1);

    const r = await gestor.confirmar(1, sesion);

    expect(r).toEqual({
      estado: 200,
      cuerpo: {
        id: "1",
        estado: "ejecutada",
        resultado: "puntuacion de 40 a 72; el agente la rechazaria, el estado no cambia",
      },
    });
    expect(repo.cambiarEstado).not.toHaveBeenCalled();
    expect(ofertas[0]?.estado).toBe("nueva");
    expect(puntuaciones.get(1)?.puntuacion).toBe(72);
    expect(filas[0]?.estado).toBe("ejecutada");
  });

  it("con rechazo por experiencia tambien añade el sufijo y no cambia el estado", async () => {
    const { gestor, repo } = montar({
      puntuar: async () => resultadoPuntuada({ rechazoExperiencia: "exige 10 anos" }),
    });
    await proponer(gestor, 1);

    const r = await gestor.confirmar(1, sesion);

    expect(r.cuerpo).toMatchObject({
      resultado: "puntuacion de 40 a 72; el agente la rechazaria, el estado no cambia",
    });
    expect(repo.cambiarEstado).not.toHaveBeenCalled();
    expect(ofertas[0]?.estado).toBe("nueva");
  });

  it("sin rechazo el resultado no lleva el sufijo", async () => {
    const { gestor } = montar();
    await proponer(gestor, 1);

    const r = await gestor.confirmar(1, sesion);

    expect(r.cuerpo).toMatchObject({ resultado: "puntuacion de 40 a 72" });
  });

  it("la doble confirmacion da 409 y no vuelve a puntuar", async () => {
    const { gestor, recalculo } = montar();
    await proponer(gestor, 1);
    await gestor.confirmar(1, sesion);

    const segunda = await gestor.confirmar(1, sesion);

    expect(segunda).toEqual({ estado: 409, cuerpo: { error: "no_pendiente", estado: "ejecutada" } });
    expect(recalculo.puntuar).toHaveBeenCalledTimes(1);
  });

  it("registra una linea INFO sin titulo, motivo, empresa ni texto de la oferta", async () => {
    const { gestor } = montar();
    await proponer(gestor, 1, "MOTIVO-PRIVADO");

    await gestor.confirmar(1, sesion);

    const lineas = log.mock.calls.map((c) => String(c[0]));
    expect(lineas).toContain(
      "[INFO] Asistente: accion tipo=recalcular_puntuacion oferta=1 resultado=ejecutada",
    );
    for (const l of lineas) {
      expect(l).not.toContain("Backend");
      expect(l).not.toContain("Acme");
      expect(l).not.toContain("MOTIVO-PRIVADO");
      expect(l).not.toContain("encaja con el perfil");
    }
  });
});

describe("confirmar un recalculo con tope diario agotado", () => {
  it("responde 429 tope_global, deja la propuesta pendiente y no puntua", async () => {
    const { gestor, repo, filas, recalculo } = montar({ disponible: false });
    await proponer(gestor, 1);

    const r = await gestor.confirmar(1, sesion);

    expect(r).toEqual({ estado: 429, cuerpo: { error: "tope_global" } });
    expect(filas[0]?.estado).toBe("propuesta");
    expect(recalculo.puntuar).not.toHaveBeenCalled();
    expect(repo.reemplazarPuntuacion).not.toHaveBeenCalled();
    expect(puntuaciones.get(1)?.puntuacion).toBe(40);
  });

  it("la propuesta sigue pendiente y se puede confirmar cuando vuelve a haber tope", async () => {
    let disponible = false;
    const recalculo: RecalculoAcciones = {
      disponible: () => disponible,
      puntuar: async () => resultadoPuntuada(),
    };
    const { repo, filas } = crearRepo(ofertas, puntuaciones, reloj);
    const registro = vi.fn<(linea: string) => void>();
    const gestor = crearGestorAcciones({
      repositorio: repo as unknown as RepositorioAcciones,
      ahora: () => reloj.ahora,
      log: registro,
      recalculo,
    });
    await proponer(gestor, 1);

    expect((await gestor.confirmar(1, sesion)).estado).toBe(429);
    expect(filas[0]?.estado).toBe("propuesta");

    disponible = true;
    expect((await gestor.confirmar(1, sesion)).estado).toBe(200);
    expect(filas[0]?.estado).toBe("ejecutada");
  });

  it("si la propuesta ya caduco devuelve 410 y la deja caducada", async () => {
    const { gestor, filas } = montar({ disponible: false });
    await proponer(gestor, 1);
    reloj.ahora = new Date(AHORA.getTime() + 16 * MINUTO);

    const r = await gestor.confirmar(1, sesion);

    expect(r).toEqual({ estado: 410, cuerpo: { error: "caducada" } });
    expect(filas[0]?.estado).toBe("caducada");
  });

  it("desde otra sesion da 404 y no revela la propuesta", async () => {
    const { gestor, filas } = montar({ disponible: false });
    await proponer(gestor, 1);

    const r = await gestor.confirmar(1, randomUUID());

    expect(r).toEqual({ estado: 404, cuerpo: { error: "accion_no_encontrada" } });
    expect(filas[0]?.estado).toBe("propuesta");
  });
});

describe("confirmar un recalculo con el puntuador fallando", () => {
  it("si puntuar lanza, la accion queda fallida con 502 y la fila de puntuaciones intacta", async () => {
    const { gestor, repo, filas } = montar({
      puntuar: async () => {
        throw new Error("SECRETO-DE-LA-BD Backend");
      },
    });
    await proponer(gestor, 1);

    const r = await gestor.confirmar(1, sesion);

    expect(r).toEqual({ estado: 502, cuerpo: { error: "fallida" } });
    expect(filas[0]).toMatchObject({
      estado: "fallida",
      resultado: "el puntuador no pudo recalcular",
    });
    expect(filas[0]?.resultado).not.toContain("SECRETO");
    expect(filas[0]?.resultado).not.toContain("Backend");
    expect(repo.reemplazarPuntuacion).not.toHaveBeenCalled();
    expect(puntuaciones.get(1)).toMatchObject({ puntuacion: 40, motivo: "Motivo anterior" });
  });

  it.each(["fallo_ejecucion", "error_api", "salida_invalida", "timeout"] as const)(
    "sin puntuar por %s queda fallida y no toca la puntuacion",
    async (razon) => {
      const { gestor, repo, filas } = montar({
        puntuar: async () => ({ estado: "sin_puntuar", razon, detalle: "detalle" }),
      });
      await proponer(gestor, 1);

      const r = await gestor.confirmar(1, sesion);

      expect(r).toEqual({ estado: 502, cuerpo: { error: "fallida" } });
      expect(filas[0]?.estado).toBe("fallida");
      expect(repo.devolverAPropuesta).not.toHaveBeenCalled();
      expect(puntuaciones.get(1)?.puntuacion).toBe(40);
    },
  );

  it("sin puntuar por tope_diario devuelve la propuesta a pendiente con 429", async () => {
    const { gestor, repo, filas } = montar({
      puntuar: async () => ({ estado: "sin_puntuar", razon: "tope_diario", detalle: "tope" }),
    });
    await proponer(gestor, 1);

    const r = await gestor.confirmar(1, sesion);

    expect(r).toEqual({ estado: 429, cuerpo: { error: "tope_global" } });
    expect(repo.devolverAPropuesta).toHaveBeenCalledTimes(1);
    expect(filas[0]?.estado).toBe("propuesta");
    expect(repo.reemplazarPuntuacion).not.toHaveBeenCalled();
    expect(puntuaciones.get(1)?.puntuacion).toBe(40);
  });

  it("si reemplazarPuntuacion devuelve null la accion queda fallida y no cambia nada mas", async () => {
    const { gestor, repo, filas } = montar();
    vi.mocked(repo.reemplazarPuntuacion).mockResolvedValueOnce(null);
    await proponer(gestor, 1);

    const r = await gestor.confirmar(1, sesion);

    expect(r).toEqual({ estado: 502, cuerpo: { error: "fallida" } });
    expect(filas[0]?.estado).toBe("fallida");
    expect(repo.cambiarEstado).not.toHaveBeenCalled();
  });

  it("si reemplazarPuntuacion lanza la accion queda fallida", async () => {
    const { gestor, repo, filas } = montar();
    vi.mocked(repo.reemplazarPuntuacion).mockRejectedValueOnce(new Error("fallo de base de datos"));
    await proponer(gestor, 1);

    const r = await gestor.confirmar(1, sesion);

    expect(r).toEqual({ estado: 502, cuerpo: { error: "fallida" } });
    expect(filas[0]?.estado).toBe("fallida");
    expect(filas[0]?.resultado).not.toContain("base de datos");
  });

  it("sin el recalculo configurado la accion queda fallida sin puntuar", async () => {
    const { gestor, recalculo, filas } = montar({ sinRecalculo: true });
    await proponer(gestor, 1);

    const r = await gestor.confirmar(1, sesion);

    expect(r).toEqual({ estado: 502, cuerpo: { error: "fallida" } });
    expect(filas[0]?.estado).toBe("fallida");
    expect(recalculo.puntuar).not.toHaveBeenCalled();
  });
});

describe("confirmar un recalculo con una fila que no es valida", () => {
  it("parametros distintos de {} quedan fallidos sin puntuar", async () => {
    const { gestor, repo, filas, recalculo } = montar();
    await repo.crearPropuesta({
      sesionId: sesion,
      mensajeId: null,
      tipo: "recalcular_puntuacion",
      ofertaId: 1,
      ofertaTitulo: "Backend",
      parametros: { motivo: "extra" },
      estadoActual: { puntuacion: 40, empresa: "Acme" },
      motivoModelo: "m",
      ahora: AHORA,
    });

    const r = await gestor.confirmar(1, sesion);

    expect(r).toEqual({ estado: 502, cuerpo: { error: "fallida" } });
    expect(filas[0]?.estado).toBe("fallida");
    expect(recalculo?.puntuar).not.toHaveBeenCalled();
  });

  it("ofertaId null queda fallido sin puntuar", async () => {
    const { gestor, repo, filas, recalculo } = montar();
    await repo.crearPropuesta({
      sesionId: sesion,
      mensajeId: null,
      tipo: "recalcular_puntuacion",
      ofertaId: null,
      ofertaTitulo: "Sin oferta",
      parametros: {},
      estadoActual: null,
      motivoModelo: "m",
      ahora: AHORA,
    });

    const r = await gestor.confirmar(1, sesion);

    expect(r).toEqual({ estado: 502, cuerpo: { error: "fallida" } });
    expect(filas[0]?.estado).toBe("fallida");
    expect(recalculo?.puntuar).not.toHaveBeenCalled();
  });

  it("si la oferta ya no existe queda obsoleta con 409", async () => {
    const { gestor, filas, recalculo } = montar();
    await proponer(gestor, 1);
    ofertas.splice(0, 1);

    const r = await gestor.confirmar(1, sesion);

    expect(r).toEqual({ estado: 409, cuerpo: { error: "obsoleta" } });
    expect(filas[0]?.estado).toBe("obsoleta");
    expect(recalculo.puntuar).not.toHaveBeenCalled();
  });

  it("si la oferta perdio su puntuacion queda obsoleta con 409", async () => {
    const { gestor, filas, recalculo } = montar();
    await proponer(gestor, 1);
    puntuaciones.delete(1);

    const r = await gestor.confirmar(1, sesion);

    expect(r).toEqual({ estado: 409, cuerpo: { error: "obsoleta" } });
    expect(filas[0]?.estado).toBe("obsoleta");
    expect(recalculo.puntuar).not.toHaveBeenCalled();
  });
});

describe("tarjeta de un recalculo", () => {
  it("se compone desde la fila con titulo, empresa y la fecha de hoy", () => {
    const texto = componerTarjeta({
      id: 1,
      tipo: "recalcular_puntuacion",
      ofertaId: 1,
      ofertaTitulo: "Backend",
      estadoActual: { puntuacion: 40, empresa: "Acme" },
      parametros: {},
    });

    expect(texto).toBe("Recalcular la puntuacion de la oferta #1 Backend (Acme), hoy 40");
  });

  it("sin instantanea usa empresa desconocida", () => {
    const texto = componerTarjeta({
      id: 1,
      tipo: "recalcular_puntuacion",
      ofertaId: 1,
      ofertaTitulo: "Backend",
      estadoActual: null,
      parametros: {},
    });

    expect(texto).toBe("Recalcular la puntuacion de la oferta #1 Backend (empresa desconocida), hoy desconocida");
  });

  it("no incluye el motivo del modelo", () => {
    const texto = componerTarjeta({
      id: 1,
      tipo: "recalcular_puntuacion",
      ofertaId: 1,
      ofertaTitulo: "Backend",
      estadoActual: { puntuacion: 40, empresa: "Acme" },
      parametros: {},
    });

    expect(texto).not.toContain("motivo");
  });
});

describe("fallos del recalculo: lectura de la oferta y avisos", () => {
  it("si leer la oferta lanza, la accion queda fallida con 502 y no se queda confirmada", async () => {
    const { gestor, repo, filas, recalculo } = montar();
    await proponer(gestor, 1);
    repo.leerOfertaRecalculo = vi.fn(async () => {
      throw new Error("fallo de base de datos");
    });

    const r = await gestor.confirmar(1, sesion);

    expect(r).toEqual({ estado: 502, cuerpo: { error: "fallida" } });
    expect(filas[0]?.estado).toBe("fallida");
    expect(recalculo.puntuar).not.toHaveBeenCalled();
    const lineas = log.mock.calls.map((c) => String(c[0]));
    expect(lineas).toContain("[WARNING] Asistente: recalculo fallido oferta=1 causa=excepcion");
    expect(lineas.join("\n")).not.toContain("fallo de base de datos");
  });

  it("si el puntuador lanza, avisa con causa excepcion sin el mensaje del error", async () => {
    const { gestor } = montar({
      puntuar: async () => {
        throw new Error("SECRETO-DEL-PUNTUADOR");
      },
    });
    await proponer(gestor, 1);

    await gestor.confirmar(1, sesion);

    const lineas = log.mock.calls.map((c) => String(c[0]));
    expect(lineas).toContain("[WARNING] Asistente: recalculo fallido oferta=1 causa=excepcion");
    expect(lineas.join("\n")).not.toContain("SECRETO-DEL-PUNTUADOR");
  });

  it.each(["fallo_ejecucion", "salida_invalida"] as const)(
    "si el puntuador no puntua por %s, avisa con esa causa",
    async (razon) => {
      const { gestor } = montar({
        puntuar: async () => ({ estado: "sin_puntuar", razon, detalle: "detalle" }),
      });
      await proponer(gestor, 1);

      await gestor.confirmar(1, sesion);

      const lineas = log.mock.calls.map((c) => String(c[0]));
      expect(lineas).toContain(`[WARNING] Asistente: recalculo fallido oferta=1 causa=${razon}`);
      expect(lineas.join("\n")).not.toContain("detalle");
    },
  );

  it("si no se puede guardar la puntuacion avisa con causa guardado", async () => {
    const { gestor, repo } = montar();
    vi.mocked(repo.reemplazarPuntuacion).mockResolvedValueOnce(null);
    await proponer(gestor, 1);

    const r = await gestor.confirmar(1, sesion);

    expect(r).toEqual({ estado: 502, cuerpo: { error: "fallida" } });
    const lineas = log.mock.calls.map((c) => String(c[0]));
    expect(lineas).toContain("[WARNING] Asistente: recalculo fallido oferta=1 causa=guardado");
  });
});
