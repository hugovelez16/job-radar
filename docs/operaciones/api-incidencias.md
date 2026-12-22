# API de incidencias

Contrato de las tres rutas de la web que usa el agente de incidencias (ADR-0007). No usan la sesion TOTP.

## Autenticacion y limites

- Cabecera `Authorization: Bearer <INCIDENCIAS_API_TOKEN>`. Sin la variable, o con menos de 32 caracteres, todo responde 401. Se rota cambiando la variable.
- Con token valido: 60 peticiones por minuto. Sin token valido: 10 fallos por origen y 100 en total cada 15 minutos. Por encima, 429. Los fallos ajenos no bloquean al token valido.
- Los contadores viven en memoria del proceso web.

## Rutas

| Ruta | Cuerpo | Respuesta |
|---|---|---|
| `GET /api/incidencias/pendientes` | | `{ activo, incidencias }`. `activo` solo es `true` si el ajuste `incidencias_activo` vale `1`. |
| `POST /api/incidencias/<id>/informe` | `diagnostico` o `arreglo_lanzado` (campo `tipo`) | `{ resultado: "ok" }` |
| `POST /api/incidencias/<id>/estado` | `{ estado, issueNumero?, prNumero?, shaArreglo? }` | `{ resultado: "ok", estado }` |

Errores: 400 cuerpo invalido o campo fuera de esquema, 404 id inexistente, 409 transicion no permitida, 413 cuerpo de mas de 8192 bytes.

## Informe

- `{ "tipo": "diagnostico", "clasificacion", "causaProbable", "explicacion", "accionPropietario"? }`: solo en `nuevo` o `diagnosticando`. Deja `aviso_pendiente` a verdadero y guarda en `incidencias.resultado` el JSON `{ explicacion, accionPropietario }` para que lo envie el worker.
- `{ "tipo": "arreglo_lanzado" }`: solo en `issue_creada`. Es la unica via que suma `intentos`.

Los textos no admiten saltos de linea, caracteres de control o invisibles ni URL.

## Estado

- `ignorada` no se puede pedir por la API.
- `issueNumero` solo acompana a `issue_creada`, `prNumero` a `en_pr` y `shaArreglo` (40 hexadecimales, obligatorio) a `observando`.
- `resuelta` solo se admite desde `observando` con PR y commit de merge (ADR-0007): el token no puede cerrar una incidencia sin PR fusionado. La fusion del PR la atestigua el agente: la web no consulta GitHub.
- El cierre de una incidencia sin PR (desde `explicado` o `escalada`) lo hace el propietario con `/incidencia <id> resuelta` en Telegram; la API no lo admite. Si una incidencia `resuelta` vuelve a registrarse, el worker anota un evento `fallo` con el texto `reaparicion tras resuelta` y envia un unico aviso: no la reabre ni la diagnostica.
- Si el estado cambia entre la lectura y la escritura, responde 409. El cambio de estado y su evento se guardan en la misma transaccion.

Cada escritura deja una fila en `incidencias_eventos`. Las lecturas de `pendientes` no se registran.
