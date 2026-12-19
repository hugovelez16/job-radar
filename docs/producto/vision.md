# Vision

job-radar avisa de ofertas de empleo que encajan con un perfil y, si el usuario lo aprueba, envia la candidatura por correo. El usuario decide a que empresas manda su CV y aprueba cada envio uno a uno; la herramienta le ahorra buscar y redactar, y le deja un registro de lo que ha hecho con cada oferta.

## Que hace

1. Vigila cada dia las empresas aprobadas (primero por la API JSON de su ATS).
2. Descubre empresas nuevas a partir de ofertas que encajan y las propone para aprobar.
3. Puntua cada oferta nueva contra `config/perfil.yaml`.
4. Manda por Telegram un resumen diario (puesto, empresa, ubicacion, sueldo si lo hay), marca las muy buenas y enlaza a la web.
5. La web lista las ofertas por estado (nueva, interesa, aplicada, entrevista, descartada, rechazada_por_agente) y lleva el registro de a que empresa y puesto se ha mandado el CV.
6. Redacta un borrador de carta para una oferta que interesa y, solo si el propietario pulsa `Enviar` en Telegram, lo manda por correo con el CV adjunto. Cada correo se aprueba uno a uno, con un tope diario y una pausa minima entre envios (`candidaturas` en `config/perfil.yaml`), y solo va a correos que la oferta publica como via de candidatura o que el propietario indica. El servicio solo envia: nunca lee el buzon. Detalle y limites en `docs/decisiones/ADR-0004-envio-de-candidaturas.md`.

## Fuera de alcance

- Enviar candidaturas sin aprobacion explicita de cada correo, o por lotes.
- Rastrear o comprar listas de correos, o enviar a direcciones que la oferta no publica y el propietario no indica.
- Leer el buzon o gestionar las respuestas.
- Rellenar formularios de candidatura de los portales.
- Republicar o vender datos de ofertas.
- Varios usuarios.

## Fases

1. Avisos sin IA: base de datos, conectores de ATS, cron y resumen diario por Telegram.
2. Puntuacion: filtro por reglas y puntuacion con Claude.
3. Web: lista y detalle de ofertas, estados y exportacion.
4. Descubrimiento de empresas a partir de ofertas.
5. Envio de candidaturas por correo con aprobacion en Telegram.

El detalle esta en las issues del repositorio.
