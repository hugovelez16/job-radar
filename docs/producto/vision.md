# Vision

job-radar avisa de ofertas de empleo que encajan con un perfil, sin automatizar candidaturas. El usuario decide a que empresas manda su CV; la herramienta le ahorra buscar y le deja un registro de lo que ha hecho con cada oferta.

## Que hace

1. Vigila cada dia las empresas aprobadas (primero por la API JSON de su ATS).
2. Descubre empresas nuevas a partir de ofertas que encajan y las propone para aprobar.
3. Puntua cada oferta nueva contra `config/perfil.yaml`.
4. Manda por Telegram un resumen diario (puesto, empresa, ubicacion, sueldo si lo hay), marca las muy buenas y enlaza a la web.
5. La web lista las ofertas por estado (nueva, interesa, aplicada, entrevista, descartada) y lleva el registro de a que empresa y puesto se ha mandado el CV.

## Fuera de alcance

- Enviar candidaturas o rellenar formularios.
- Republicar o vender datos de ofertas.
- Varios usuarios.

## Fases

1. Avisos sin IA: base de datos, conectores de ATS, cron y resumen diario por Telegram.
2. Puntuacion: filtro por reglas y puntuacion con Claude.
3. Web: lista y detalle de ofertas, estados y exportacion.
4. Descubrimiento de empresas a partir de ofertas.

El detalle esta en las issues del repositorio.
