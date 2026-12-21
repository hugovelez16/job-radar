import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { ServicioEjecuciones } from "../ejecuciones-manuales.js";
import type { Verificador } from "./firma.js";
import type { RespuestaServicio, ServicioAsistente } from "./servicio.js";
import type { ConfigAsistente } from "./tipos.js";

// Servidor HTTP interno del asistente (ADR-0006, puntos 1 y 5). Escucha en la red de Compose, sin
// publicar en el host. Toda peticion se autentica con la firma HMAC antes de enrutar; un fallo
// responde 401 sin cuerpo ni detalle. Nunca registra cabeceras, cuerpos ni el secreto.

const MAX_BYTES_CUERPO = 16 * 1024;
const PREFIJO = "/interno/asistente/";
const ID_SESION = /^sesiones\/([^/]+)$/;
const ID_ACCION = /^acciones\/([^/]+)\/(confirmar|cancelar)$/;

export interface ServidorInterno {
  puerto: number;
  cerrar(): Promise<void>;
}

export interface OpcionesServidorInterno {
  config: Pick<ConfigAsistente, "puerto">;
  servicio: ServicioAsistente;
  verificador: Verificador;
  // Por defecto, `config.puerto`. Con 0 el sistema elige uno libre (tests).
  puerto?: number;
  // Ejecuciones lanzadas a mano desde la web. Sin servicio, sus rutas responden 404.
  ejecuciones?: ServicioEjecuciones;
}

function enviarJson(res: ServerResponse, estado: number, cuerpo: object, cabeceras = {}): void {
  const texto = JSON.stringify(cuerpo);
  res.writeHead(estado, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(texto),
    ...cabeceras,
  });
  res.end(texto);
}

function enviarVacio(res: ServerResponse, estado: number): void {
  res.writeHead(estado, { "Content-Length": 0 });
  res.end();
}

// Lee el cuerpo con tope. Si lo supera deja de leer y devuelve null.
function leerCuerpo(req: IncomingMessage): Promise<Buffer | null> {
  return new Promise((resolver, rechazar) => {
    const declarado = Number(req.headers["content-length"]);
    if (Number.isFinite(declarado) && declarado > MAX_BYTES_CUERPO) {
      req.pause();
      resolver(null);
      return;
    }
    const trozos: Buffer[] = [];
    let total = 0;
    let terminado = false;
    req.on("data", (trozo: Buffer) => {
      if (terminado) {
        return;
      }
      total += trozo.length;
      if (total > MAX_BYTES_CUERPO) {
        terminado = true;
        req.pause();
        resolver(null);
        return;
      }
      trozos.push(trozo);
    });
    req.on("end", () => {
      if (!terminado) {
        terminado = true;
        resolver(Buffer.concat(trozos));
      }
    });
    req.on("error", (error) => {
      if (!terminado) {
        terminado = true;
        rechazar(error);
      }
    });
  });
}

function responderServicio(res: ServerResponse, respuesta: RespuestaServicio): void {
  enviarJson(res, respuesta.estado, respuesta.cuerpo);
}

async function enrutar(
  req: IncomingMessage,
  res: ServerResponse,
  servicio: ServicioAsistente,
  cuerpo: Buffer,
  ejecuciones: ServicioEjecuciones | undefined,
): Promise<void> {
  const url = new URL(req.url ?? "/", "http://interno.local");
  if (!url.pathname.startsWith(PREFIJO)) {
    enviarJson(res, 404, { error: "no_encontrado" });
    return;
  }
  const ruta = url.pathname.slice(PREFIJO.length);
  const metodo = req.method ?? "";

  const noPermitido = (permitido: string): void => {
    enviarJson(res, 405, { error: "metodo_no_permitido" }, { Allow: permitido });
  };

  if (ruta === "estado") {
    if (metodo !== "GET") {
      noPermitido("GET");
      return;
    }
    responderServicio(res, await servicio.obtenerEstado(url.searchParams.get("sesion")));
    return;
  }

  if (ruta === "mensajes") {
    if (metodo !== "POST") {
      noPermitido("POST");
      return;
    }
    let datos: unknown;
    try {
      datos = JSON.parse(cuerpo.toString("utf8"));
    } catch {
      enviarJson(res, 400, { error: "peticion_invalida" });
      return;
    }
    responderServicio(res, await servicio.procesarMensaje(datos));
    return;
  }

  if (
    ejecuciones !== undefined &&
    (ruta === "ejecuciones/pasada-completa" || ruta === "ejecuciones/puntuar-pendientes")
  ) {
    if (metodo !== "POST") {
      noPermitido("POST");
      return;
    }
    responderServicio(
      res,
      ruta === "ejecuciones/pasada-completa"
        ? await ejecuciones.pasadaCompleta()
        : await ejecuciones.puntuarPendientes(),
    );
    return;
  }

  const accion = ID_ACCION.exec(ruta);
  if (accion?.[1] !== undefined && accion[2] !== undefined) {
    if (metodo !== "POST") {
      noPermitido("POST");
      return;
    }
    let id: string;
    let datos: unknown;
    try {
      id = decodeURIComponent(accion[1]);
      datos = JSON.parse(cuerpo.toString("utf8"));
    } catch {
      enviarJson(res, 400, { error: "peticion_invalida" });
      return;
    }
    responderServicio(
      res,
      accion[2] === "confirmar"
        ? await servicio.confirmarAccion(id, datos)
        : await servicio.cancelarAccion(id, datos),
    );
    return;
  }

  const sesion = ID_SESION.exec(ruta);
  if (sesion?.[1] !== undefined) {
    if (metodo !== "GET") {
      noPermitido("GET");
      return;
    }
    let id: string;
    try {
      id = decodeURIComponent(sesion[1]);
    } catch {
      enviarJson(res, 400, { error: "peticion_invalida" });
      return;
    }
    responderServicio(res, await servicio.obtenerSesion(id));
    return;
  }

  enviarJson(res, 404, { error: "no_encontrado" });
}

export function iniciarServidorInterno(opciones: OpcionesServidorInterno): Promise<ServidorInterno> {
  const { config, servicio, verificador } = opciones;

  const servidor = createServer((req, res) => {
    void (async () => {
      try {
        const cuerpo = await leerCuerpo(req);
        if (cuerpo === null) {
          res.setHeader("Connection", "close");
          res.on("finish", () => req.destroy());
          enviarJson(res, 413, { error: "cuerpo_demasiado_grande" });
          return;
        }
        // La firma se comprueba siempre antes de enrutar y sin dar la causa del fallo.
        const firma = verificador.verificar({
          cabeceras: req.headers,
          metodo: req.method ?? "",
          rutaConConsulta: req.url ?? "",
          cuerpo,
        });
        if (!firma.ok) {
          enviarVacio(res, 401);
          return;
        }
        await enrutar(req, res, servicio, cuerpo, opciones.ejecuciones);
      } catch (error) {
        // Sin mensaje del error: puede arrastrar texto de la conversacion.
        const nombre = error instanceof Error ? error.name : "desconocido";
        console.error(`[ERROR] Asistente: error interno al atender una peticion (${nombre})`);
        if (!res.headersSent) {
          enviarJson(res, 500, { error: "error_interno" });
        } else {
          res.destroy();
        }
      }
    })();
  });

  return new Promise<ServidorInterno>((resolver, rechazar) => {
    servidor.once("error", rechazar);
    servidor.listen(opciones.puerto ?? config.puerto, "0.0.0.0", () => {
      servidor.off("error", rechazar);
      const direccion = servidor.address() as AddressInfo;
      resolver({
        puerto: direccion.port,
        cerrar: () =>
          new Promise<void>((resolverCierre) => {
            servidor.close(() => resolverCierre());
            servidor.closeAllConnections();
          }),
      });
    });
  });
}
