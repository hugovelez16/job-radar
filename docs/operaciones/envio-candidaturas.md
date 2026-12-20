# Envio de candidaturas por correo: operacion

Complementa a `docs/decisiones/ADR-0004-envio-de-candidaturas.md`. Aqui solo van los detalles operativos del servicio de `apps/worker/src/mail` y de la tabla `envios`. Hasta que #54 lo conecte al arranque del worker, estas variables son opcionales.

## El CV debe estar montado en el contenedor del worker

El servicio adjunta un unico CV fijo, que lee de la ruta que indica `JOB_RADAR_CV_PATH`. La imagen del worker no incluye el CV (es un dato personal y no se versiona), asi que hay que montarlo desde el host y apuntar la variable a la ruta dentro del contenedor.

Requisitos del fichero (los comprueba `validarArchivoCv` al iniciar el servicio):

- Es un fichero regular, legible por el usuario `node` del contenedor, no vacio y de 10 MiB como maximo.
- Si falla, el error es `[ERROR] ... JOB_RADAR_CV_PATH ...` sin la ruta: se comprueba la ruta dentro del contenedor, no la del host.

Montaje en el servicio `worker` del stack (`deploy/docker-compose.prod.yml`, o el override del stack de Komodo). Todo montaje de volumen lleva el sufijo `:z` (SELinux y Podman rootless); el CV va ademas en solo lectura:

```yaml
worker:
  environment:
    JOB_RADAR_CV_PATH: /app/cv/cv.pdf
  volumes:
    - /ruta/en/el/host/cv.pdf:/app/cv/cv.pdf:ro,z
```

Notas:

- Montar el fichero concreto, no un directorio con otros documentos.
- En el host, el fichero debe poder leerlo el UID del usuario `node` de la imagen (1000). Si el CV es `0600` de otro usuario, el servicio no arrancara.
- En desarrollo (`docker-compose.dev.yml`) se hace igual: anadir el volumen con `:z` y definir `JOB_RADAR_CV_PATH` en el entorno, nunca en un fichero versionado.
- El CV no llega a ningun agente salvo al que redacta cartas (regla 10 de `CLAUDE.md`); el agente explorador y el asistente no lo reciben.

## Reservas de envio huerfanas

`reservarEnvio` (`packages/db/src/queries/envios.ts`) marca la fila como `pendiente` con `reservado_en` antes de llamar a SMTP, y la deja en `enviado` o `fallido` al terminar. Si el proceso muere entre ambos pasos, la fila se queda `pendiente` con `reservado_en` relleno.

Decision: una reserva `pendiente` caduca a los 30 minutos (`RESERVA_CADUCA_MINUTOS`). Pasado ese tiempo:

- deja de contar para el tope diario (`candidaturas.max_envios_dia`) y para la pausa minima (`candidaturas.pausa_minima_minutos`);
- deja de devolver `en_curso`: la siguiente solicitud de envio para el mismo destino y destinatario la reutiliza y la vuelve a reservar.

Riesgo asumido: si el proceso murio despues de que SMTP aceptara el correo y antes de marcar `enviado`, el reintento puede enviar un duplicado. El servicio solo envia y nunca lee el buzon, asi que no puede comprobarlo. El reintento de una reserva caducada no exige una aprobacion nueva (cubre el mismo correo que el propietario ya aprobo), pero tampoco es automatico: solo ocurre si el flujo de candidaturas (#54) vuelve a pedir el envio de ese destino y destinatario, y el tope diario y la pausa minima se aplican igual. #54 debe pasar como `aprobadoEn` el instante real del boton de Telegram, nunca `new Date()` en un reintento. El plazo de 30 minutos es muy superior a la duracion de una llamada SMTP (el transporte tiene sus propios tiempos de espera).

Consulta para revisar reservas caducadas:

```sql
SELECT id, oferta_id, empresa_id, destinatario, reservado_en
  FROM envios
 WHERE estado = 'pendiente' AND reservado_en IS NOT NULL
   AND reservado_en < now() - interval '30 minutes';
```

## Envios `fallido`

Decision: un envio `fallido` no se reintenta solo. `reservarEnvio` lo trata como duplicado (se conserva el registro del fallo) salvo que la solicitud traiga un `aprobadoEn` estrictamente posterior al `aprobado_en` de la fila: es decir, que el propietario haya aprobado de nuevo el correo con el boton de Telegram. En ese caso la misma fila vuelve a `pendiente` con una reserva nueva y el error anterior se borra. El tope diario y la pausa minima se siguen aplicando igual que en un primer envio. Una fila `fallido` sin `aprobado_en` se considera duplicado. Si el tope diario o la pausa minima rechazan el reintento, la fila sigue `fallido` y no guarda la nueva aprobacion: el llamador puede repetir la misma solicitud mas tarde y seguira siendo reintentable.
