# ADR-0004: Envio de candidaturas por correo

Estado: aceptada (2026-12-18). Sustituye la frase de `docs/producto/vision.md` que dejaba fuera de alcance el envio de candidaturas.

## Contexto

Hasta ahora job-radar solo avisa: el propietario decide a que empresas manda su CV y lo hace a mano. Se quiere que el sistema pueda enviar una candidatura por correo desde la cuenta del propietario, con una contrasena de aplicacion (SMTP), y fijar los limites antes de implementarlo. Este ADR es previo a la implementacion: el servicio de envio (#53) y el flujo en Telegram (#54) dependen de lo que se decide aqui.

## Decision

1. **Envio siempre uno a uno con aprobacion.** Cada correo se muestra en Telegram (destinatario, asunto, cuerpo y adjunto) y solo sale cuando el propietario pulsa `Enviar`. No hay modo por lotes ni envio automatico sin aprobacion. Un correo no aprobado no se envia nunca, ni al cabo de un tiempo. El boton solo vale si viene del chat `TELEGRAM_CHAT_ID`, si el correo existe y esta `pendiente`, y es idempotente: una pulsacion repetida no produce un segundo envio.
2. **Cuenta personal del propietario con contrasena de aplicacion.** No se crea una cuenta dedicada. El propietario lo decide a sabiendas de que una contrasena de aplicacion da acceso de envio, y segun el proveedor tambien de lectura, a toda la cuenta.
3. **Solo envio, nunca lectura.** El servicio usa la cuenta unicamente por SMTP para enviar. No se implementa IMAP ni POP, no se leen respuestas y no se consulta el buzon. Las respuestas las lee el propietario en su cliente de correo.
4. **Limites configurables en `config/perfil.yaml`**, seccion `candidaturas`:
   - `max_envios_dia`: 10.
   - `pausa_minima_minutos`: pausa minima entre dos envios (valor inicial 10).
   - El tope se aplica en el servicio de envio (#53), no solo en el bot: aunque otro codigo o una pulsacion repetida pidan enviar, el servicio rechaza el envio y lo deja `pendiente`. El tope y la pausa se reservan de forma atomica en la base de datos (transaccion o contador persistido) para que dos envios concurrentes no superen el limite. El dia se cuenta en UTC, igual que el tope de `claude -p` (ADR-0001).
5. **Destinatarios permitidos.** Solo se envia a (a) un correo que la propia oferta publica como via de candidatura, o (b) un contacto que el propietario indica a mano. No se rastrean paginas en busca de correos, no se infieren direcciones y no se compran ni se usan listas. Cada envio guarda de cual de los dos origenes viene el destinatario.
6. **Sin duplicados.** Una misma candidatura (oferta o empresa) no se envia dos veces al mismo destinatario.
7. **Datos que recibe el agente que redacta la carta.** Un agente distinto del que puntua (llamada propia a `claude -p`, sin herramientas, con la misma configuracion restrictiva) recibe solo: el texto de la oferta, `config/perfil.yaml` y el texto del CV. No recibe secretos, la contrasena de aplicacion, el destinatario ni datos del buzon. La salida es un borrador (asunto y cuerpo) que el propietario revisa en Telegram antes de aprobar. Se valida contra un esquema (longitud maxima de asunto y cuerpo), el asunto rechaza saltos de linea para evitar la inyeccion de cabeceras SMTP, y el adjunto es siempre el CV fijo indicado por variable de entorno, nunca algo que elija el agente. El agente que puntua sigue sin recibir el CV (regla 10 sin cambios para el).

## Texto propuesto para CLAUDE.md

Lo aplica el propietario; el agente no modifica `CLAUDE.md`. La regla 10 pasa a decir:

> 10. El agente que puntua ofertas recibe solo el texto de la oferta y el perfil. El agente que redacta cartas de presentacion es otro, y recibe solo el texto de la oferta, `config/perfil.yaml` y el texto del CV. Ninguno recibe secretos ni datos personales mas alla de `config/perfil.yaml` y, solo el redactor, el texto del CV.

Se anade, tras la regla 9:

> 9 bis. El envio de candidaturas por correo exige la aprobacion explicita del propietario para cada correo (boton de Telegram), respeta `candidaturas.max_envios_dia` y `candidaturas.pausa_minima_minutos` de `config/perfil.yaml` y solo va a correos que la oferta publica como via de candidatura o que el propietario indica. El servicio solo envia: nunca lee el buzon.

En la regla 8 se anade a la lista de secretos la contrasena de aplicacion del correo (variables `JOB_RADAR_*` del worker).

## Alternativas descartadas

- **Modo por lotes con revision previa.** Descartado: reduce el control sobre cada correo y aumenta el dano de un fallo del redactor o del filtrado de destinatarios. La ganancia de tiempo es pequena con un tope de 10 al dia.
- **Cuenta de correo dedicada.** Es la opcion con menos riesgo: si se filtra la contrasena, el dano se limita a una cuenta sin historial. Se descarta porque el propietario quiere que las candidaturas salgan de su direccion habitual, la que ven los reclutadores y a la que le contestan. Se acepta el riesgo, mitigado con las medidas de abajo.
- **OAuth o API del proveedor con alcance solo de envio.** Limita el acceso al envio, pero exige registrar una aplicacion, gestionar tokens de refresco y depende del proveedor. Para un solo usuario es mas complejidad que la que justifica; puede revisarse si el proveedor deja de admitir contrasenas de aplicacion.
- **Envio automatico para ofertas muy buenas.** Descartado: va contra la decision 1.

## Riesgos y mitigaciones

- **La contrasena de aplicacion es un secreto de alto valor.** Da acceso de envio a la cuenta personal y, segun el proveedor, de lectura.
  - Vive solo en variables de entorno del worker, gestionadas en Komodo (`JOB_RADAR_*`). Nunca en el repositorio (publico), en `.env.example` con valor real, en logs, en errores ni en la base de datos (regla 8).
  - El servicio falla al arrancar con un mensaje claro si falta, sin imprimirla.
  - Es revocable en cualquier momento desde el proveedor, y se rota de forma periodica (cada 6 meses o ante cualquier sospecha).
- **Fuga de la contrasena: como reducir el dano.**
  1. Revocar la contrasena en el proveedor (corta el acceso al instante) y generar otra.
  2. Revisar la carpeta de enviados y la actividad de la cuenta en busca de envios que no aprobo el propietario.
  3. Alerta: el bot avisa por Telegram de cada envio realizado y, si el contador del dia llega al tope, manda un aviso. Cada envio queda registrado con su aprobacion (#53), de modo que se puede contrastar con la carpeta de enviados. Cualquier correo en enviados sin su aviso es una senal de fuga.
  4. El tope diario de 10 acota cuantos correos puede mandar el propio servicio, pero no limita a quien tenga la contrasena fuera del sistema: por eso la revocacion es la medida principal.
- **Correo no deseado a un tercero.** Mitigado por la aprobacion uno a uno, el origen limitado de destinatarios y el tope. Un envio erroneo se acepta como riesgo menor, no recuperable.
- **Reputacion de la cuenta.** Enviar con frecuencia a direcciones de empresas puede marcar la cuenta como spam; el tope y la pausa minima lo reducen.
- **Inyeccion de instrucciones desde la oferta** hacia el redactor. La oferta se trata como dato no confiable (igual que en la puntuacion), el redactor no tiene herramientas ni acceso a secretos, y el propietario lee el borrador completo antes de aprobar.
- **Datos personales en el CV.** El texto del CV llega al redactor y al proveedor de `claude -p`; el CV no se guarda en el repositorio (publico) y su ruta se pasa por variable de entorno.

## Consecuencias

- Las issues #53 (servicio SMTP con registro y limites) y #54 (redaccion y aprobacion en Telegram) quedan desbloqueadas y deben cumplir este ADR. #53 pasa por `security-reviewer`.
- Nuevas variables de entorno del worker (servidor SMTP, usuario, contrasena de aplicacion, remitente, ruta del CV) y secretos en Komodo; los PR que toquen `deploy/` o los secretos los decide el propietario (ADR-0002).
- La seccion `candidaturas` de `config/perfil.yaml` pasa a ser fuente unica de los limites de envio.
- `docs/producto/vision.md` deja de excluir el envio de candidaturas y describe el envio con aprobacion.
- Hay que aplicar los cambios de `CLAUDE.md` propuestos arriba antes de implementar #53 y #54; hasta entonces la regla 10 vigente solo cubre al agente que puntua.
- Texto aplicado en `CLAUDE.md` por la issue #107: regla 8 ampliada y regla 9 bis tal cual; la regla 10 es la de ADR-0005, que sustituye a la propuesta aqui y la incluye.
