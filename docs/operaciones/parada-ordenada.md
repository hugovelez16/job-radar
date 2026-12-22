# Parada ordenada del worker

Un despliegue (o cualquier `docker stop`) envia SIGTERM al worker. Las pasadas, ejecuciones de "Puntuar pendientes" y descubrimientos en curso se interrumpen y el proceso sale en menos de 10 s, el margen por defecto de Docker.

## Que ocurre

1. Se detiene el planificador y no se inicia ninguna pasada nueva. Las ejecuciones pedidas desde la web responden 503 `no_disponible`.
2. No se inicia ninguna peticion a portales (conectores, busqueda y sondeo de ATS); las que estan en vuelo y las esperas entre paginas o reintentos se cancelan. El descubrimiento de empresas no inserta ni envia mas candidatas.
3. Las llamadas a `claude -p` en curso (puntuacion, cribado, recalculo y chat del asistente, cartas) se matan y no se lanzan mas.
4. La pasada guarda lo que ya tiene y cierra su ejecucion con resultado `error` y el mensaje "Pasada interrumpida por un reinicio del worker".
5. Si no lo hace en 5 s, el apagado cierra la ejecucion.
6. Cerradas las ejecuciones, el resto de paradas (escucha de Telegram, asistente, correo, vigilancia) tiene hasta 7 s, siempre dentro del corte total de 9 s; despues se cierra la base de datos y el proceso sale sin esperar al sondeo largo de Telegram. Como ultimo recurso sale a los 9 s; una ejecucion que quede sin fin se cierra en el arranque siguiente.

Una pasada interrumpida no envia avisos de resultado, resumen diario ni lanza el descubrimiento de empresas.

## Que queda guardado

- Las ofertas leidas de los portales. La empresa interrumpida no marca ofertas como desaparecidas.
- Las decisiones del cribado previo de cada lote terminado: las descartadas quedan descartadas y las relevantes quedan anotadas (`version_extraccion = 0`) para no volver a cribarlas.
- Las extracciones y puntuaciones completadas.

La llamada cancelada no suma intento de extraccion. Sus tokens se estiman para el tope del proceso que se detiene.

## Como se retoma

La siguiente pasada procesa las ofertas que quedaron pendientes (dentro de la ventana de dias de pendientes). Para no esperar, usar "Puntuar pendientes" en `/ejecuciones`. Las pasadas interrumpidas no cuentan para el cupo diario (`PASADAS_MAX_DIA`).
