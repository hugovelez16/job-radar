import { randomBytes, randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { crearVerificador, firmarPeticion, CABECERA_FIRMA } from "./firma.js";
import { iniciarServidorInterno } from "./servidor.js";
import type { ServicioAsistente } from "./servicio.js";
import type { ConfigAsistente } from "./tipos.js";

const secreto = randomBytes(32).toString("hex");

const config = { puerto: 8081 } as ConfigAsistente;

function servicioFalso(): { [K in keyof ServicioAsistente]: ReturnType<typeof vi.fn> } {
  return {
    procesarMensaje: vi.fn(async () => ({ estado: 200, cuerpo: { respuesta: "hola" } })),
    obtenerSesion: vi.fn(async (id: string) => ({ estado: 200, cuerpo: { sesionId: id } })),
    obtenerEstado: vi.fn(async () => ({ estado: 200, cuerpo: { activo: true } })),
    confirmarAccion: vi.fn(async () => ({ estado: 200, cuerpo: { estado: "ejecutada" } })),
    cancelarAccion: vi.fn(async () => ({ estado: 200, cuerpo: { estado: "cancelada" } })),
  };
}

let cerrar: (() => Promise<void>) | null = null;

afterEach(async () => {
  await cerrar?.();
  cerrar = null;
  vi.restoreAllMocks();
});

async function levantar(servicio = servicioFalso()) {
  const servidor = await iniciarServidorInterno({
    config,
    servicio: servicio as unknown as ServicioAsistente,
    verificador: crearVerificador({ secreto }),
    puerto: 0,
  });
  cerrar = servidor.cerrar;
  return { servicio, puerto: servidor.puerto };
}

interface Opciones {
  cuerpo?: string;
  cabeceras?: Record<string, string> | null;
  cuerpoEnviado?: string;
  ahora?: () => number;
}

// Firma la peticion (salvo `cabeceras: null`) y la envia al servidor real.
async function pedir(puerto: number, metodo: string, ruta: string, opciones: Opciones = {}) {
  const cuerpo = opciones.cuerpo ?? "";
  const cabeceras =
    opciones.cabeceras === null
      ? {}
      : (opciones.cabeceras ??
        firmarPeticion(
          secreto,
          { metodo, rutaConConsulta: ruta, cuerpo },
          opciones.ahora ? { ahora: opciones.ahora } : {},
        ));
  const enviado = opciones.cuerpoEnviado ?? cuerpo;
  const respuesta = await fetch(`http://127.0.0.1:${String(puerto)}${ruta}`, {
    method: metodo,
    headers: cabeceras,
    ...(enviado === "" ? {} : { body: enviado }),
  });
  return { estado: respuesta.status, texto: await respuesta.text(), respuesta };
}

const BASE = "/interno/asistente";

describe("iniciarServidorInterno: firma", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it("firma valida: 200 en estado y llama al servicio sin sesion", async () => {
    const { servicio, puerto } = await levantar();

    const r = await pedir(puerto, "GET", `${BASE}/estado`);

    expect(r.estado).toBe(200);
    expect(JSON.parse(r.texto)).toEqual({ activo: true });
    expect(r.respuesta.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(servicio.obtenerEstado).toHaveBeenCalledWith(null);
  });

  it("firma invalida: 401 con cuerpo vacio y sin llamar al servicio", async () => {
    const { servicio, puerto } = await levantar();
    const cabeceras = firmarPeticion(secreto, {
      metodo: "GET",
      rutaConConsulta: `${BASE}/estado`,
      cuerpo: "",
    });
    cabeceras[CABECERA_FIRMA] = "0".repeat(64);

    const r = await pedir(puerto, "GET", `${BASE}/estado`, { cabeceras });

    expect(r.estado).toBe(401);
    expect(r.texto).toBe("");
    expect(servicio.obtenerEstado).not.toHaveBeenCalled();
  });

  it("firmada con otro secreto: 401", async () => {
    const { puerto } = await levantar();
    const cabeceras = firmarPeticion(randomBytes(32).toString("hex"), {
      metodo: "GET",
      rutaConConsulta: `${BASE}/estado`,
      cuerpo: "",
    });

    const r = await pedir(puerto, "GET", `${BASE}/estado`, { cabeceras });

    expect(r.estado).toBe(401);
    expect(r.texto).toBe("");
  });

  it("marca vieja: 401", async () => {
    const { puerto } = await levantar();

    const r = await pedir(puerto, "GET", `${BASE}/estado`, {
      ahora: () => Date.now() - 120_000,
    });

    expect(r.estado).toBe(401);
    expect(r.texto).toBe("");
  });

  it("nonce repetido: la segunda peticion identica da 401", async () => {
    const { puerto } = await levantar();
    const cabeceras = firmarPeticion(secreto, {
      metodo: "GET",
      rutaConConsulta: `${BASE}/estado`,
      cuerpo: "",
    });

    const primera = await pedir(puerto, "GET", `${BASE}/estado`, { cabeceras });
    const segunda = await pedir(puerto, "GET", `${BASE}/estado`, { cabeceras });

    expect(primera.estado).toBe(200);
    expect(segunda.estado).toBe(401);
    expect(segunda.texto).toBe("");
  });

  it("sin cabeceras: 401", async () => {
    const { puerto } = await levantar();

    const r = await pedir(puerto, "GET", `${BASE}/estado`, { cabeceras: null });

    expect(r.estado).toBe(401);
    expect(r.texto).toBe("");
  });

  it("cuerpo alterado tras firmar: 401 y no llega al servicio", async () => {
    const { servicio, puerto } = await levantar();

    const r = await pedir(puerto, "POST", `${BASE}/mensajes`, {
      cuerpo: JSON.stringify({ sesionId: null, texto: "original" }),
      cuerpoEnviado: JSON.stringify({ sesionId: null, texto: "alterado" }),
    });

    expect(r.estado).toBe(401);
    expect(r.texto).toBe("");
    expect(servicio.procesarMensaje).not.toHaveBeenCalled();
  });

  it("una ruta desconocida o un metodo no permitido sin firma tambien dan 401", async () => {
    const { puerto } = await levantar();

    const a = await pedir(puerto, "GET", "/otra/cosa", { cabeceras: null });
    const b = await pedir(puerto, "DELETE", `${BASE}/estado`, { cabeceras: null });

    expect(a.estado).toBe(401);
    expect(b.estado).toBe(401);
  });
});

describe("iniciarServidorInterno: rutas", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it("GET estado reenvia la sesion de la consulta", async () => {
    const { servicio, puerto } = await levantar();
    const sesion = randomUUID();

    const r = await pedir(puerto, "GET", `${BASE}/estado?sesion=${sesion}`);

    expect(r.estado).toBe(200);
    expect(servicio.obtenerEstado).toHaveBeenCalledWith(sesion);
  });

  it("POST mensajes reenvia el cuerpo al servicio y devuelve su respuesta", async () => {
    const servicio = servicioFalso();
    servicio.procesarMensaje.mockResolvedValueOnce({ estado: 429, cuerpo: { razon: "tope_dia" } });
    const { puerto } = await levantar(servicio);
    const cuerpo = { sesionId: null, texto: "hola" };

    const r = await pedir(puerto, "POST", `${BASE}/mensajes`, { cuerpo: JSON.stringify(cuerpo) });

    expect(r.estado).toBe(429);
    expect(JSON.parse(r.texto)).toEqual({ razon: "tope_dia" });
    expect(servicio.procesarMensaje).toHaveBeenCalledWith(cuerpo);
  });

  it("GET sesiones/:id reenvia el identificador", async () => {
    const { servicio, puerto } = await levantar();
    const id = randomUUID();

    const r = await pedir(puerto, "GET", `${BASE}/sesiones/${id}`);

    expect(r.estado).toBe(200);
    expect(JSON.parse(r.texto)).toEqual({ sesionId: id });
    expect(servicio.obtenerSesion).toHaveBeenCalledWith(id);
  });

  it.each(["confirmar", "cancelar"] as const)(
    "POST acciones/:id/%s reenvia id y cuerpo al servicio",
    async (accion) => {
      const servicio = servicioFalso();
      const metodo = accion === "confirmar" ? servicio.confirmarAccion : servicio.cancelarAccion;
      metodo.mockResolvedValueOnce({ estado: 409, cuerpo: { error: "no_pendiente" } });
      const { puerto } = await levantar(servicio);
      const cuerpo = { sesionId: randomUUID() };

      const r = await pedir(puerto, "POST", `${BASE}/acciones/12/${accion}`, {
        cuerpo: JSON.stringify(cuerpo),
      });

      expect(r.estado).toBe(409);
      expect(JSON.parse(r.texto)).toEqual({ error: "no_pendiente" });
      expect(metodo).toHaveBeenCalledWith("12", cuerpo);
    },
  );

  it.each(["confirmar", "cancelar"])("acciones/:id/%s en otro metodo: 405 con Allow POST", async (accion) => {
    const servicio = servicioFalso();
    const { puerto } = await levantar(servicio);

    for (const metodo of ["GET", "PUT", "DELETE"]) {
      const r = await pedir(puerto, metodo, `${BASE}/acciones/12/${accion}`);
      expect(r.estado).toBe(405);
      expect(r.respuesta.headers.get("allow")).toBe("POST");
    }
    expect(servicio.confirmarAccion).not.toHaveBeenCalled();
    expect(servicio.cancelarAccion).not.toHaveBeenCalled();
  });

  it.each(["confirmar", "cancelar"])("acciones/:id/%s con JSON roto: 400", async (accion) => {
    const servicio = servicioFalso();
    const { puerto } = await levantar(servicio);

    const r = await pedir(puerto, "POST", `${BASE}/acciones/12/${accion}`, { cuerpo: "{roto" });

    expect(r.estado).toBe(400);
    expect(JSON.parse(r.texto)).toEqual({ error: "peticion_invalida" });
    expect(servicio.confirmarAccion).not.toHaveBeenCalled();
    expect(servicio.cancelarAccion).not.toHaveBeenCalled();
  });

  it.each(["confirmar", "cancelar"])("acciones/:id/%s sin firma: 401 y no llega al servicio", async (accion) => {
    const servicio = servicioFalso();
    const { puerto } = await levantar(servicio);

    const r = await pedir(puerto, "POST", `${BASE}/acciones/12/${accion}`, {
      cuerpo: JSON.stringify({ sesionId: randomUUID() }),
      cabeceras: null,
    });

    expect(r.estado).toBe(401);
    expect(r.texto).toBe("");
    expect(servicio.confirmarAccion).not.toHaveBeenCalled();
    expect(servicio.cancelarAccion).not.toHaveBeenCalled();
  });

  it("no existe GET acciones ni otras acciones bajo acciones: 404", async () => {
    const { puerto } = await levantar();

    for (const ruta of [
      `${BASE}/acciones`,
      `${BASE}/acciones/12`,
      `${BASE}/acciones/12/otra`,
      `${BASE}/acciones/12/confirmar/x`,
    ]) {
      expect((await pedir(puerto, "GET", ruta)).estado).toBe(404);
    }
  });

  it("ruta desconocida firmada: 404", async () => {
    const { puerto } = await levantar();

    for (const ruta of [`${BASE}/nada`, "/otra", `${BASE}/sesiones`, `${BASE}/sesiones/a/b`]) {
      const r = await pedir(puerto, "GET", ruta);
      expect(r.estado).toBe(404);
    }
  });

  it("metodo no permitido en una ruta conocida: 405", async () => {
    const { puerto } = await levantar();

    expect((await pedir(puerto, "POST", `${BASE}/estado`, { cuerpo: "{}" })).estado).toBe(405);
    expect((await pedir(puerto, "GET", `${BASE}/mensajes`)).estado).toBe(405);
    expect((await pedir(puerto, "DELETE", `${BASE}/sesiones/${randomUUID()}`)).estado).toBe(405);
  });

  it("cuerpo de mas de 16 KiB firmado: 413 y no llega al servicio", async () => {
    const { servicio, puerto } = await levantar();
    const cuerpo = JSON.stringify({ sesionId: null, texto: "a".repeat(20 * 1024) });

    const r = await pedir(puerto, "POST", `${BASE}/mensajes`, { cuerpo });

    expect(r.estado).toBe(413);
    expect(servicio.procesarMensaje).not.toHaveBeenCalled();
  });

  it("JSON invalido firmado: 400", async () => {
    const { servicio, puerto } = await levantar();

    const r = await pedir(puerto, "POST", `${BASE}/mensajes`, { cuerpo: "{no es json" });

    expect(r.estado).toBe(400);
    expect(JSON.parse(r.texto)).toEqual({ error: "peticion_invalida" });
    expect(servicio.procesarMensaje).not.toHaveBeenCalled();
  });

  it("POST mensajes sin cuerpo: 400", async () => {
    const { puerto } = await levantar();

    const r = await pedir(puerto, "POST", `${BASE}/mensajes`);

    expect(r.estado).toBe(400);
  });

  it("un error interno responde 500 sin detalle y sin registrar el contenido", async () => {
    const servicio = servicioFalso();
    const detalle = `detalle-${randomBytes(8).toString("hex")}`;
    servicio.procesarMensaje.mockRejectedValueOnce(new Error(detalle));
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { puerto } = await levantar(servicio);

    const r = await pedir(puerto, "POST", `${BASE}/mensajes`, {
      cuerpo: JSON.stringify({ sesionId: null, texto: "texto privado" }),
    });

    expect(r.estado).toBe(500);
    expect(JSON.parse(r.texto)).toEqual({ error: "error_interno" });
    expect(r.texto).not.toContain(detalle);
    const volcado = error.mock.calls.map((c) => c.map(String).join(" ")).join("\n");
    expect(volcado).not.toContain(detalle);
    expect(volcado).not.toContain("privado");
    expect(volcado).not.toContain(secreto);
  });

  it("cerrar libera el puerto", async () => {
    const { puerto } = await levantar();

    await cerrar?.();
    cerrar = null;

    await expect(
      fetch(`http://127.0.0.1:${String(puerto)}${BASE}/estado`),
    ).rejects.toThrow();
  });
});
