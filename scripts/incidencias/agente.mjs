// Orquestacion del agente de incidencias (ADR-0007). Todas las dependencias externas llegan por `deps`.
import { causaConocida } from './catalogo.mjs';
import { componerIssue, dentroDeAlcance } from './issue.mjs';
import { registroIncidencia, sumarCoste, sumarDiario, sumarIntento } from './estado.mjs';

const HORA_MS = 60 * 60 * 1000;
const VENTANA_FALLIDO_MS = 30 * 60 * 1000;
const VENTANA_EN_CURSO_MS = 24 * HORA_MS;
const COSTE_LANZAMIENTO_USD = 8;
const COSTE_DESCONOCIDO_USD = 2;
const MAX_EN_CURSO = 2;
const CLASIFICACIONES_ESCALADA = ['externo', 'configuracion', 'desconocido'];
const SHA_40 = /^[0-9a-f]{40}$/;
const TEXTO_REAPERTURA =
  'La incidencia volvio a aparecer despues del arreglo fusionado. Se reabre la issue para una nueva causa.';

const dia = (fecha) => fecha.toISOString().slice(0, 10);
const mes = (fecha) => fecha.toISOString().slice(0, 7);
const claveHuella = (inc) => `h:${inc.huella}`;
const claveCausa = (inc) => `c:${inc.componente}|${inc.codigo}`;

// Solo el nombre del error se registra: nunca su mensaje.
function nombreError(error) {
  const nombre = error?.name;
  return typeof nombre === 'string' && /^[A-Za-z]+$/.test(nombre) ? nombre : 'Error';
}

async function aislar(deps, etiqueta, fn) {
  try {
    await fn();
  } catch (error) {
    deps.log(`[ERROR] ${etiqueta}: ${nombreError(error)}`);
  }
}

// Intentos de arreglo de la causa: el maximo de los contadores de la API, de la lista y locales.
function intentosDe(datos, lista, inc) {
  const suma = lista
    .filter((otra) => otra.componente === inc.componente && otra.codigo === inc.codigo)
    .reduce((total, otra) => total + (otra.intentos ?? 0), 0);
  return Math.max(inc.intentos ?? 0, suma, datos.intentos[claveHuella(inc)] ?? 0, datos.intentos[claveCausa(inc)] ?? 0);
}

// Hay una ventana de 24 h (o un modelo de fallos) que impide llamar al modelo ahora.
function puntuacionBloqueada(lista, ahora) {
  const hoy = dia(ahora);
  const inicioVentana = ahora.getTime() - 24 * HORA_MS;
  return lista.some((inc) => {
    const ultima = new Date(inc.ultimaVez);
    if (Number.isNaN(ultima.getTime())) return false;
    if (inc.tipo === 'tope_diario') return dia(ultima) === hoy;
    if (inc.tipo === 'claude_fallos') return ultima.getTime() >= inicioVentana;
    return false;
  });
}

// PR descartado: un numero <= registro.prDescartado no cuenta como PR de la incidencia.
function prVigente(registro, pr) {
  if (!pr) return null;
  const descartadoHasta = registro.prDescartado;
  if (descartadoHasta !== null && descartadoHasta !== undefined && pr.numero <= descartadoHasta) return null;
  return pr;
}

async function prDeLaIncidencia(deps, numero, registro) {
  return prVigente(registro, await deps.github.pr(numero));
}

function informeDeCausa(causa) {
  const cuerpo = {
    tipo: 'diagnostico',
    clasificacion: causa.clasificacion,
    causaProbable: causa.causaProbable,
    explicacion: causa.explicacion,
  };
  if (causa.accionPropietario) cuerpo.accionPropietario = causa.accionPropietario;
  return cuerpo;
}

function informeDeDiagnostico(diag) {
  const cuerpo = {
    tipo: 'diagnostico',
    clasificacion: diag.clasificacion,
    causaProbable: diag.causa_probable,
    explicacion: diag.explicacion,
  };
  if (diag.accion_propietario !== undefined) cuerpo.accionPropietario = diag.accion_propietario;
  return cuerpo;
}

// Pasa por la transicion nuevo/diagnosticando sin llamar al modelo: causa conocida o intentos agotados.
async function tratarNueva(deps, inc, lista, dryRun) {
  const { config, log, ahora, api, estado } = deps;
  const datos = estado.datos;
  const id = inc.id;

  const intentos = intentosDe(datos, lista, inc);
  if (intentos >= config.maxIntentosCausa) {
    log(`[WARNING] incidencia ${id}: intentos agotados (${intentos}), se escala sin modelo`);
    if (!dryRun) await api.estado(id, { estado: 'escalada' });
    return;
  }

  const causa = causaConocida(inc);
  if (causa) {
    log(`[INFO] incidencia ${id}: causa conocida (${causa.clasificacion}), sin modelo ni issue`);
    if (!dryRun) {
      if (inc.estado === 'nuevo') await api.estado(id, { estado: 'diagnosticando' });
      await api.informe(id, informeDeCausa(causa));
      await api.estado(id, { estado: 'explicado' });
    }
    return;
  }

  const ahoraDate = ahora();
  // Un diagnostico fallido no se reintenta hasta el dia siguiente.
  if (registroIncidencia(datos, id).falloDiagnostico === dia(ahoraDate)) {
    log(`[INFO] incidencia ${id}: diagnostico fallido hoy, se reintenta mañana`);
    return;
  }

  const llamadasHoy = datos.llamadas[dia(ahoraDate)] ?? 0;
  const costeMes = datos.coste[mes(ahoraDate)] ?? 0;
  if (
    puntuacionBloqueada(lista, ahoraDate) ||
    llamadasHoy >= config.maxLlamadasDia ||
    costeMes >= config.maxCosteMesUsd
  ) {
    log(`[INFO] incidencia ${id}: tope de modelo alcanzado, queda en ${inc.estado}`);
    return;
  }

  if (!dryRun && inc.estado === 'nuevo') await api.estado(id, { estado: 'diagnosticando' });

  // El contador sube y se guarda antes de llamar: el intento cuenta aunque la llamada falle.
  sumarDiario(datos, 'llamadas', dia(ahoraDate));
  await estado.guardar();

  let resultado;
  try {
    resultado = await deps.diagnosticar(inc);
  } catch (error) {
    log(`[ERROR] diagnostico incidencia ${id}: ${nombreError(error)}`);
    resultado = { ok: false, motivo: 'error interno en el diagnostico', costeUsd: null };
  }
  sumarCoste(datos, mes(ahoraDate), resultado.costeUsd ?? COSTE_DESCONOCIDO_USD);
  await estado.guardar();

  if (!resultado.ok) {
    log(`[WARNING] incidencia ${id}: sin diagnostico valido (${resultado.motivo ?? 'sin motivo'})`);
    if (!dryRun) {
      registroIncidencia(datos, id).falloDiagnostico = dia(ahoraDate);
      await estado.guardar();
      await api.estado(id, { estado: 'nuevo' });
    }
    return;
  }

  const diag = resultado.diagnostico;
  if (!dryRun) {
    await api.informe(id, informeDeDiagnostico(diag));
    await api.estado(id, { estado: 'explicado' });
  }

  if (CLASIFICACIONES_ESCALADA.includes(diag.clasificacion)) {
    log(`[INFO] incidencia ${id}: clasificada como ${diag.clasificacion}, se escala sin issue`);
    if (!dryRun) await api.estado(id, { estado: 'escalada' });
    return;
  }

  const issue = componerIssue(inc, diag, { secretos: [config.apiToken, config.claudeToken] });
  if (dryRun) {
    log(`[INFO] dryRun incidencia ${id}: se crearia la issue "${issue.titulo}" con labels ${issue.labels.join(', ')}`);
    log(issue.cuerpo);
    return;
  }

  const numero = await deps.github.crearIssue(issue);
  const registro = registroIncidencia(datos, id);
  registro.issueNumero = numero;
  registro.arreglable =
    diag.clasificacion === 'codigo' &&
    diag.arreglable_por_agente === true &&
    dentroDeAlcance(diag.issue.ficheros_probables) &&
    diag.issue.ficheros_probables.length > 0;
  await estado.guardar();
  await api.estado(id, { estado: 'issue_creada', issueNumero: numero });
  log(`[INFO] incidencia ${id}: issue ${numero} creada`);
}

// Un PR fusionado pasa a observando con el SHA del merge.
async function fusionada(deps, inc, pr) {
  if (!SHA_40.test(pr.shaMerge ?? '') || !pr.fusionadoEn) {
    deps.log(`[WARNING] incidencia ${inc.id}: PR fusionado sin SHA o fecha de fusion validos`);
    return;
  }
  registroIncidencia(deps.estado.datos, inc.id).fusionadoEn = pr.fusionadoEn;
  await deps.estado.guardar();
  await deps.api.estado(inc.id, { estado: 'observando', shaArreglo: pr.shaMerge });
}

async function seguirUna(deps, inc, lista) {
  const { api, config, github, ahora, estado, log } = deps;
  const datos = estado.datos;
  const registro = registroIncidencia(datos, inc.id);
  const numero = inc.issueNumero ?? registro.issueNumero;

  if (inc.estado === 'explicado') {
    // La issue ya se creo, pero la llamada a la API que lo registraba fallo: se completa aqui.
    if (registro.issueNumero) {
      await api.estado(inc.id, { estado: 'issue_creada', issueNumero: registro.issueNumero });
      return;
    }
    // Explicado sin issue: los de causa conocida se quedan; el resto no llego a crear issue y se escala.
    if (causaConocida(inc)) return;
    await api.estado(inc.id, { estado: 'escalada' });
    log(`[WARNING] incidencia ${inc.id}: explicada sin issue creada, se escala`);
    return;
  }

  if (inc.estado === 'issue_creada') {
    const pr = await prDeLaIncidencia(deps, numero, registro);
    if (pr?.estado === 'OPEN') {
      await api.estado(inc.id, { estado: 'en_pr', prNumero: pr.numero });
    } else if (pr?.estado === 'MERGED') {
      await api.estado(inc.id, { estado: 'en_pr', prNumero: pr.numero });
      await fusionada(deps, inc, pr);
    } else if (!pr && (await github.bloqueada(numero))) {
      await api.estado(inc.id, { estado: 'escalada' });
      log(`[INFO] incidencia ${inc.id}: issue bloqueada, se escala`);
    }
    return;
  }

  if (inc.estado === 'en_pr') {
    const pr = await prDeLaIncidencia(deps, numero, registro);
    if (pr?.estado === 'MERGED') {
      await fusionada(deps, inc, pr);
    } else if (pr?.estado === 'CLOSED') {
      // PR cerrado sin fusionar: se descarta y el arreglo puede relanzarse.
      registro.prDescartado = pr.numero;
      delete registro.lanzadaEn;
      await estado.guardar();
      await api.estado(inc.id, { estado: 'issue_creada', issueNumero: numero });
    }
    return;
  }

  // observando
  const fusion = registro.fusionadoEn ?? (await prDeLaIncidencia(deps, numero, registro))?.fusionadoEn;
  const tFusion = Date.parse(fusion);
  const tUltima = Date.parse(inc.ultimaVez);
  if (Number.isNaN(tFusion) || Number.isNaN(tUltima)) {
    log(`[WARNING] incidencia ${inc.id}: sin fecha de fusion o de ultima aparicion`);
    return;
  }
  if (tUltima > tFusion + VENTANA_FALLIDO_MS) {
    // El PR fusionado deja de contar: no vuelve a encontrarse como PR de esta incidencia.
    const fusionado = await prDeLaIncidencia(deps, numero, registro);
    if (fusionado) registro.prDescartado = fusionado.numero;
    delete registro.lanzadaEn;
    delete registro.fusionadoEn;
    await estado.guardar();
    await api.estado(inc.id, { estado: 'issue_creada', issueNumero: numero });
    await github.reabrir(numero);
    await github.comentar(numero, TEXTO_REAPERTURA);
    if (intentosDe(datos, lista, inc) >= config.maxIntentosCausa) {
      await api.estado(inc.id, { estado: 'escalada' });
    }
    log(`[WARNING] incidencia ${inc.id}: vuelve a fallar tras el arreglo, se reabre la issue`);
    return;
  }
  if (ahora().getTime() >= tFusion + config.ventanaObservacionMs && tUltima <= tFusion + VENTANA_FALLIDO_MS) {
    await api.estado(inc.id, { estado: 'resuelta' });
    log(`[INFO] incidencia ${inc.id}: resuelta tras la ventana de observacion`);
  }
}

async function seguimiento(deps, lista) {
  for (const inc of lista) {
    if (!['explicado', 'issue_creada', 'en_pr', 'observando'].includes(inc.estado)) continue;
    await aislar(deps, `seguimiento incidencia ${inc.id}`, () => seguirUna(deps, inc, lista));
  }
}

// Un arreglo del agente en curso impide lanzar otro: un PR abierto, o un lanzamiento de menos de
// 24 h sin PR cerrado (la propia candidata incluida).
async function otroArregloEnCurso(deps, lista) {
  const datos = deps.estado.datos;
  const ahoraMs = deps.ahora().getTime();
  for (const otra of lista) {
    if (otra.estado === 'en_pr') return true;
    if (otra.estado !== 'issue_creada') continue;
    const registro = datos.incidencias[String(otra.id)] ?? {};
    const lanzadaEn = registro.lanzadaEn;
    if (!lanzadaEn || ahoraMs - Date.parse(lanzadaEn) >= VENTANA_EN_CURSO_MS) continue;
    const pr = await prDeLaIncidencia(deps, otra.issueNumero ?? registro.issueNumero, registro);
    if (!pr || pr.estado !== 'CLOSED') return true;
  }
  return false;
}

async function lanzarUna(deps, inc) {
  const { ahora, api, estado, github, log } = deps;
  const datos = estado.datos;
  const registro = registroIncidencia(datos, inc.id);
  const numero = registro.issueNumero ?? inc.issueNumero;
  const fecha = ahora();

  // Contar antes de actuar: el intento y el coste cuentan aunque el lanzamiento falle.
  sumarDiario(datos, 'arreglos', dia(fecha));
  sumarIntento(datos, claveHuella(inc));
  sumarIntento(datos, claveCausa(inc));
  sumarCoste(datos, mes(fecha), COSTE_LANZAMIENTO_USD);
  registro.lanzadaEn = fecha.toISOString();
  await estado.guardar();

  await github.ponerTodo(numero);
  await api.informe(inc.id, { tipo: 'arreglo_lanzado' });
  try {
    const { worktree } = await deps.lanzar(numero, inc);
    registro.worktree = worktree;
    await estado.guardar();
    log(`[INFO] incidencia ${inc.id}: arreglo lanzado (issue ${numero})`);
  } catch (error) {
    log(`[ERROR] incidencia ${inc.id}: lanzamiento fallido (${nombreError(error)})`);
  }
}

// Como mucho un lanzamiento por ejecucion, con todos los topes comprobados de nuevo.
async function lanzamiento(deps, lista) {
  const { config, log, ahora, api, estado, github } = deps;
  const datos = estado.datos;
  const fecha = ahora();
  const candidatas = lista.filter(
    (inc) =>
      inc.estado === 'issue_creada' &&
      datos.incidencias[String(inc.id)]?.arreglable === true &&
      inc.clasificacion !== 'datos',
  );
  if (candidatas.length === 0) return;

  if ((datos.arreglos[dia(fecha)] ?? 0) >= config.maxArreglosDia) {
    log('[INFO] tope diario de arreglos alcanzado');
    return;
  }
  if ((datos.coste[mes(fecha)] ?? 0) + COSTE_LANZAMIENTO_USD > config.maxCosteMesUsd) {
    log('[INFO] tope mensual de coste alcanzado para un arreglo');
    return;
  }
  if ((await github.issuesEnCurso()) >= MAX_EN_CURSO) {
    log('[INFO] ya hay dos issues en curso');
    return;
  }
  // Segunda consulta: el seguimiento ya ha podido cambiar estados. Todo lo que sigue usa esta lista.
  const pendientes = await api.pendientes();
  if (!pendientes.activo) {
    log('[INFO] agente desactivado desde la web, no se lanza');
    return;
  }
  const listaFresca = pendientes.incidencias;
  const frescas = listaFresca.filter(
    (inc) =>
      inc.estado === 'issue_creada' &&
      datos.incidencias[String(inc.id)]?.arreglable === true &&
      inc.clasificacion !== 'datos',
  );
  if (frescas.length === 0) return;
  if (await otroArregloEnCurso(deps, listaFresca)) {
    log('[INFO] hay otro arreglo del agente en curso');
    return;
  }

  for (const candidata of frescas) {
    if (intentosDe(datos, listaFresca, candidata) >= config.maxIntentosCausa) {
      log(`[WARNING] incidencia ${candidata.id}: intentos agotados, se escala`);
      await api.estado(candidata.id, { estado: 'escalada' });
      continue;
    }
    await lanzarUna(deps, candidata);
    return;
  }
}

// Una pasada del agente. Con dryRun diagnostica y muestra lo que haria, sin escribir en la API,
// en GitHub ni lanzar nada.
export async function ejecutar(deps, { dryRun = false } = {}) {
  const { config, log, api } = deps;
  if (!config.activo && !dryRun) {
    log('[INFO] agente desactivado (INCIDENCIAS_ACTIVO), no se hace nada');
    return;
  }

  let pendientes;
  try {
    pendientes = await api.pendientes();
  } catch (error) {
    log(`[ERROR] consulta de pendientes: ${nombreError(error)}`);
    return;
  }
  if (!pendientes.activo && !dryRun) {
    log('[INFO] agente desactivado desde la web, no se hace nada');
    return;
  }
  const lista = pendientes.incidencias;

  if (dryRun) {
    log('[INFO] modo dryRun: sin escrituras en la API, en GitHub ni lanzamientos');
  } else {
    await seguimiento(deps, lista);
  }

  for (const inc of lista) {
    if (inc.estado !== 'nuevo' && inc.estado !== 'diagnosticando') continue;
    await aislar(deps, `incidencia ${inc.id}`, () => tratarNueva(deps, inc, lista, dryRun));
  }

  if (!dryRun) await aislar(deps, 'lanzamiento', () => lanzamiento(deps, lista));
}
