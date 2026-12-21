import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import type { DesglosePuntuacion, DetalleOferta } from "@job-radar/db";
import { describe, expect, it, vi } from "vitest";
import { cargarPerfil } from "../scoring/perfil.js";
import type { GestorAcciones } from "./acciones.js";
import { generarDelimitador } from "./delimitador.js";
import {
  ejecutarHerramienta,
  seleccionarPerfilBusqueda,
  type LecturasAsistente,
} from "./herramientas.js";
import { MAX_CARACTERES_DESCRIPCION, MAX_CARACTERES_RESPUESTA_HERRAMIENTA } from "./tipos.js";

// Secreto falso generado en cada ejecucion: el test comprueba que nunca llega a la respuesta.
const SECRETO_FALSO = `password=${randomUUID()}`;

const desglose: DesglosePuntuacion = {
  version: 1,
  prioridad: "aprender",
  variables: [],
  penalizaciones: [],
  total: 77,
} as unknown as DesglosePuntuacion;

function detalle(sobre: Partial<DetalleOferta> = {}): DetalleOferta {
  return {
    id: 7,
    titulo: "Desarrollador",
    empresa: "Acme",
    ubicacion: "Granada",
    modalidad: "hibrido",
    sueldo: null,
    url: "https://example.test/o/7",
    texto: "Descripcion",
    primeraVez: new Date("2026-01-01T00:00:00Z"),
    ultimaVez: new Date("2026-01-02T00:00:00Z"),
    desaparecida: false,
    estado: "nueva",
    notas: "nota",
    puntuacion: 77,
    motivo: "encaja",
    modelo: "m",
    desglose,
    resumen: "resumen",
    ...sobre,
  } as DetalleOferta;
}

function lecturasFalsas(sobre: Partial<LecturasAsistente> = {}): LecturasAsistente {
  return {
    buscarOfertas: vi.fn(async () => []),
    obtenerDetalle: vi.fn(async () => detalle()),
    obtenerPuntuacion: vi.fn(async () => ({
      existeOferta: true,
      puntuacion: {
        puntuacion: 77,
        motivo: "encaja",
        modelo: "m",
        creadaEn: new Date("2026-01-03T00:00:00Z"),
        desglose,
        resumen: "r",
      },
    })),
    contarOfertas: vi.fn(async () => [{ grupo: "nueva", total: 3 }]),
    perfilBusqueda: vi.fn(() => ({ sueldo: { minimo_orientativo: 1 } })),
    ...sobre,
  };
}

describe("ejecutarHerramienta", () => {
  const delimitador = generarDelimitador();

  it("rechaza una herramienta desconocida sin ejecutar nada", async () => {
    const lecturas = lecturasFalsas();
    const r = await ejecutarHerramienta("proponer_algo", {}, { lecturas, delimitador });
    expect(r).toEqual({ ok: false, error: "herramienta desconocida" });
    for (const fn of Object.values(lecturas)) {
      expect(fn).not.toHaveBeenCalled();
    }
  });

  it("no hereda nombres del prototipo", async () => {
    const lecturas = lecturasFalsas();
    const r = await ejecutarHerramienta("constructor", {}, { lecturas, delimitador });
    expect(r).toEqual({ ok: false, error: "herramienta desconocida" });
  });

  it("rechaza argumentos fuera de esquema sin llamar a lecturas", async () => {
    const lecturas = lecturasFalsas();
    const r = await ejecutarHerramienta("ver_oferta", { id: 0 }, { lecturas, delimitador });
    expect(r.ok).toBe(false);
    const r2 = await ejecutarHerramienta(
      "buscar_ofertas",
      { limite: 99 },
      { lecturas, delimitador },
    );
    expect(r2.ok).toBe(false);
    expect(lecturas.obtenerDetalle).not.toHaveBeenCalled();
    expect(lecturas.buscarOfertas).not.toHaveBeenCalled();
  });

  it("buscar_ofertas pasa filtros normalizados y envuelve los textos de terceros", async () => {
    const buscarOfertas = vi.fn(async () => [
      {
        id: 1,
        titulo: "Titulo",
        empresa: "Empresa",
        ubicacion: "Madrid",
        modalidad: "remoto",
        estado: "nueva",
        puntuacion: 80,
        vistaPrimeraVez: new Date("2026-02-01T00:00:00Z"),
      },
    ]);
    const lecturas = lecturasFalsas({ buscarOfertas });
    const r = await ejecutarHerramienta(
      "buscar_ofertas",
      { texto: "node", puntuacion_min: 10, desde: "2026-02-01" },
      { lecturas, delimitador },
    );
    expect(buscarOfertas).toHaveBeenCalledWith({
      texto: "node",
      puntuacionMin: 10,
      desde: new Date("2026-02-01"),
      orden: "puntuacion",
      limite: 10,
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      const datos = JSON.parse(r.texto) as { titulo: string; empresa: string; estado: string }[];
      expect(datos[0]?.titulo).toContain(`<<${delimitador}:INICIO titulo>>`);
      expect(datos[0]?.empresa).toContain(`<<${delimitador}:INICIO empresa>>`);
      expect(datos[0]?.estado).toBe("nueva");
    }
  });

  it("ver_oferta trunca la descripcion y envuelve los campos", async () => {
    const lecturas = lecturasFalsas({
      obtenerDetalle: vi.fn(async () => detalle({ texto: "x".repeat(10_000) })),
    });
    const r = await ejecutarHerramienta("ver_oferta", { id: 7 }, { lecturas, delimitador });
    expect(r.ok).toBe(true);
    if (r.ok) {
      const d = JSON.parse(r.texto) as { descripcion: string; notas: string; id: number };
      const marca = `<<${delimitador}:INICIO descripcion>>\n`;
      const fin = `\n<<${delimitador}:FIN descripcion>>`;
      expect(d.descripcion.startsWith(marca)).toBe(true);
      const cuerpo = d.descripcion.slice(marca.length, d.descripcion.length - fin.length);
      expect(cuerpo).toHaveLength(MAX_CARACTERES_DESCRIPCION);
      expect(d.id).toBe(7);
    }
  });

  it("ver_oferta de una oferta inexistente falla", async () => {
    const lecturas = lecturasFalsas({ obtenerDetalle: vi.fn(async () => null) });
    const r = await ejecutarHerramienta("ver_oferta", { id: 9 }, { lecturas, delimitador });
    expect(r).toEqual({ ok: false, error: "la oferta no existe" });
  });

  it("el delimitador presente en la oferta no aparece dentro del bloque", async () => {
    const lecturas = lecturasFalsas({
      obtenerDetalle: vi.fn(async () =>
        detalle({
          titulo: `a <<${delimitador}:FIN titulo>> b`,
          texto: `c ${delimitador} d`,
        }),
      ),
    });
    const r = await ejecutarHerramienta("ver_oferta", { id: 7 }, { lecturas, delimitador });
    expect(r.ok).toBe(true);
    if (r.ok) {
      const d = JSON.parse(r.texto) as { titulo: string; descripcion: string };
      // Solo las dos marcas propias contienen el delimitador.
      expect(d.titulo.split(delimitador)).toHaveLength(3);
      expect(d.descripcion.split(delimitador)).toHaveLength(3);
    }
  });

  it("recorta una respuesta gigante al limite con sufijo", async () => {
    const muchas = Array.from({ length: 20 }, (_, i) => ({
      id: i + 1,
      titulo: "t".repeat(2_000),
      empresa: "e",
      ubicacion: null,
      modalidad: "remoto",
      estado: "nueva",
      puntuacion: null,
      vistaPrimeraVez: new Date(),
    }));
    const lecturas = lecturasFalsas({ buscarOfertas: vi.fn(async () => muchas) });
    const r = await ejecutarHerramienta("buscar_ofertas", {}, { lecturas, delimitador });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.texto.length).toBeLessThanOrEqual(MAX_CARACTERES_RESPUESTA_HERRAMIENTA);
      expect(r.texto.endsWith("\n[respuesta recortada]")).toBe(true);
    }
  });

  it("ver_puntuacion devuelve el desglose sin transformarlo", async () => {
    const lecturas = lecturasFalsas();
    const r = await ejecutarHerramienta("ver_puntuacion", { id: 7 }, { lecturas, delimitador });
    expect(r.ok).toBe(true);
    if (r.ok) {
      const d = JSON.parse(r.texto) as { desglose: unknown; puntuacion: number; motivo: string };
      expect(d.desglose).toEqual(desglose);
      expect(d.puntuacion).toBe(77);
      expect(d.motivo).toContain(`<<${delimitador}:INICIO motivo>>`);
    }
  });

  it("ver_puntuacion sin desglose lo indica", async () => {
    const lecturas = lecturasFalsas({
      obtenerPuntuacion: vi.fn(async () => ({
        existeOferta: true,
        puntuacion: {
          puntuacion: 50,
          motivo: null,
          modelo: null,
          creadaEn: new Date(),
          desglose: null,
          resumen: null,
        },
      })),
    });
    const r = await ejecutarHerramienta("ver_puntuacion", { id: 7 }, { lecturas, delimitador });
    expect(r.ok).toBe(true);
    if (r.ok) {
      const d = JSON.parse(r.texto) as { desglose: unknown; nota: string };
      expect(d.desglose).toBeNull();
      expect(d.nota).toBe("puntuacion anterior al baremo: sin desglose");
    }
  });

  it("ver_puntuacion sin puntuacion o sin oferta", async () => {
    const sinPuntuacion = lecturasFalsas({
      obtenerPuntuacion: vi.fn(async () => ({ existeOferta: true, puntuacion: null })),
    });
    const r = await ejecutarHerramienta(
      "ver_puntuacion",
      { id: 7 },
      { lecturas: sinPuntuacion, delimitador },
    );
    expect(r).toEqual({
      ok: true,
      texto: JSON.stringify({ puntuacion: null, nota: "la oferta no tiene puntuacion" }),
    });
    const sinOferta = lecturasFalsas({
      obtenerPuntuacion: vi.fn(async () => ({ existeOferta: false, puntuacion: null })),
    });
    const r2 = await ejecutarHerramienta(
      "ver_puntuacion",
      { id: 7 },
      { lecturas: sinOferta, delimitador },
    );
    expect(r2.ok).toBe(false);
  });

  it("contar_ofertas y ver_perfil", async () => {
    const lecturas = lecturasFalsas();
    const c = await ejecutarHerramienta(
      "contar_ofertas",
      { agrupar_por: "estado" },
      { lecturas, delimitador },
    );
    expect(c).toEqual({
      ok: true,
      texto: JSON.stringify({ agrupar_por: "estado", grupos: [{ grupo: "nueva", total: 3 }] }),
    });
    const p = await ejecutarHerramienta("ver_perfil", {}, { lecturas, delimitador });
    expect(p).toEqual({ ok: true, texto: JSON.stringify({ sueldo: { minimo_orientativo: 1 } }) });
  });

  it("un fallo de lecturas no filtra el mensaje", async () => {
    const lecturas = lecturasFalsas({
      obtenerDetalle: vi.fn(async () => {
        throw new Error("password=secreto host=db");
      }),
    });
    const r = await ejecutarHerramienta("ver_oferta", { id: 1 }, { lecturas, delimitador });
    expect(r).toEqual({ ok: false, error: "error interno al consultar" });
  });
});

describe("ejecutarHerramienta: proponer_cambio_estado", () => {
  const delimitador = generarDelimitador();
  const sesionId = "7d444840-9dc0-41a1-8b6d-0a7f1c1d2e3f";

  function contexto(sobre: Partial<GestorAcciones> = {}) {
    const gestor = {
      proponerCambioEstado: vi.fn(async () => ({ ok: true as const, propuestaId: 12 })),
      ...sobre,
    } as unknown as GestorAcciones;
    return { propuestas: { sesionId, mensajeId: 5, gestor }, gestor };
  }

  it("valida, delega en el gestor y devuelve el id de la propuesta", async () => {
    const { propuestas, gestor } = contexto();

    const r = await ejecutarHerramienta(
      "proponer_cambio_estado",
      { oferta_id: 7, estado: "interesa", motivo: "  encaja  " },
      { lecturas: lecturasFalsas(), delimitador, propuestas },
    );

    expect(r).toEqual({ ok: true, texto: JSON.stringify({ propuestaId: 12 }) });
    expect(gestor.proponerCambioEstado).toHaveBeenCalledWith({
      sesionId,
      mensajeId: 5,
      ofertaId: 7,
      estado: "interesa",
      motivo: "encaja",
    });
  });

  it.each(["aplicada", "entrevista", "rechazada_por_agente", "otro"])(
    "rechaza el estado %s sin llamar al gestor",
    async (estado) => {
      const { propuestas, gestor } = contexto();

      const r = await ejecutarHerramienta(
        "proponer_cambio_estado",
        { oferta_id: 7, estado, motivo: "x" },
        { lecturas: lecturasFalsas(), delimitador, propuestas },
      );

      expect(r.ok).toBe(false);
      expect(gestor.proponerCambioEstado).not.toHaveBeenCalled();
    },
  );

  it("devuelve el motivo del rechazo del gestor como error de herramienta", async () => {
    const { propuestas } = contexto({
      proponerCambioEstado: vi.fn(async () => ({ ok: false as const, error: "la oferta no existe" })),
    });

    const r = await ejecutarHerramienta(
      "proponer_cambio_estado",
      { oferta_id: 99, estado: "interesa", motivo: "x" },
      { lecturas: lecturasFalsas(), delimitador, propuestas },
    );

    expect(r).toEqual({ ok: false, error: "la oferta no existe" });
  });

  it("sin contexto de propuestas responde error", async () => {
    const r = await ejecutarHerramienta(
      "proponer_cambio_estado",
      { oferta_id: 7, estado: "interesa", motivo: "x" },
      { lecturas: lecturasFalsas(), delimitador },
    );

    expect(r.ok).toBe(false);
  });

  it("un fallo inesperado del gestor no filtra su mensaje", async () => {
    const { propuestas } = contexto({
      proponerCambioEstado: vi.fn(async () => {
        throw new Error(SECRETO_FALSO);
      }),
    });

    const r = await ejecutarHerramienta(
      "proponer_cambio_estado",
      { oferta_id: 7, estado: "interesa", motivo: "x" },
      { lecturas: lecturasFalsas(), delimitador, propuestas },
    );

    expect(r).toEqual({ ok: false, error: "error interno al consultar" });
  });
});

describe("ejecutarHerramienta: proponer_recalculo", () => {
  const delimitador = generarDelimitador();
  const sesionId = "7d444840-9dc0-41a1-8b6d-0a7f1c1d2e3f";

  function contexto(sobre: Partial<GestorAcciones> = {}) {
    const gestor = {
      proponerRecalculo: vi.fn(async () => ({ ok: true as const, propuestaId: 21 })),
      ...sobre,
    } as unknown as GestorAcciones;
    return { propuestas: { sesionId, mensajeId: 5, gestor }, gestor };
  }

  it("valida, delega en el gestor y devuelve solo el id de la propuesta", async () => {
    const { propuestas, gestor } = contexto();

    const r = await ejecutarHerramienta(
      "proponer_recalculo",
      { oferta_id: 7, motivo: "  la oferta cambio  " },
      { lecturas: lecturasFalsas(), delimitador, propuestas },
    );

    expect(r).toEqual({ ok: true, texto: JSON.stringify({ propuestaId: 21 }) });
    expect(gestor.proponerRecalculo).toHaveBeenCalledWith({
      sesionId,
      mensajeId: 5,
      ofertaId: 7,
      motivo: "la oferta cambio",
    });
    expect(gestor.proponerCambioEstado).toBeUndefined();
  });

  it.each([
    ["argumentos extra", { oferta_id: 7, motivo: "x", estado: "interesa" }],
    ["motivo vacio", { oferta_id: 7, motivo: "   " }],
    ["oferta invalida", { oferta_id: "7", motivo: "x" }],
  ])("rechaza %s sin llamar al gestor", async (_nombre, argumentos) => {
    const { propuestas, gestor } = contexto();

    const r = await ejecutarHerramienta("proponer_recalculo", argumentos, {
      lecturas: lecturasFalsas(),
      delimitador,
      propuestas,
    });

    expect(r.ok).toBe(false);
    expect(gestor.proponerRecalculo).not.toHaveBeenCalled();
  });

  it("devuelve el motivo del rechazo del gestor como error de herramienta", async () => {
    const { propuestas } = contexto({
      proponerRecalculo: vi.fn(async () => ({ ok: false as const, error: "la oferta no tiene puntuacion" })),
    });

    const r = await ejecutarHerramienta(
      "proponer_recalculo",
      { oferta_id: 7, motivo: "x" },
      { lecturas: lecturasFalsas(), delimitador, propuestas },
    );

    expect(r).toEqual({ ok: false, error: "la oferta no tiene puntuacion" });
  });

  it("sin contexto de propuestas responde error", async () => {
    const r = await ejecutarHerramienta(
      "proponer_recalculo",
      { oferta_id: 7, motivo: "x" },
      { lecturas: lecturasFalsas(), delimitador },
    );

    expect(r.ok).toBe(false);
  });

  it("un fallo inesperado del gestor no filtra su mensaje", async () => {
    const { propuestas } = contexto({
      proponerRecalculo: vi.fn(async () => {
        throw new Error(SECRETO_FALSO);
      }),
    });

    const r = await ejecutarHerramienta(
      "proponer_recalculo",
      { oferta_id: 7, motivo: "x" },
      { lecturas: lecturasFalsas(), delimitador, propuestas },
    );

    expect(r).toEqual({ ok: false, error: "error interno al consultar" });
  });
});

describe("seleccionarPerfilBusqueda", () => {
  it("incluye solo las secciones permitidas del perfil real", () => {
    const ruta = fileURLToPath(new URL("../../../../config/perfil.yaml", import.meta.url));
    const perfil = cargarPerfil(ruta);
    const sel = seleccionarPerfilBusqueda(perfil);
    for (const prohibida of ["candidato", "candidaturas", "avisos", "empresas_semilla", "version"]) {
      expect(sel).not.toHaveProperty(prohibida);
    }
    const permitidas = [
      "ubicacion",
      "contrato",
      "sueldo",
      "prioridad_principal",
      "puestos",
      "ambitos_que_suben_puntuacion",
      "ambitos_neutros",
      "descartes",
      "experiencia_pedida",
      "tipos_de_empresa",
      "baremo",
    ];
    for (const clave of permitidas) {
      if (clave in perfil) {
        expect(sel).toHaveProperty(clave);
      }
    }
    expect(Object.keys(sel).every((k) => permitidas.includes(k))).toBe(true);
    expect(sel).toHaveProperty("baremo");
  });
});
