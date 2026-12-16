# Backlog inicial

Issues previstas, en orden. Cada una se registra con `/issue-create` y se prepara con `/issue-triage`.

## Fase 1: avisos sin IA

1. `chore(infra): esqueleto del monorepo` - workspaces, ESLint, TypeScript, vitest, scripts `lint`, `typecheck`, `test`, `build`. Debe activar el job `QA` de CI.
2. `feat(db): esquema Drizzle inicial` - empresas, ofertas, estados de oferta, ejecuciones; migracion y consultas de upsert. Migracion.
3. `chore(infra): Dockerfiles de web y worker y compose de desarrollo` - imagenes que construye `deploy.yml`.
4. `feat(worker): conector de Greenhouse` - API JSON, tipo normalizado de oferta, fixtures, sin red en tests.
5. `feat(worker): conectores de Lever y Ashby` - mismo tipo normalizado.
6. `feat(worker): detector de ATS por URL de empleo` - dada la pagina de empleo de una empresa, devuelve el ATS y el slug.
7. `feat(worker): cron de dos pasadas, deduplicacion y registro de ejecuciones`.
8. `feat(bot): resumen diario por Telegram` - 4 datos por oferta, enlace a la web, solo al `chat_id` del propietario.

## Fase 2: puntuacion

9. `feat(scoring): filtro por reglas desde perfil.yaml` - ubicacion, descartes, sueldo si lo hay.
10. `feat(scoring): puntuacion con claude -p` - salida JSON validada, oferta como dato no confiable, tope de llamadas al dia.
11. `feat(bot): ofertas muy buenas marcadas y botones de estado`.

## Fase 3: web

12. `feat(web): acceso del propietario y lista de ofertas por estado`.
13. `feat(web): detalle de oferta con puntuacion y cambio de estado`.
14. `feat(web): exportacion CSV del registro de candidaturas`.

## Fase 4: descubrimiento

15. `feat(worker): descubrimiento de empresas a partir de ofertas de agregadores` - evaluar JobSpy; solo fuentes legibles sin saltarse limites.
16. `feat(bot): aprobar o descartar empresas candidatas`.
17. `feat(worker): conectores de Workday y de portales propios` - uno por empresa, solo si compensa.
