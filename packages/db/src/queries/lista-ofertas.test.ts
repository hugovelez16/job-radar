import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  insertarEmpresa,
  insertarOferta,
  openTestDb,
  truncateTables,
  type Db,
  type TestDb,
} from "../../tests/helpers";
import {
  estadosOferta,
  puntuaciones,
  type DesglosePuntuacion,
  type EstadoOferta,
} from "../schema";
import {
  contarOfertas,
  contarOfertasOcultas,
  LIMITE_OFERTAS_POR_DEFECTO,
  listarOfertas,
  ORDENES_OFERTAS,
  ZONAS_UBICACION,
} from "./lista-ofertas";

type Estado = EstadoOferta["estado"];

describe.skipIf(!process.env.TEST_DATABASE_URL)("listarOfertas", () => {
  let base: TestDb;
  let db: Db;
  let empresaId: number;

  beforeAll(async () => {
    base = await openTestDb();
    db = base.db;
  }, 60_000);

  beforeEach(async () => {
    await truncateTables(db);
    empresaId = await insertarEmpresa(db, { nombre: "Acme" });
  });

  afterAll(async () => {
    await base.close();
  });

  async function puntuar(
    ofertaId: number,
    valor: number,
    creadaEn = new Date("2026-01-10T09:00:00Z"),
    resumen: string | null = null,
  ): Promise<void> {
    await db
      .insert(puntuaciones)
      .values({ ofertaId, puntuacion: valor, motivo: "Motivo de prueba", creadaEn, resumen });
  }

  async function fijarEstado(ofertaId: number, estado: Estado): Promise<void> {
    await db.insert(estadosOferta).values({ ofertaId, estado });
  }

  it("devuelve titulo, empresa, ubicacion y sueldo de cada oferta", async () => {
    const id = await insertarOferta(db, {
      empresaId,
      titulo: "Backend Node",
      ubicacion: "Madrid",
      sueldo: "45.000 EUR",
    });

    expect(await listarOfertas(db)).toEqual([
      {
        id,
        titulo: "Backend Node",
        empresa: "Acme",
        ubicacion: "Madrid",
        sueldo: "45.000 EUR",
        zonaUbicacion: null,
        sueldoMin: null,
        sueldoMax: null,
        sueldoMoneda: null,
        sueldoPeriodo: null,
        puntuacion: null,
        estado: "nueva",
        modalidad: "desconocida",
        resumen: null,
      },
    ]);
  });

  it("devuelve el resumen de la puntuacion mas reciente y null si no hay resumen", async () => {
    const conResumen = await insertarOferta(db, { empresaId, idExterno: "con" });
    const sinResumen = await insertarOferta(db, { empresaId, idExterno: "sin" });
    const sinPuntuar = await insertarOferta(db, { empresaId, idExterno: "ninguna" });
    await puntuar(conResumen, 30, new Date("2026-01-10T09:00:00Z"), "Resumen antiguo.");
    await puntuar(conResumen, 80, new Date("2026-02-10T09:00:00Z"), "Resumen reciente.");
    await puntuar(sinResumen, 50);

    const filas = await listarOfertas(db);
    const resumenDe = (id: number) => filas.find((fila) => fila.id === id)?.resumen;

    expect(resumenDe(conResumen)).toBe("Resumen reciente.");
    expect(resumenDe(sinResumen)).toBeNull();
    expect(resumenDe(sinPuntuar)).toBeNull();
  });

  it("filtra por modalidad con paginacion y conteo coherentes", async () => {
    const r1 = await insertarOferta(db, { empresaId, idExterno: "r1", ubicacion: "Remoto" });
    const r2 = await insertarOferta(db, { empresaId, idExterno: "r2", titulo: "Remote Engineer" });
    const h1 = await insertarOferta(db, { empresaId, idExterno: "h1", ubicacion: "Madrid (hibrido)" });
    const p1 = await insertarOferta(db, { empresaId, idExterno: "p1", ubicacion: "Madrid (presencial)" });
    await insertarOferta(db, { empresaId, idExterno: "d1", ubicacion: "Madrid" });

    expect((await listarOfertas(db, { modalidad: "remoto" })).map((f) => f.id)).toEqual([r2, r1]);
    expect((await listarOfertas(db, { modalidad: "hibrido" })).map((f) => f.id)).toEqual([h1]);
    expect((await listarOfertas(db, { modalidad: "presencial" })).map((f) => f.id)).toEqual([p1]);
    expect((await listarOfertas(db, { modalidad: "remoto" }))[0]).not.toHaveProperty("texto");

    expect(await contarOfertas(db, { modalidad: "remoto" })).toBe(2);
    expect(await contarOfertas(db, { modalidad: "hibrido" })).toBe(1);
    expect(await contarOfertas(db, { modalidad: "presencial" })).toBe(1);

    const pagina = await listarOfertas(db, { modalidad: "remoto", limite: 1, desplazamiento: 1 });
    expect(pagina.map((f) => f.id)).toEqual([r1]);
    expect(pagina[0]?.modalidad).toBe("remoto");
  });

  it("devuelve ubicacion y sueldo nulos cuando la oferta no los tiene", async () => {
    await insertarOferta(db, { empresaId });

    const [fila] = await listarOfertas(db);

    expect(fila).toMatchObject({ ubicacion: null, sueldo: null });
  });

  it("devuelve una lista vacia si no hay ofertas", async () => {
    expect(await listarOfertas(db)).toEqual([]);
  });

  it("usa la puntuacion mas reciente de la oferta", async () => {
    const id = await insertarOferta(db, { empresaId });
    await puntuar(id, 30, new Date("2026-01-10T09:00:00Z"));
    await puntuar(id, 80, new Date("2026-02-10T09:00:00Z"));

    const [fila] = await listarOfertas(db);

    expect(fila?.puntuacion).toBe(80);
  });

  it("ordena por puntuacion descendente, con las nulas al final y luego por id descendente", async () => {
    const a = await insertarOferta(db, { empresaId, idExterno: "a" });
    const b = await insertarOferta(db, { empresaId, idExterno: "b" });
    const c = await insertarOferta(db, { empresaId, idExterno: "c" });
    const d = await insertarOferta(db, { empresaId, idExterno: "d" });
    await puntuar(a, 50);
    await puntuar(c, 90);
    await puntuar(d, 50);

    const ids = (await listarOfertas(db)).map((fila) => fila.id);

    // c (90), luego d y a (50, desempate por id descendente), y b sin puntuacion.
    expect(ids).toEqual([c, d, a, b]);
  });

  it("ordena por puntuacion descendente tambien cuando hay filas antiguas sin desglose y filas con desglose", async () => {
    const desglose: DesglosePuntuacion = {
      version: 1,
      prioridad: "aprender",
      variables: [{ variable: "puesto", peso: 30, factor: 1, puntos: 30, detalle: "prioritario" }],
      penalizaciones: [],
      total: 70,
    };
    const antigua = await insertarOferta(db, { empresaId, idExterno: "antigua" });
    const conDesglose = await insertarOferta(db, { empresaId, idExterno: "con-desglose" });
    await db.insert(puntuaciones).values({
      ofertaId: antigua,
      puntuacion: 40,
      motivo: "Fila antigua",
      creadaEn: new Date("2026-01-10T09:00:00Z"),
    });
    await db.insert(puntuaciones).values({
      ofertaId: conDesglose,
      puntuacion: 70,
      motivo: "Con desglose",
      desglose,
      creadaEn: new Date("2026-01-10T09:00:00Z"),
    });

    const ids = (await listarOfertas(db)).map((fila) => fila.id);

    expect(ids).toEqual([conDesglose, antigua]);
  });

  it("excluye las ofertas desaparecidas", async () => {
    const visible = await insertarOferta(db, { empresaId, idExterno: "visible" });
    await insertarOferta(db, { empresaId, idExterno: "oculta", desaparecida: true });

    const ids = (await listarOfertas(db)).map((fila) => fila.id);

    expect(ids).toEqual([visible]);
  });

  it("sin filtro excluye las ofertas descartadas y el total y la paginacion coinciden", async () => {
    const nuevaSinFila = await insertarOferta(db, { empresaId, idExterno: "a" });
    const nuevaConFila = await insertarOferta(db, { empresaId, idExterno: "b" });
    const interesa = await insertarOferta(db, { empresaId, idExterno: "c" });
    const aplicada = await insertarOferta(db, { empresaId, idExterno: "d" });
    const entrevista = await insertarOferta(db, { empresaId, idExterno: "e" });
    const descartada = await insertarOferta(db, { empresaId, idExterno: "f" });
    await fijarEstado(nuevaConFila, "nueva");
    await fijarEstado(interesa, "interesa");
    await fijarEstado(aplicada, "aplicada");
    await fijarEstado(entrevista, "entrevista");
    await fijarEstado(descartada, "descartada");
    await puntuar(descartada, 100);
    await puntuar(interesa, 90);
    await puntuar(aplicada, 80);
    await puntuar(entrevista, 70);
    await puntuar(nuevaConFila, 60);
    await puntuar(nuevaSinFila, 50);

    const filas = await listarOfertas(db);
    const total = await contarOfertas(db);

    expect(filas.map((fila) => [fila.id, fila.estado])).toEqual([
      [interesa, "interesa"],
      [aplicada, "aplicada"],
      [entrevista, "entrevista"],
      [nuevaConFila, "nueva"],
      [nuevaSinFila, "nueva"],
    ]);
    expect(total).toBe(5);

    const pagina1 = await listarOfertas(db, { limite: 2, desplazamiento: 0 });
    const pagina2 = await listarOfertas(db, { limite: 2, desplazamiento: 2 });
    const pagina3 = await listarOfertas(db, { limite: 2, desplazamiento: 4 });
    expect([...pagina1, ...pagina2, ...pagina3].map((fila) => fila.id)).toEqual([
      interesa,
      aplicada,
      entrevista,
      nuevaConFila,
      nuevaSinFila,
    ]);
  });

  it("con estado 'descartada' muestra solo las descartadas no desaparecidas y su total coincide", async () => {
    await insertarOferta(db, { empresaId, idExterno: "a" });
    const descartada = await insertarOferta(db, { empresaId, idExterno: "b" });
    const descartadaDesaparecida = await insertarOferta(db, {
      empresaId,
      idExterno: "c",
      desaparecida: true,
    });
    await fijarEstado(descartada, "descartada");
    await fijarEstado(descartadaDesaparecida, "descartada");

    const filas = await listarOfertas(db, { estado: "descartada" });

    expect(filas.map((fila) => [fila.id, fila.estado])).toEqual([[descartada, "descartada"]]);
    expect(await contarOfertas(db, { estado: "descartada" })).toBe(1);
  });

  it("con incluirDescartadas incluye todos los estados no desaparecidos y su total coincide", async () => {
    const nueva = await insertarOferta(db, { empresaId, idExterno: "a" });
    const interesa = await insertarOferta(db, { empresaId, idExterno: "b" });
    const descartada = await insertarOferta(db, { empresaId, idExterno: "c" });
    const desaparecida = await insertarOferta(db, {
      empresaId,
      idExterno: "d",
      desaparecida: true,
    });
    await fijarEstado(interesa, "interesa");
    await fijarEstado(descartada, "descartada");
    await fijarEstado(desaparecida, "descartada");

    const filas = await listarOfertas(db, { incluirDescartadas: true });

    expect(filas.map((fila) => [fila.id, fila.estado])).toEqual(
      expect.arrayContaining([
        [nueva, "nueva"],
        [interesa, "interesa"],
        [descartada, "descartada"],
      ]),
    );
    expect(filas).toHaveLength(3);
    expect(await contarOfertas(db, { incluirDescartadas: true })).toBe(3);
  });

  it("prioriza el filtro de estado concreto frente a incluirDescartadas", async () => {
    const interesa = await insertarOferta(db, { empresaId, idExterno: "a" });
    const descartada = await insertarOferta(db, { empresaId, idExterno: "b" });
    await fijarEstado(interesa, "interesa");
    await fijarEstado(descartada, "descartada");

    const filas = await listarOfertas(db, { estado: "interesa", incluirDescartadas: true });

    expect(filas.map((fila) => [fila.id, fila.estado])).toEqual([[interesa, "interesa"]]);
    expect(await contarOfertas(db, { estado: "interesa", incluirDescartadas: true })).toBe(1);
  });

  it("sin filtro oculta las rechazadas por el agente y el total coincide", async () => {
    const nuevaSinFila = await insertarOferta(db, { empresaId, idExterno: "a" });
    const interesa = await insertarOferta(db, { empresaId, idExterno: "b" });
    const rechazada = await insertarOferta(db, { empresaId, idExterno: "c" });
    await fijarEstado(interesa, "interesa");
    await fijarEstado(rechazada, "rechazada_por_agente");
    await puntuar(interesa, 90);
    await puntuar(rechazada, 95);
    await puntuar(nuevaSinFila, 50);

    const filas = await listarOfertas(db);

    expect(filas.map((fila) => fila.id).sort((a, b) => a - b)).toEqual(
      [nuevaSinFila, interesa].sort((a, b) => a - b),
    );
    expect(await contarOfertas(db)).toBe(2);
  });

  it("con estado 'rechazada_por_agente' muestra solo esas, sin desaparecidas, y su total coincide", async () => {
    await insertarOferta(db, { empresaId, idExterno: "a" });
    const rechazada = await insertarOferta(db, { empresaId, idExterno: "b" });
    const rechazadaDesaparecida = await insertarOferta(db, {
      empresaId,
      idExterno: "c",
      desaparecida: true,
    });
    await fijarEstado(rechazada, "rechazada_por_agente");
    await fijarEstado(rechazadaDesaparecida, "rechazada_por_agente");

    const filas = await listarOfertas(db, { estado: "rechazada_por_agente" });

    expect(filas.map((fila) => [fila.id, fila.estado])).toEqual([
      [rechazada, "rechazada_por_agente"],
    ]);
    expect(await contarOfertas(db, { estado: "rechazada_por_agente" })).toBe(1);
  });

  it("con incluirDescartadas incluye las rechazadas por el agente y su total coincide", async () => {
    const nueva = await insertarOferta(db, { empresaId, idExterno: "a" });
    const rechazada = await insertarOferta(db, { empresaId, idExterno: "b" });
    await fijarEstado(rechazada, "rechazada_por_agente");

    const filas = await listarOfertas(db, { incluirDescartadas: true });

    expect(filas.map((fila) => [fila.id, fila.estado]).sort((a, b) => Number(a[0]) - Number(b[0]))).toEqual(
      [
        [nueva, "nueva"],
        [rechazada, "rechazada_por_agente"],
      ].sort((a, b) => Number(a[0]) - Number(b[0])),
    );
    expect(await contarOfertas(db, { incluirDescartadas: true })).toBe(2);
  });

  it("contarOfertasOcultas cuenta descartadas y rechazadas por el agente respetando busqueda y modalidad", async () => {
    await insertarOferta(db, { empresaId, idExterno: "nueva", titulo: "DevOps Nueva" });
    const descartada = await insertarOferta(db, {
      empresaId,
      idExterno: "desc",
      titulo: "DevOps Descartada",
      ubicacion: "Remoto",
    });
    const rechazada = await insertarOferta(db, {
      empresaId,
      idExterno: "rech",
      titulo: "SRE Rechazada",
      ubicacion: "Madrid (hibrido)",
    });
    const desaparecida = await insertarOferta(db, {
      empresaId,
      idExterno: "desap",
      titulo: "DevOps Desaparecida",
      desaparecida: true,
    });
    await fijarEstado(descartada, "descartada");
    await fijarEstado(rechazada, "rechazada_por_agente");
    await fijarEstado(desaparecida, "rechazada_por_agente");

    expect(await contarOfertasOcultas(db)).toBe(2);
    expect(await contarOfertasOcultas(db, { busqueda: "sre" })).toBe(1);
    expect(await contarOfertasOcultas(db, { modalidad: "remoto" })).toBe(1);
    expect(await contarOfertasOcultas(db, { busqueda: "devops", modalidad: "hibrido" })).toBe(0);
  });

  it("filtra por estado", async () => {
    await insertarOferta(db, { empresaId, idExterno: "a" });
    const b = await insertarOferta(db, { empresaId, idExterno: "b" });
    const c = await insertarOferta(db, { empresaId, idExterno: "c" });
    await fijarEstado(b, "interesa");
    await fijarEstado(c, "descartada");

    const filas = await listarOfertas(db, { estado: "interesa" });

    expect(filas.map((fila) => [fila.id, fila.estado])).toEqual([[b, "interesa"]]);
  });

  it("el filtro 'nueva' incluye las ofertas sin fila en estados_oferta", async () => {
    const sinFila = await insertarOferta(db, { empresaId, idExterno: "a" });
    const interesa = await insertarOferta(db, { empresaId, idExterno: "b" });
    await fijarEstado(interesa, "interesa");

    const ids = (await listarOfertas(db, { estado: "nueva" })).map((fila) => fila.id);

    expect(ids).toEqual([sinFila]);
  });

  it("el filtro de estado tambien excluye las ofertas desaparecidas", async () => {
    const oculta = await insertarOferta(db, {
      empresaId,
      idExterno: "oculta",
      desaparecida: true,
    });
    await fijarEstado(oculta, "interesa");

    expect(await listarOfertas(db, { estado: "interesa" })).toEqual([]);
  });

  it("aplica limite 50 por defecto y permite paginar con limite y desplazamiento manteniendo el orden", async () => {
    expect(LIMITE_OFERTAS_POR_DEFECTO).toBe(50);

    const a = await insertarOferta(db, { empresaId, idExterno: "a" });
    const b = await insertarOferta(db, { empresaId, idExterno: "b" });
    const c = await insertarOferta(db, { empresaId, idExterno: "c" });
    const d = await insertarOferta(db, { empresaId, idExterno: "d" });
    const e = await insertarOferta(db, { empresaId, idExterno: "e" });
    await puntuar(a, 40);
    await puntuar(b, 90);
    await puntuar(c, 70);
    await puntuar(d, 70);
    // Orden esperado: b (90), d (70), c (70), a (40), e (null).

    const pagina1 = await listarOfertas(db, { limite: 2, desplazamiento: 0 });
    const pagina2 = await listarOfertas(db, { limite: 2, desplazamiento: 2 });
    const pagina3 = await listarOfertas(db, { limite: 2, desplazamiento: 4 });

    expect(pagina1.map((fila) => fila.id)).toEqual([b, d]);
    expect(pagina2.map((fila) => fila.id)).toEqual([c, a]);
    expect(pagina3.map((fila) => fila.id)).toEqual([e]);
    expect(await contarOfertas(db)).toBe(5);
  });

  it("limita a 50 filas por defecto cuando hay mas ofertas en la base de datos", async () => {
    for (let i = 1; i <= 55; i += 1) {
      await insertarOferta(db, { empresaId, idExterno: `of-${i}`, titulo: `Oferta ${i}` });
    }

    const primeraPagina = await listarOfertas(db);
    const segundaPagina = await listarOfertas(db, { desplazamiento: 50 });

    expect(primeraPagina).toHaveLength(50);
    expect(segundaPagina).toHaveLength(5);
    expect(await contarOfertas(db)).toBe(55);
  });

  it("busca por texto en titulo y empresa sin distinguir mayusculas y combinando con estado", async () => {
    const otraEmpresa = await insertarEmpresa(db, { nombre: "Nube Solar" });
    const a = await insertarOferta(db, {
      empresaId,
      idExterno: "a",
      titulo: "Ingeniero DevOps Senior",
    });
    const b = await insertarOferta(db, {
      empresaId: otraEmpresa,
      idExterno: "b",
      titulo: "Desarrollador Backend",
    });
    const c = await insertarOferta(db, {
      empresaId,
      idExterno: "c",
      titulo: "Analista de Datos",
    });
    await fijarEstado(a, "interesa");
    await fijarEstado(b, "interesa");
    await fijarEstado(c, "descartada");

    const porTitulo = await listarOfertas(db, { busqueda: "devops" });
    expect(porTitulo.map((fila) => fila.id)).toEqual([a]);
    expect(await contarOfertas(db, { busqueda: "devops" })).toBe(1);

    const porEmpresa = await listarOfertas(db, { busqueda: "SOLAR" });
    expect(porEmpresa.map((fila) => fila.id)).toEqual([b]);
    expect(await contarOfertas(db, { busqueda: "SOLAR" })).toBe(1);

    const combinado = await listarOfertas(db, { estado: "interesa", busqueda: "backend" });
    expect(combinado.map((fila) => fila.id)).toEqual([b]);
    expect(await contarOfertas(db, { estado: "interesa", busqueda: "backend" })).toBe(1);

    const sinCoincidencias = await listarOfertas(db, { estado: "descartada", busqueda: "devops" });
    expect(sinCoincidencias).toEqual([]);
    expect(await contarOfertas(db, { estado: "descartada", busqueda: "devops" })).toBe(0);

    // La oferta descartada no aparece en la busqueda por defecto, pero si con estado descartada o incluirDescartadas.
    expect(await listarOfertas(db, { busqueda: "analista" })).toEqual([]);
    expect(await contarOfertas(db, { busqueda: "analista" })).toBe(0);
    expect((await listarOfertas(db, { estado: "descartada", busqueda: "analista" })).map((fila) => fila.id)).toEqual([c]);
    expect(await contarOfertas(db, { estado: "descartada", busqueda: "analista" })).toBe(1);
    expect(
      (await listarOfertas(db, { incluirDescartadas: true, busqueda: "analista" })).map(
        (fila) => fila.id,
      ),
    ).toEqual([c]);
    expect(await contarOfertas(db, { incluirDescartadas: true, busqueda: "analista" })).toBe(1);
  });

  it("escapa comodines LIKE y trata entradas con sintaxis SQL de forma parametrizada", async () => {
    const literal = await insertarOferta(db, {
      empresaId,
      idExterno: "literal",
      titulo: "Ingeniero 100% remoto_cloud",
    });
    await insertarOferta(db, {
      empresaId,
      idExterno: "otra",
      titulo: "Ingeniero 1000 remotoXcloud",
    });

    const conPorcentaje = await listarOfertas(db, { busqueda: "100%" });
    expect(conPorcentaje.map((fila) => fila.id)).toEqual([literal]);

    const conGuionBajo = await listarOfertas(db, { busqueda: "remoto_cloud" });
    expect(conGuionBajo.map((fila) => fila.id)).toEqual([literal]);

    const intentoSql = await listarOfertas(db, { busqueda: "' OR 1=1 --" });
    expect(intentoSql).toEqual([]);
    expect(await contarOfertas(db, { busqueda: "' OR 1=1 --" })).toBe(0);
  });

  it("ignora busqueda vacia o solo con espacios y acota limite/desplazamiento negativos", async () => {
    const id = await insertarOferta(db, { empresaId, idExterno: "unica" });

    expect((await listarOfertas(db, { busqueda: "   " })).map((fila) => fila.id)).toEqual([id]);
    expect(
      (await listarOfertas(db, { limite: -5, desplazamiento: -10 })).map((fila) => fila.id),
    ).toEqual([id]);
  });

  // Ids de las filas devueltas por listarOfertas, en el orden devuelto.
  const idsDe = async (filtro?: Parameters<typeof listarOfertas>[1]): Promise<number[]> =>
    (await listarOfertas(db, filtro)).map((fila) => fila.id);

  const ordenados = (ids: number[]): number[] => [...ids].sort((a, b) => a - b);

  it("exporta las nueve zonas de ubicacion y los cuatro criterios de orden", () => {
    expect(ZONAS_UBICACION).toEqual([
      "granada",
      "andalucia",
      "espana",
      "europa",
      "remoto_espana",
      "remoto_europa",
      "remoto_global",
      "fuera_de_europa",
      "remoto_fuera_de_europa",
    ]);
    expect(ORDENES_OFERTAS).toEqual(["puntuacion", "sueldo", "zona", "modalidad"]);
  });

  it("devuelve zona y sueldo estructurados en cada fila y nulos cuando no existen", async () => {
    const conDatos = await insertarOferta(db, {
      empresaId,
      idExterno: "con",
      zonaUbicacion: "granada",
      sueldoMin: 35000,
      sueldoMax: 42000,
      sueldoMoneda: "EUR",
      sueldoPeriodo: "ano",
    });
    const sinDatos = await insertarOferta(db, { empresaId, idExterno: "sin" });

    const filas = await listarOfertas(db);
    const filaDe = (id: number) => filas.find((fila) => fila.id === id);

    expect(filaDe(conDatos)).toMatchObject({
      zonaUbicacion: "granada",
      sueldoMin: 35000,
      sueldoMax: 42000,
      sueldoMoneda: "EUR",
      sueldoPeriodo: "ano",
    });
    expect(filaDe(sinDatos)).toMatchObject({
      zonaUbicacion: null,
      sueldoMin: null,
      sueldoMax: null,
      sueldoMoneda: null,
      sueldoPeriodo: null,
    });
  });

  it("filtra por zona y excluye las ofertas sin zona, con conteo coherente", async () => {
    const granada = await insertarOferta(db, { empresaId, idExterno: "g", zonaUbicacion: "granada" });
    const remotoEspana = await insertarOferta(db, {
      empresaId,
      idExterno: "re",
      zonaUbicacion: "remoto_espana",
    });
    await insertarOferta(db, { empresaId, idExterno: "nula" });

    expect(await idsDe({ zona: "granada" })).toEqual([granada]);
    expect(await idsDe({ zona: "remoto_espana" })).toEqual([remotoEspana]);
    expect(await idsDe({ zona: "europa" })).toEqual([]);
    expect(await contarOfertas(db, { zona: "granada" })).toBe(1);
    expect(await contarOfertas(db, { zona: "europa" })).toBe(0);
  });

  it("usa la modalidad guardada antes que la detectada y la devuelve en la fila", async () => {
    const guardadaPresencial = await insertarOferta(db, {
      empresaId,
      idExterno: "gp",
      ubicacion: "Remote",
      modalidad: "presencial",
    });
    const detectadaRemota = await insertarOferta(db, {
      empresaId,
      idExterno: "dr",
      ubicacion: "Remoto",
    });
    const sinPistas = await insertarOferta(db, { empresaId, idExterno: "sp", ubicacion: "Madrid" });

    expect(await idsDe({ modalidad: "remoto" })).toEqual([detectadaRemota]);
    expect(await idsDe({ modalidad: "presencial" })).toEqual([guardadaPresencial]);
    expect(await contarOfertas(db, { modalidad: "remoto" })).toBe(1);

    const filas = await listarOfertas(db);
    expect(filas.find((fila) => fila.id === guardadaPresencial)?.modalidad).toBe("presencial");
    expect(filas.find((fila) => fila.id === detectadaRemota)?.modalidad).toBe("remoto");
    expect(filas.find((fila) => fila.id === sinPistas)?.modalidad).toBe("desconocida");
  });

  it("pagina y cuenta el filtro de modalidad mezclando filas con modalidad guardada y detectada", async () => {
    const remotas: number[] = [];
    for (let i = 1; i <= 3; i += 1) {
      remotas.push(
        await insertarOferta(db, {
          empresaId,
          idExterno: `guardada-${i}`,
          ubicacion: "Madrid",
          modalidad: "remoto",
        }),
      );
    }
    for (let i = 1; i <= 2; i += 1) {
      remotas.push(
        await insertarOferta(db, { empresaId, idExterno: `detectada-${i}`, ubicacion: "Remoto" }),
      );
    }
    // Presencial guardada con pista remota en la ubicacion: no debe entrar en el filtro remoto.
    await insertarOferta(db, {
      empresaId,
      idExterno: "presencial",
      ubicacion: "Remote",
      modalidad: "presencial",
    });

    // Sin puntuaciones el orden por defecto es id descendente.
    const esperados = [...remotas].sort((a, b) => b - a);
    const pagina1 = await listarOfertas(db, { modalidad: "remoto", limite: 2, desplazamiento: 0 });
    const pagina2 = await listarOfertas(db, { modalidad: "remoto", limite: 2, desplazamiento: 2 });
    const pagina3 = await listarOfertas(db, { modalidad: "remoto", limite: 2, desplazamiento: 4 });

    expect([pagina1.length, pagina2.length, pagina3.length]).toEqual([2, 2, 1]);
    expect([...pagina1, ...pagina2, ...pagina3].map((fila) => fila.id)).toEqual(esperados);
    expect([...pagina1, ...pagina2, ...pagina3].every((fila) => fila.modalidad === "remoto")).toBe(
      true,
    );
    expect(await contarOfertas(db, { modalidad: "remoto" })).toBe(5);
  });

  it("filtra por sueldo minimo anual en EUR aplicando el factor de cada periodo", async () => {
    const ano = await insertarOferta(db, {
      empresaId,
      idExterno: "ano",
      sueldoMin: 45000,
      sueldoMax: 45000,
      sueldoMoneda: "EUR",
      sueldoPeriodo: "ano",
    });
    // 3500 x 12 = 42000, justo en el limite: debe entrar.
    const mes = await insertarOferta(db, {
      empresaId,
      idExterno: "mes",
      sueldoMin: 3500,
      sueldoMax: 3500,
      sueldoMoneda: "EUR",
      sueldoPeriodo: "mes",
    });
    // 200 x 220 = 44000.
    const dia = await insertarOferta(db, {
      empresaId,
      idExterno: "dia",
      sueldoMin: 200,
      sueldoMax: 200,
      sueldoMoneda: "EUR",
      sueldoPeriodo: "dia",
    });
    // 25 x 1760 = 44000.
    const hora = await insertarOferta(db, {
      empresaId,
      idExterno: "hora",
      sueldoMin: 25,
      sueldoMax: 25,
      sueldoMoneda: "EUR",
      sueldoPeriodo: "hora",
    });
    // Por debajo del minimo: anual 41000 y 20 x 1760 = 35200.
    await insertarOferta(db, {
      empresaId,
      idExterno: "bajo",
      sueldoMin: 41000,
      sueldoMax: 41000,
      sueldoMoneda: "EUR",
      sueldoPeriodo: "ano",
    });
    await insertarOferta(db, {
      empresaId,
      idExterno: "hora-baja",
      sueldoMin: 20,
      sueldoMax: 20,
      sueldoMoneda: "EUR",
      sueldoPeriodo: "hora",
    });
    // Otra moneda: no se compara en EUR.
    await insertarOferta(db, {
      empresaId,
      idExterno: "usd",
      sueldoMin: 90000,
      sueldoMax: 90000,
      sueldoMoneda: "USD",
      sueldoPeriodo: "ano",
    });
    // Sin sueldo_max no hay anual calculable.
    await insertarOferta(db, {
      empresaId,
      idExterno: "sin-max",
      sueldoMin: 50000,
      sueldoMoneda: "EUR",
      sueldoPeriodo: "ano",
    });
    await insertarOferta(db, { empresaId, idExterno: "sin-sueldo" });

    expect(ordenados(await idsDe({ sueldoMinimo: 42000 }))).toEqual(
      ordenados([ano, mes, dia, hora]),
    );
    expect(await contarOfertas(db, { sueldoMinimo: 42000 })).toBe(4);
  });

  it("ordena por sueldo anual EUR descendente con nulos al final y desempates por puntuacion e id", async () => {
    const s1 = await insertarOferta(db, {
      empresaId,
      idExterno: "s1",
      sueldoMin: 50000,
      sueldoMax: 50000,
      sueldoMoneda: "EUR",
      sueldoPeriodo: "ano",
    });
    // 4000 x 12 = 48000.
    const s2 = await insertarOferta(db, {
      empresaId,
      idExterno: "s2",
      sueldoMin: 4000,
      sueldoMax: 4000,
      sueldoMoneda: "EUR",
      sueldoPeriodo: "mes",
    });
    const s3 = await insertarOferta(db, {
      empresaId,
      idExterno: "s3",
      sueldoMin: 50000,
      sueldoMax: 50000,
      sueldoMoneda: "EUR",
      sueldoPeriodo: "ano",
    });
    // Mismo sueldo que s1 y sin puntuacion: va detras de s1 y s7.
    const s4 = await insertarOferta(db, {
      empresaId,
      idExterno: "s4",
      sueldoMin: 50000,
      sueldoMax: 50000,
      sueldoMoneda: "EUR",
      sueldoPeriodo: "ano",
    });
    const s5 = await insertarOferta(db, { empresaId, idExterno: "s5" });
    const s6 = await insertarOferta(db, {
      empresaId,
      idExterno: "s6",
      sueldoMin: 90000,
      sueldoMax: 90000,
      sueldoMoneda: "USD",
      sueldoPeriodo: "ano",
    });
    // Mismo sueldo y puntuacion que s1 pero id mayor: va antes que s1.
    const s7 = await insertarOferta(db, {
      empresaId,
      idExterno: "s7",
      sueldoMin: 50000,
      sueldoMax: 50000,
      sueldoMoneda: "EUR",
      sueldoPeriodo: "ano",
    });

    await puntuar(s1, 40);
    await puntuar(s2, 70);
    await puntuar(s3, 90);
    await puntuar(s5, 95);
    await puntuar(s6, 80);
    await puntuar(s7, 40);

    expect(await idsDe({ orden: "sueldo" })).toEqual([s3, s7, s1, s4, s2, s5, s6]);
  });

  it("ordena por zona segun el ranking, con las sin zona al final y desempates por puntuacion e id", async () => {
    const RANKING = [
      "granada",
      "andalucia",
      "espana",
      "remoto_espana",
      "europa",
      "remoto_europa",
      "remoto_global",
      "fuera_de_europa",
      "remoto_fuera_de_europa",
    ] as const;

    // Se insertan en orden inverso al ranking para que el orden no dependa del id.
    const porZona = new Map<string, number>();
    for (const zona of [...RANKING].reverse()) {
      const id = await insertarOferta(db, { empresaId, idExterno: `zona-${zona}`, zonaUbicacion: zona });
      porZona.set(zona, id);
      await puntuar(id, zona === "granada" ? 80 : 50);
    }
    // Segunda oferta en granada con id mayor pero menor puntuacion: debe ir despues de la primera.
    const granadaPeor = await insertarOferta(db, {
      empresaId,
      idExterno: "zona-granada-peor",
      zonaUbicacion: "granada",
    });
    await puntuar(granadaPeor, 50);
    // Sin zona con puntuacion alta: va al final igualmente.
    const sinZona = await insertarOferta(db, { empresaId, idExterno: "zona-sin" });
    await puntuar(sinZona, 99);

    const esperados = [
      porZona.get("granada"),
      granadaPeor,
      ...RANKING.slice(1).map((zona) => porZona.get(zona)),
      sinZona,
    ];

    expect(await idsDe({ orden: "zona" })).toEqual(esperados);
  });

  it("ordena por modalidad guardada (remoto, hibrido, presencial) con las sin modalidad guardada al final", async () => {
    const presencial = await insertarOferta(db, {
      empresaId,
      idExterno: "m-presencial",
      modalidad: "presencial",
    });
    const hibrido = await insertarOferta(db, { empresaId, idExterno: "m-hibrido", modalidad: "hibrido" });
    const remotoBajo = await insertarOferta(db, {
      empresaId,
      idExterno: "m-remoto-bajo",
      modalidad: "remoto",
    });
    const remotoAlto = await insertarOferta(db, {
      empresaId,
      idExterno: "m-remoto-alto",
      modalidad: "remoto",
    });
    // Sin modalidad guardada aunque la ubicacion sea remota: va en el grupo nulo.
    const detectada = await insertarOferta(db, {
      empresaId,
      idExterno: "m-detectada",
      ubicacion: "Remoto",
    });
    const sinPistas = await insertarOferta(db, { empresaId, idExterno: "m-sin" });

    await puntuar(presencial, 60);
    await puntuar(hibrido, 50);
    await puntuar(remotoBajo, 40);
    await puntuar(remotoAlto, 70);
    await puntuar(detectada, 90);
    await puntuar(sinPistas, 30);

    expect(await idsDe({ orden: "modalidad" })).toEqual([
      remotoAlto,
      remotoBajo,
      hibrido,
      presencial,
      detectada,
      sinPistas,
    ]);
  });

  it("orden puntuacion coincide con el orden por defecto", async () => {
    const a = await insertarOferta(db, { empresaId, idExterno: "a" });
    const b = await insertarOferta(db, { empresaId, idExterno: "b" });
    const c = await insertarOferta(db, { empresaId, idExterno: "c" });
    await puntuar(a, 30);
    await puntuar(b, 90);

    const porDefecto = await idsDe();
    const explicito = await idsDe({ orden: "puntuacion" });

    expect(explicito).toEqual(porDefecto);
    expect(explicito).toEqual([b, a, c]);
  });

  it("combina zona, modalidad, sueldo minimo, orden, estado, busqueda y descartadas con conteos coherentes", async () => {
    const c1 = await insertarOferta(db, {
      empresaId,
      idExterno: "c1",
      titulo: "Backend Granada",
      zonaUbicacion: "granada",
      modalidad: "remoto",
      sueldoMin: 50000,
      sueldoMax: 50000,
      sueldoMoneda: "EUR",
      sueldoPeriodo: "ano",
    });
    await fijarEstado(c1, "interesa");
    await puntuar(c1, 60);

    // Sueldo por debajo del minimo.
    const c2 = await insertarOferta(db, {
      empresaId,
      idExterno: "c2",
      titulo: "Backend Granada",
      zonaUbicacion: "granada",
      modalidad: "remoto",
      sueldoMin: 30000,
      sueldoMax: 30000,
      sueldoMoneda: "EUR",
      sueldoPeriodo: "ano",
    });
    await puntuar(c2, 90);

    // Modalidad guardada presencial.
    const c3 = await insertarOferta(db, {
      empresaId,
      idExterno: "c3",
      titulo: "Backend Granada",
      zonaUbicacion: "granada",
      modalidad: "presencial",
      sueldoMin: 60000,
      sueldoMax: 60000,
      sueldoMoneda: "EUR",
      sueldoPeriodo: "ano",
    });
    await fijarEstado(c3, "interesa");

    // Zona distinta.
    const c4 = await insertarOferta(db, {
      empresaId,
      idExterno: "c4",
      titulo: "Frontend Espana",
      zonaUbicacion: "espana",
      modalidad: "remoto",
      sueldoMin: 55000,
      sueldoMax: 55000,
      sueldoMoneda: "EUR",
      sueldoPeriodo: "ano",
    });
    await fijarEstado(c4, "interesa");

    // Descartada, modalidad detectada remota y sueldo mensual anualizado a 60000.
    const c5 = await insertarOferta(db, {
      empresaId,
      idExterno: "c5",
      titulo: "Backend Granada",
      ubicacion: "Remoto",
      zonaUbicacion: "granada",
      sueldoMin: 5000,
      sueldoMax: 5000,
      sueldoMoneda: "EUR",
      sueldoPeriodo: "mes",
    });
    await fijarEstado(c5, "descartada");
    await puntuar(c5, 95);

    const c6 = await insertarOferta(db, {
      empresaId,
      idExterno: "c6",
      titulo: "Frontend Granada",
      zonaUbicacion: "granada",
      modalidad: "remoto",
      sueldoMin: 52000,
      sueldoMax: 52000,
      sueldoMoneda: "EUR",
      sueldoPeriodo: "ano",
    });
    await fijarEstado(c6, "interesa");
    await puntuar(c6, 70);

    const base = { zona: "granada" as const, modalidad: "remoto" as const, sueldoMinimo: 40000 };

    // Por defecto oculta la descartada (c5); orden sueldo: c6 (52000) antes que c1 (50000).
    expect(await idsDe({ ...base, orden: "sueldo" })).toEqual([c6, c1]);
    expect(await contarOfertas(db, { ...base, orden: "sueldo" })).toBe(2);

    // Con descartadas incluidas aparece c5 con 60000 anuales, primera por sueldo.
    expect(await idsDe({ ...base, orden: "sueldo", incluirDescartadas: true })).toEqual([c5, c6, c1]);
    expect(await contarOfertas(db, { ...base, orden: "sueldo", incluirDescartadas: true })).toBe(3);

    // Busqueda sobre el mismo conjunto.
    expect(
      await idsDe({ ...base, busqueda: "frontend", orden: "sueldo", incluirDescartadas: true }),
    ).toEqual([c6]);
    expect(
      await contarOfertas(db, { ...base, busqueda: "frontend", incluirDescartadas: true }),
    ).toBe(1);

    // Estado concreto y orden por puntuacion.
    expect(await idsDe({ ...base, estado: "interesa", orden: "puntuacion" })).toEqual([c6, c1]);
    expect(await contarOfertas(db, { ...base, estado: "interesa" })).toBe(2);
  });

  it("contarOfertasOcultas acepta zona, sueldo minimo y orden", async () => {
    await insertarOferta(db, {
      empresaId,
      idExterno: "visible",
      zonaUbicacion: "granada",
      sueldoMin: 50000,
      sueldoMax: 50000,
      sueldoMoneda: "EUR",
      sueldoPeriodo: "ano",
    });
    const h1 = await insertarOferta(db, {
      empresaId,
      idExterno: "oculta-1",
      zonaUbicacion: "granada",
      sueldoMin: 50000,
      sueldoMax: 50000,
      sueldoMoneda: "EUR",
      sueldoPeriodo: "ano",
    });
    const h2 = await insertarOferta(db, {
      empresaId,
      idExterno: "oculta-2",
      zonaUbicacion: "espana",
      sueldoMin: 50000,
      sueldoMax: 50000,
      sueldoMoneda: "EUR",
      sueldoPeriodo: "ano",
    });
    const h3 = await insertarOferta(db, {
      empresaId,
      idExterno: "oculta-3",
      zonaUbicacion: "granada",
      sueldoMin: 20000,
      sueldoMax: 20000,
      sueldoMoneda: "EUR",
      sueldoPeriodo: "ano",
    });
    await fijarEstado(h1, "descartada");
    await fijarEstado(h2, "rechazada_por_agente");
    await fijarEstado(h3, "descartada");

    expect(await contarOfertasOcultas(db, { zona: "granada" })).toBe(2);
    expect(await contarOfertasOcultas(db, { zona: "granada", sueldoMinimo: 40000 })).toBe(1);
    expect(await contarOfertasOcultas(db, { zona: "espana" })).toBe(1);
    expect(await contarOfertasOcultas(db, { orden: "sueldo" })).toBe(3);
  });
});
