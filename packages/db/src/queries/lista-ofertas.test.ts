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
});
