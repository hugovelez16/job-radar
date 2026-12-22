import { describe, it, expect, vi } from "vitest";
import { iniciarEscucha } from "../src/bot/escuchar.js";
import type { OpcionesEscucha } from "../src/bot/escuchar.js";
import type {
  AccionesCandidatura,
  DepsCallback,
} from "../src/bot/callbacks.js";
import type { ActualizacionTelegram } from "../src/bot/autorizacion.js";
import type { ClienteTelegram } from "../src/bot/telegram.js";

const CHAT_ID = "123456789";
const PAUSA_ERROR_MS = 5000;

// Un paso del guion del cliente: un lote de actualizaciones o un fallo de getUpdates.
type Paso = ActualizacionTelegram[] | Error;

function callbackValido(
  updateId: number,
  datos: string,
  chat = 123456789,
): ActualizacionTelegram {
  return {
    update_id: updateId,
    callback_query: {
      id: `cb-${updateId}`,
      data: datos,
      message: { message_id: 10 + updateId, chat: { id: chat } },
    },
  };
}

// Acciones de candidatura falsas. Cada accion es un espia; se pueden sobrescribir.
function accionesFalsas(
  sobrescribir: Partial<AccionesCandidatura> = {},
): AccionesCandidatura {
  return {
    preparar: vi.fn<AccionesCandidatura["preparar"]>(async () => "Preparando"),
    enviar: vi.fn<AccionesCandidatura["enviar"]>(async () => "Enviada"),
    editar: vi.fn<AccionesCandidatura["editar"]>(async () => "Edicion"),
    descartar: vi.fn<AccionesCandidatura["descartar"]>(
      async () => "Descartada",
    ),
    recibirTexto: vi.fn<AccionesCandidatura["recibirTexto"]>(
      async () => "sin_edicion",
    ),
    ...sobrescribir,
  };
}

// Servidor falso que imita a Telegram: getUpdates(offset) confirma todo lo anterior a
// offset y devuelve solo las actualizaciones con update_id >= offset.
function servidorTelegramFalso(actualizaciones: ActualizacionTelegram[]) {
  let confirmado = 0;
  return {
    obtener: async (offset: number): Promise<ActualizacionTelegram[]> => {
      confirmado = Math.max(confirmado, offset);
      return actualizaciones.filter(
        (actualizacion) => actualizacion.update_id >= confirmado,
      );
    },
    confirmado: (): number => confirmado,
  };
}

function diferido<T>() {
  let resolver!: (valor: T) => void;
  const promesa = new Promise<T>((resolve) => {
    resolver = resolve;
  });
  return { promesa, resolver };
}

function clienteFalso(
  obtenerActualizaciones: ClienteTelegram["obtenerActualizaciones"],
) {
  const cliente: ClienteTelegram = {
    enviarMensaje: vi.fn<ClienteTelegram["enviarMensaje"]>(
      async () => undefined,
    ),
    obtenerActualizaciones: vi.fn<ClienteTelegram["obtenerActualizaciones"]>(
      obtenerActualizaciones,
    ),
    responderCallback: vi.fn<ClienteTelegram["responderCallback"]>(
      async () => undefined,
    ),
    quitarBotones: vi.fn<ClienteTelegram["quitarBotones"]>(
      async () => undefined,
    ),
  };
  return cliente;
}

// Ejecuta el bucle con un guion de respuestas. Cuando el guion se agota, el propio
// cliente pide detener la escucha, de modo que el bucle termina sin temporizadores.
async function ejecutarConGuion(
  guion: Paso[],
  overrides: Partial<OpcionesEscucha> = {},
  prepararCliente: (cliente: ClienteTelegram) => void = () => undefined,
) {
  let llamadas = 0;
  const cliente = clienteFalso(async () => {
    const paso = guion[llamadas];
    llamadas += 1;
    if (paso === undefined) {
      void escucha.detener();
      return [];
    }
    if (paso instanceof Error) {
      throw paso;
    }
    return paso;
  });
  prepararCliente(cliente);
  const actualizarEstado = vi.fn<DepsCallback["actualizarEstado"]>(
    async () => true,
  );
  const actualizarEmpresa = vi.fn<DepsCallback["actualizarEmpresa"]>(
    async () => true,
  );
  const onError = vi.fn<OpcionesEscucha["onError"]>();
  const esperar = vi.fn<NonNullable<OpcionesEscucha["esperar"]>>(
    async () => undefined,
  );

  const escucha = iniciarEscucha({
    cliente,
    chatId: CHAT_ID,
    actualizarEstado,
    actualizarEmpresa,
    onError,
    esperar,
    ...overrides,
  });

  await vi.waitFor(() => expect(llamadas).toBeGreaterThan(guion.length));
  await escucha.detener();

  return {
    obtener: vi.mocked(cliente.obtenerActualizaciones),
    actualizarEstado,
    actualizarEmpresa,
    onError,
    esperar,
    cliente,
  };
}

// Igual que ejecutarConGuion, pero con un reloj simulado: cada pausa de espera
// avanza el reloj pasoMs. Asi el tiempo transcurrido depende solo de las esperas.
async function ejecutarConRelojSimulado(
  guion: Paso[],
  pasoMs: number,
  overrides: Partial<OpcionesEscucha> = {},
) {
  const reloj = { ms: 0 };
  const esperar = vi.fn<NonNullable<OpcionesEscucha["esperar"]>>(async () => {
    reloj.ms += pasoMs;
  });
  const resultado = await ejecutarConGuion(guion, {
    ahora: () => reloj.ms,
    esperar,
    ...overrides,
  });
  return { ...resultado, esperar };
}

describe("iniciarEscucha", () => {
  it("la primera consulta usa offset 0 y timeout 0, y tras el lote vacio el de 30 segundos", async () => {
    const { obtener } = await ejecutarConGuion([[], []]);

    expect(obtener.mock.calls[0]).toEqual([0, 0]);
    expect(obtener.mock.calls[1]).toEqual([0, 30]);
  });

  it("usa el timeoutSegundos recibido en las opciones", async () => {
    const { obtener } = await ejecutarConGuion([[], []], {
      timeoutSegundos: 5,
    });

    expect(obtener.mock.calls[0]).toEqual([0, 0]);
    expect(obtener.mock.calls[1]).toEqual([0, 5]);
  });

  it("avanza el offset a update_id + 1 de la ultima actualizacion del lote", async () => {
    const { obtener } = await ejecutarConGuion([
      [callbackValido(5, "est:1:i"), callbackValido(7, "est:2:a")],
    ]);

    expect(obtener.mock.calls[1][0]).toBe(8);
  });

  it("procesa cada actualizacion del lote en orden y actualiza el estado de cada oferta", async () => {
    const { actualizarEstado, onError } = await ejecutarConGuion([
      [callbackValido(1, "est:1:i"), callbackValido(2, "est:2:d")],
    ]);

    expect(actualizarEstado.mock.calls).toEqual([
      [1, "interesa"],
      [2, "descartada"],
    ]);
    expect(onError).not.toHaveBeenCalled();
  });

  it("un callback emp:5:a recibido por el bucle llama a actualizarEmpresa(5, 'aprobada')", async () => {
    const { actualizarEmpresa, actualizarEstado, onError } =
      await ejecutarConGuion([[callbackValido(1, "emp:5:a")]]);

    expect(actualizarEmpresa.mock.calls).toEqual([[5, "aprobada"]]);
    expect(actualizarEstado).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it("ignora sin error las actualizaciones que no son callback_query y avanza el offset", async () => {
    const mensaje: ActualizacionTelegram = {
      update_id: 3,
      message: { chat: { id: 123456789 } },
    };
    const { actualizarEstado, onError, obtener } = await ejecutarConGuion([
      [mensaje],
    ]);

    expect(actualizarEstado).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    expect(obtener.mock.calls[1][0]).toBe(4);
  });

  it("un error al procesar una actualizacion se notifica y se siguen procesando las demas", async () => {
    const error = new Error("[ERROR] fallo de base de datos");
    const guion: Paso[] = [
      [callbackValido(1, "est:1:i"), callbackValido(2, "est:2:a")],
    ];
    let llamadasEstado = 0;
    const actualizarEstado = vi.fn<DepsCallback["actualizarEstado"]>(
      async () => {
        llamadasEstado += 1;
        if (llamadasEstado === 1) {
          throw error;
        }
        return true;
      },
    );

    const { onError, obtener } = await ejecutarConGuion(guion, {
      actualizarEstado,
    });

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(error);
    expect(actualizarEstado).toHaveBeenCalledTimes(2);
    expect(actualizarEstado).toHaveBeenLastCalledWith(2, "aplicada");
    expect(obtener.mock.calls[1][0]).toBe(3);
  });

  it("un fallo de getUpdates se notifica, espera 5000 ms y reintenta con el mismo offset", async () => {
    const error = new Error("[ERROR] Telegram getUpdates fallo: HTTP 500");
    const { onError, esperar, obtener } = await ejecutarConGuion([
      [callbackValido(4, "est:1:i")],
      error,
      [],
    ]);

    expect(onError).toHaveBeenCalledWith(error);
    expect(esperar).toHaveBeenCalledWith(PAUSA_ERROR_MS);
    expect(obtener.mock.calls[1][0]).toBe(5);
    expect(obtener.mock.calls[2][0]).toBe(5);
    const ordenEspera = esperar.mock.invocationCallOrder[0];
    expect(ordenEspera).toBeGreaterThan(obtener.mock.invocationCallOrder[1]);
    expect(ordenEspera).toBeLessThan(obtener.mock.invocationCallOrder[2]);
  });

  it("onRecuperada se llama una vez tras una racha que genero aviso persistente, y no sin fallo previo", async () => {
    const onRecuperada = vi.fn();
    const onFalloPersistente = vi.fn();
    await ejecutarConRelojSimulado(
      [
        [],
        new Error("[ERROR] Telegram getUpdates fallo: HTTP 500"),
        new Error("[ERROR] Telegram getUpdates fallo: HTTP 500"),
        new Error("[ERROR] Telegram getUpdates fallo: HTTP 500"),
        [],
        [],
      ],
      60000,
      { onRecuperada, onFalloPersistente },
    );

    expect(onFalloPersistente).toHaveBeenCalledTimes(1);
    expect(onRecuperada).toHaveBeenCalledTimes(1);

    const sinFallos = vi.fn();
    await ejecutarConGuion([[], []], { onRecuperada: sinFallos });
    expect(sinFallos).not.toHaveBeenCalled();
  });

  it("no vuelve a consultar hasta que termina la espera tras un fallo", async () => {
    const espera = diferido<void>();
    let llamadas = 0;
    const cliente = clienteFalso(async () => {
      llamadas += 1;
      if (llamadas === 1) {
        throw new Error("[ERROR] Telegram getUpdates fallo: HTTP 502");
      }
      // Segunda consulta: se pide la parada para no girar sobre microtareas sin fin.
      void escucha.detener();
      return [];
    });
    const esperar = vi.fn<NonNullable<OpcionesEscucha["esperar"]>>(
      () => espera.promesa,
    );
    const escucha = iniciarEscucha({
      cliente,
      chatId: CHAT_ID,
      actualizarEstado: vi.fn(async () => true),
      actualizarEmpresa: vi.fn(async () => true),
      onError: vi.fn(),
      esperar,
    });

    await vi.waitFor(() => expect(esperar).toHaveBeenCalledTimes(1));
    expect(llamadas).toBe(1);

    espera.resolver();
    await vi.waitFor(() => expect(llamadas).toBe(2));
    await escucha.detener();
    expect(llamadas).toBe(2);
  });

  it("detener() con una consulta pendiente descarta el lote que llega despues sin procesarlo", async () => {
    const respuesta = diferido<ActualizacionTelegram[]>();
    let llamadas = 0;
    const cliente = clienteFalso(async () => {
      llamadas += 1;
      return llamadas === 1 ? [] : respuesta.promesa;
    });
    const actualizarEstado = vi.fn<DepsCallback["actualizarEstado"]>(
      async () => true,
    );
    const candidaturas = accionesFalsas();
    const escucha = iniciarEscucha({
      cliente,
      chatId: CHAT_ID,
      actualizarEstado,
      actualizarEmpresa: vi.fn(async () => true),
      candidaturas,
      onError: vi.fn(),
      esperar: vi.fn(async () => undefined),
    });

    await vi.waitFor(() =>
      expect(cliente.obtenerActualizaciones).toHaveBeenCalledTimes(2),
    );
    const fin = escucha.detener();
    respuesta.resolver([
      callbackValido(1, "est:1:i"),
      callbackValido(2, "cand:5:s"),
    ]);
    await fin;

    expect(cliente.obtenerActualizaciones).toHaveBeenCalledTimes(2);
    expect(actualizarEstado).not.toHaveBeenCalled();
    expect(candidaturas.enviar).not.toHaveBeenCalled();
  });

  it.each([
    { fase: "durante el vaciado", previos: [] as ActualizacionTelegram[][] },
    { fase: "tras el vaciado", previos: [[]] as ActualizacionTelegram[][] },
  ])(
    "detener() $fase, en la primera de dos actualizaciones, termina esa y no toca el Enviar ni avanza sobre el",
    async ({ previos }) => {
      const procesando = diferido<boolean>();
      const pendientes = [...previos];
      const cliente = clienteFalso(
        async () =>
          pendientes.shift() ?? [
            callbackValido(1, "est:1:i"),
            callbackValido(2, "cand:5:s"),
          ],
      );
      const actualizarEstado = vi.fn<DepsCallback["actualizarEstado"]>(
        () => procesando.promesa,
      );
      const candidaturas = accionesFalsas();
      const escucha = iniciarEscucha({
        cliente,
        chatId: CHAT_ID,
        actualizarEstado,
        actualizarEmpresa: vi.fn(async () => true),
        candidaturas,
        onError: vi.fn(),
        esperar: vi.fn(async () => undefined),
      });

      await vi.waitFor(() => expect(actualizarEstado).toHaveBeenCalledTimes(1));
      const fin = escucha.detener();
      procesando.resolver(true);
      await fin;

      expect(actualizarEstado).toHaveBeenCalledWith(1, "interesa");
      expect(candidaturas.enviar).not.toHaveBeenCalled();
      expect(cliente.enviarMensaje).not.toHaveBeenCalled();
      expect(cliente.obtenerActualizaciones).toHaveBeenCalledTimes(
        previos.length + 1,
      );
    },
  );

  it("detener() durante la espera tras un fallo evita el reintento", async () => {
    const espera = diferido<void>();
    const cliente = clienteFalso(async () => {
      throw new Error("[ERROR] Telegram getUpdates fallo: HTTP 503");
    });
    const esperar = vi.fn<NonNullable<OpcionesEscucha["esperar"]>>(
      () => espera.promesa,
    );
    const escucha = iniciarEscucha({
      cliente,
      chatId: CHAT_ID,
      actualizarEstado: vi.fn(async () => true),
      actualizarEmpresa: vi.fn(async () => true),
      onError: vi.fn(),
      esperar,
    });

    await vi.waitFor(() => expect(esperar).toHaveBeenCalledTimes(1));
    const fin = escucha.detener();
    espera.resolver();
    await fin;

    expect(cliente.obtenerActualizaciones).toHaveBeenCalledTimes(1);
  });

  it("un fallo aislado seguido de un sondeo correcto no llama a onFalloPersistente ni a onRecuperada", async () => {
    const onFalloPersistente = vi.fn();
    const onRecuperada = vi.fn();
    const error = new Error("[ERROR] Telegram getUpdates fallo: HTTP 500");
    const { onError } = await ejecutarConRelojSimulado([error, []], 60000, {
      onFalloPersistente,
      onRecuperada,
    });

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onFalloPersistente).not.toHaveBeenCalled();
    expect(onRecuperada).not.toHaveBeenCalled();
  });

  it("tres fallos seguidos en menos de 120000 ms y luego un exito no generan aviso persistente ni recuperada", async () => {
    const onFalloPersistente = vi.fn();
    const onRecuperada = vi.fn();
    const { onError } = await ejecutarConRelojSimulado(
      [
        new Error("[ERROR] Telegram getUpdates fallo: HTTP 500"),
        new Error("[ERROR] Telegram getUpdates fallo: HTTP 502"),
        new Error("[ERROR] Telegram getUpdates fallo: HTTP 503"),
        [],
      ],
      10000,
      { onFalloPersistente, onRecuperada },
    );

    expect(onError).toHaveBeenCalledTimes(3);
    expect(onFalloPersistente).not.toHaveBeenCalled();
    expect(onRecuperada).not.toHaveBeenCalled();
  });

  it("una racha larga llama a onFalloPersistente una sola vez aunque siga fallando, y onRecuperada una vez al volver el exito", async () => {
    const onFalloPersistente = vi.fn();
    const onRecuperada = vi.fn();
    const tercerError = new Error(
      "[ERROR] Telegram getUpdates fallo: HTTP 503",
    );
    const { onError } = await ejecutarConRelojSimulado(
      [
        new Error("[ERROR] Telegram getUpdates fallo: HTTP 500"),
        new Error("[ERROR] Telegram getUpdates fallo: HTTP 500"),
        tercerError,
        new Error("[ERROR] Telegram getUpdates fallo: HTTP 503"),
        new Error("[ERROR] Telegram getUpdates fallo: HTTP 503"),
        [],
      ],
      60000,
      { onFalloPersistente, onRecuperada },
    );

    expect(onError).toHaveBeenCalledTimes(5);
    expect(onFalloPersistente).toHaveBeenCalledTimes(1);
    expect(onFalloPersistente).toHaveBeenCalledWith(tercerError);
    expect(onRecuperada).toHaveBeenCalledTimes(1);
  });

  it("tras recuperarse, una nueva racha larga vuelve a llamar a onFalloPersistente", async () => {
    const onFalloPersistente = vi.fn();
    const onRecuperada = vi.fn();
    const fallo = (): Error =>
      new Error("[ERROR] Telegram getUpdates fallo: HTTP 500");
    await ejecutarConRelojSimulado(
      [fallo(), fallo(), fallo(), [], fallo(), fallo(), fallo(), []],
      60000,
      { onFalloPersistente, onRecuperada },
    );

    expect(onFalloPersistente).toHaveBeenCalledTimes(2);
    expect(onRecuperada).toHaveBeenCalledTimes(2);
  });

  it("un error HTTP 409 en la espera usa una pausa de 15000 ms y otro error usa 5000 ms", async () => {
    const con409 = await ejecutarConGuion([
      new Error("[ERROR] Telegram getUpdates fallo: HTTP 409"),
      [],
    ]);

    expect(con409.esperar).toHaveBeenCalledWith(15000);
    expect(con409.esperar).not.toHaveBeenCalledWith(5000);

    const otroError = await ejecutarConGuion([
      new Error("[ERROR] Telegram getUpdates fallo: HTTP 500"),
      [],
    ]);

    expect(otroError.esperar).toHaveBeenCalledWith(5000);
    expect(otroError.esperar).not.toHaveBeenCalledWith(15000);
  });

  it("un 409 aislado seguido de exito no genera aviso persistente", async () => {
    const onFalloPersistente = vi.fn();
    const onRecuperada = vi.fn();
    await ejecutarConRelojSimulado(
      [new Error("[ERROR] Telegram getUpdates fallo: HTTP 409"), []],
      60000,
      { onFalloPersistente, onRecuperada },
    );

    expect(onFalloPersistente).not.toHaveBeenCalled();
    expect(onRecuperada).not.toHaveBeenCalled();
  });
});

// Cliente sobre el servidor falso. Un sondeo sin resultados cede con un temporizador para
// que el bucle no gire sobre microtareas y bloquee vi.waitFor.
function clienteDeServidor(servidor: ReturnType<typeof servidorTelegramFalso>) {
  return clienteFalso(async (offset: number) => {
    const lote = await servidor.obtener(offset);
    if (lote.length === 0) {
      await new Promise((resolver) => setTimeout(resolver, 1));
    }
    return lote;
  });
}

function escucharServidor(
  servidor: ReturnType<typeof servidorTelegramFalso>,
  candidaturas: AccionesCandidatura,
) {
  const cliente = clienteDeServidor(servidor);
  const escucha = iniciarEscucha({
    cliente,
    chatId: CHAT_ID,
    actualizarEstado: vi.fn(async () => true),
    actualizarEmpresa: vi.fn(async () => true),
    candidaturas,
    onError: vi.fn(),
    esperar: vi.fn(async () => undefined),
  });
  return { cliente, escucha };
}

// Espera a que la escucha haya terminado el vaciado: ya sondea con el timeout normal.
async function esperarVaciado(cliente: ClienteTelegram): Promise<void> {
  await vi.waitFor(() =>
    expect(cliente.obtenerActualizaciones).toHaveBeenCalledWith(
      expect.any(Number),
      30,
    ),
  );
}

function esperarAvisoNoEnviado(cliente: ClienteTelegram, veces: number): void {
  const mensajes = vi.mocked(cliente.enviarMensaje).mock.calls;
  expect(mensajes).toHaveLength(veces);
  for (const [chatId, texto] of mensajes) {
    expect(chatId).toBe(CHAT_ID);
    expect(texto).toMatch(/no se (ha )?envi/i);
    expect(texto).toMatch(/enviados/i);
    expect(texto).toContain("Enviar");
  }
}

// Regla 9 bis: un Enviar que ya estaba en cola al arrancar no se ejecuta.
describe("vaciado de la cola al arrancar", () => {
  it("dos Enviar, uno en curso y otro encolado: una segunda escucha no envia ninguno y avisa de ambos", async () => {
    const cola: ActualizacionTelegram[] = [];
    const servidor = servidorTelegramFalso(cola);
    const candidaturas = accionesFalsas({
      enviar: vi.fn<AccionesCandidatura["enviar"]>(
        () => diferido<string>().promesa,
      ),
    });

    // Primera escucha: el envio queda colgado (apagado a mitad) y no se detiene.
    const primera = escucharServidor(servidor, candidaturas);
    await esperarVaciado(primera.cliente);
    cola.push(callbackValido(7, "cand:5:s"));
    await vi.waitFor(() =>
      expect(candidaturas.enviar).toHaveBeenCalledTimes(1),
    );
    cola.push(callbackValido(9, "cand:5:s"));

    // La comprobacion va antes de detener(): si reenviara, detener() no resolveria.
    const segunda = escucharServidor(servidor, candidaturas);
    await vi.waitFor(() =>
      expect(segunda.cliente.responderCallback).toHaveBeenCalledTimes(2),
    );
    await esperarVaciado(segunda.cliente);
    expect(candidaturas.enviar).toHaveBeenCalledTimes(1);
    await segunda.escucha.detener();

    expect(
      vi.mocked(segunda.cliente.responderCallback).mock.calls.map(([id]) => id),
    ).toEqual(["cb-7", "cb-9"]);
    esperarAvisoNoEnviado(segunda.cliente, 2);
    expect(servidor.confirmado()).toBe(10);
  });

  it("el mismo Enviar reentregado tras un reinicio no se reenvia", async () => {
    const cola: ActualizacionTelegram[] = [];
    const servidor = servidorTelegramFalso(cola);
    const envio = diferido<string>();
    const candidaturas = accionesFalsas({
      enviar: vi.fn<AccionesCandidatura["enviar"]>(() => envio.promesa),
    });

    // Parada durante el envio: el offset del Enviar no llega a Telegram.
    const primera = escucharServidor(servidor, candidaturas);
    await esperarVaciado(primera.cliente);
    cola.push(callbackValido(7, "cand:5:s"));
    await vi.waitFor(() =>
      expect(candidaturas.enviar).toHaveBeenCalledTimes(1),
    );
    const fin = primera.escucha.detener();
    envio.resolver("Enviada");
    await fin;
    expect(servidor.confirmado()).toBeLessThanOrEqual(7);

    const segunda = escucharServidor(servidor, candidaturas);
    await esperarVaciado(segunda.cliente);
    await segunda.escucha.detener();

    expect(candidaturas.enviar).toHaveBeenCalledTimes(1);
    esperarAvisoNoEnviado(segunda.cliente, 1);
  });

  it("un Enviar pulsado despues del vaciado se envia una vez y sin aviso", async () => {
    const cola: ActualizacionTelegram[] = [];
    const servidor = servidorTelegramFalso(cola);
    const candidaturas = accionesFalsas();
    const { cliente, escucha } = escucharServidor(servidor, candidaturas);

    await esperarVaciado(cliente);
    cola.push(callbackValido(7, "cand:5:s"));
    await vi.waitFor(() => expect(servidor.confirmado()).toBe(8));
    await escucha.detener();

    expect(candidaturas.enviar).toHaveBeenCalledTimes(1);
    expect(candidaturas.enviar).toHaveBeenCalledWith(5, 0);
    expect(cliente.enviarMensaje).not.toHaveBeenCalled();
  });

  it("un Enviar con version encolado al arrancar se rechaza con aviso y no se envia", async () => {
    const cola: ActualizacionTelegram[] = [];
    const servidor = servidorTelegramFalso(cola);
    const candidaturas = accionesFalsas();
    cola.push(callbackValido(7, "cand:5:s:3"));
    const { cliente, escucha } = escucharServidor(servidor, candidaturas);

    await vi.waitFor(() =>
      expect(cliente.responderCallback).toHaveBeenCalledTimes(1),
    );
    await esperarVaciado(cliente);
    await escucha.detener();

    expect(candidaturas.enviar).not.toHaveBeenCalled();
    expect(vi.mocked(cliente.responderCallback).mock.calls.map(([id]) => id)).toEqual(["cb-7"]);
    esperarAvisoNoEnviado(cliente, 1);
    expect(servidor.confirmado()).toBe(8);
  });

  it("un backlog en varios lotes se sondea con timeout 0 hasta el lote vacio y despues con 30", async () => {
    const candidaturas = accionesFalsas();
    const { obtener, cliente } = await ejecutarConGuion(
      [
        [callbackValido(1, "est:1:i"), callbackValido(2, "est:2:a")],
        [callbackValido(3, "cand:5:s")],
        [callbackValido(4, "cand:6:s")],
        [],
        [],
      ],
      { candidaturas },
    );

    expect(obtener.mock.calls.slice(0, 5)).toEqual([
      [0, 0],
      [3, 0],
      [4, 0],
      [5, 0],
      [5, 30],
    ]);
    expect(candidaturas.enviar).not.toHaveBeenCalled();
    esperarAvisoNoEnviado(cliente, 2);
  });

  it("un fallo de sondeo no termina el vaciado", async () => {
    const error = new Error("[ERROR] Telegram getUpdates fallo: HTTP 500");
    const candidaturas = accionesFalsas();
    const { obtener, cliente, onError } = await ejecutarConGuion(
      [
        error,
        [callbackValido(7, "cand:5:s")],
        error,
        [callbackValido(8, "cand:6:s")],
        [],
        [callbackValido(9, "cand:7:s")],
      ],
      { candidaturas },
    );

    expect(obtener.mock.calls.slice(0, 6)).toEqual([
      [0, 0],
      [0, 0],
      [8, 0],
      [8, 0],
      [9, 0],
      [9, 30],
    ]);
    expect(onError).toHaveBeenCalledTimes(2);
    expect(vi.mocked(candidaturas.enviar).mock.calls).toEqual([[7, 0]]);
    esperarAvisoNoEnviado(cliente, 2);
  });

  it("si responderCallback falla en el rechazo, se notifica, se avisa igualmente y el offset avanza", async () => {
    const error = new Error(
      "[ERROR] Telegram answerCallbackQuery fallo: HTTP 400",
    );
    const candidaturas = accionesFalsas();
    const { obtener, cliente, onError } = await ejecutarConGuion(
      [[callbackValido(7, "cand:5:s")], []],
      { candidaturas },
      (falso) => {
        vi.mocked(falso.responderCallback).mockRejectedValue(error);
      },
    );

    expect(candidaturas.enviar).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith(error);
    esperarAvisoNoEnviado(cliente, 1);
    expect(obtener.mock.calls[1]).toEqual([8, 0]);
  });

  it("un Enviar de otro chat se ignora sin respuesta ni mensaje", async () => {
    const candidaturas = accionesFalsas();
    const { obtener, cliente, onError } = await ejecutarConGuion(
      [[callbackValido(7, "cand:5:s", 999)], []],
      { candidaturas },
    );

    expect(candidaturas.enviar).not.toHaveBeenCalled();
    expect(cliente.responderCallback).not.toHaveBeenCalled();
    expect(cliente.enviarMensaje).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    expect(obtener.mock.calls[1][0]).toBe(8);
  });

  it("el resto de actualizaciones se procesa como siempre durante el vaciado", async () => {
    const candidaturas = accionesFalsas();
    const texto: ActualizacionTelegram = {
      update_id: 6,
      message: { chat: { id: 123456789 }, text: "texto nuevo" },
    };
    const { actualizarEstado, actualizarEmpresa, cliente } =
      await ejecutarConGuion(
        [
          [
            callbackValido(1, "cand:5:p"),
            callbackValido(2, "cand:5:e"),
            callbackValido(3, "cand:5:d"),
            callbackValido(4, "est:1:i"),
            callbackValido(5, "emp:5:a"),
            texto,
          ],
          [],
        ],
        { candidaturas },
      );

    expect(candidaturas.preparar).toHaveBeenCalledTimes(1);
    expect(candidaturas.editar).toHaveBeenCalledTimes(1);
    expect(candidaturas.descartar).toHaveBeenCalledTimes(1);
    expect(candidaturas.recibirTexto).toHaveBeenCalledWith("texto nuevo");
    expect(actualizarEstado).toHaveBeenCalledWith(1, "interesa");
    expect(actualizarEmpresa).toHaveBeenCalledWith(5, "aprobada");
    expect(cliente.enviarMensaje).not.toHaveBeenCalled();
  });
});
