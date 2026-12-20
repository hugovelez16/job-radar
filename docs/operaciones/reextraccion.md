# Reextraccion bajo demanda

Vuelve a extraer y puntuar con `claude -p` ofertas ya guardadas, usando el texto que hay en la base de datos. Sirve para aplicar una version nueva del prompt de extraccion a ofertas concretas.

## Como ejecutarlo

```bash
# Desde la raiz del repositorio, tras npm run build
npm run reextraer -w @job-radar/worker -- <id> [<id>...]
```

Necesita `DATABASE_URL`, `CLAUDE_CODE_OAUTH_TOKEN` y la configuracion de Claude valida (`config/perfil.yaml`).

## Reglas

- Lote maximo de 10 ofertas, ids enteros positivos y sin repetir. Se procesan de una en una.
- Cada oferta consume una llamada de `CLAUDE_MAX_LLAMADAS_DIA`. Con el tope agotado, la oferta queda `sin_reextraer` con razon `tope_diario`.
- Cero peticiones a los portales: solo se usa el texto guardado.
- Guarda la extraccion con `version_extraccion` (la vigente) y `modelo_extraccion` (el que respondio). Si el filtro duro la descarta, guarda extraccion y descarte.
- No sobrescribe una puntuacion existente: la puntuacion solo se inserta si la oferta no tenia ninguna.
- Un fallo (tope, tiempo agotado, salida invalida, error de la API) no escribe nada: no cambia el estado ni suma intentos de extraccion.
- Termina con codigo de salida 1 si alguna oferta no existe o queda sin reextraer.

## Referencia viva

Compara la extraccion real con un conjunto de referencia. Hace 20 llamadas a `claude -p`, por eso no corre en CI.

```bash
REFERENCIA_VIVA=1 CLAUDE_CODE_OAUTH_TOKEN=<token> npm test -w @job-radar/worker -- referencia-extraccion
```
