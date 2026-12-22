// Causas conocidas: diagnostico fijo, sin modelo y sin issue (ADR-0007).
// Todos los textos cumplen textoValido: sin saltos de linea, sin URL.

const CAUSAS = {
  claude_sin_token: {
    clasificacion: 'configuracion',
    causaProbable: 'El token de Claude del worker no esta configurado o no es valido.',
    explicacion:
      'El worker no puede llamar a claude -p porque falta el token de suscripcion. Hasta corregirlo no se extraen ofertas ni se redactan cartas.',
    accionPropietario: 'Regenerar el token con claude setup-token y guardarlo en la configuracion del worker.',
  },
  tope_diario: {
    clasificacion: 'configuracion',
    causaProbable: 'Se ha alcanzado el tope diario de llamadas a Claude.',
    explicacion:
      'El worker ha dejado de puntuar ofertas hasta el dia siguiente por el tope diario. No hay fallo de codigo.',
    accionPropietario: 'Revisar el tope diario de llamadas si el volumen de ofertas lo justifica.',
  },
  migracion: {
    clasificacion: 'datos',
    causaProbable: 'La base de datos no tiene aplicadas las migraciones que espera el worker.',
    explicacion:
      'El esquema de la base de datos no coincide con el codigo desplegado. Corregirlo requiere ejecutar migraciones en produccion, que el agente no hace.',
    accionPropietario: 'Revisar el estado de las migraciones de la base de datos de produccion.',
  },
  bd_inaccesible: {
    clasificacion: 'configuracion',
    causaProbable: 'El worker no puede conectar con la base de datos.',
    explicacion:
      'La conexion a PostgreSQL falla de forma repetida. Suele ser un problema de red, de credenciales o del servicio de base de datos.',
    accionPropietario: 'Comprobar que el servicio de PostgreSQL responde y que las credenciales del worker son las vigentes.',
  },
  claude_credito: {
    clasificacion: 'externo',
    causaProbable: 'La cuenta de Claude no tiene saldo o credito disponible.',
    explicacion:
      'Las llamadas a Claude fallan por falta de credito en la cuenta. No es un fallo del codigo y el agente no puede corregirlo.',
    accionPropietario: 'Revisar el saldo o el plan de la cuenta de Claude.',
  },
  bot_401: {
    clasificacion: 'configuracion',
    causaProbable: 'La API de Telegram rechaza el token del bot.',
    explicacion:
      'El bot de Telegram responde 401, lo que indica un token revocado o mal copiado en la configuracion del worker.',
    accionPropietario: 'Revisar el token del bot de Telegram en la configuracion del worker.',
  },
};

// Devuelve { clasificacion, causaProbable, explicacion, accionPropietario } o null si no hay causa conocida.
export function causaConocida(incidencia) {
  const tipo = incidencia?.tipo;
  if (tipo === 'claude_sin_token') return CAUSAS.claude_sin_token;
  if (tipo === 'tope_diario') return CAUSAS.tope_diario;
  if (tipo === 'migracion') return CAUSAS.migracion;
  if (tipo === 'bd_inaccesible') return CAUSAS.bd_inaccesible;
  if (tipo === 'claude_fallos' && /credit|credito/i.test(String(incidencia.paquete?.mensaje ?? ''))) {
    return CAUSAS.claude_credito;
  }
  if (tipo === 'bot' && incidencia.codigo === 'HTTP_401') return CAUSAS.bot_401;
  return null;
}
