# Documentacion

Que leer segun la tarea:

| Tarea | Documento |
|---|---|
| Entender el proyecto | `docs/producto/vision.md` |
| Stack, fuentes de ofertas, puntuacion con Claude | `docs/decisiones/ADR-0001-stack-y-arquitectura.md` |
| Autonomia de agentes, merge y ramas | `docs/decisiones/ADR-0002-autonomia-agentes.md` |
| Candidaturas: ATS, vias de envio, CV | `docs/producto/ats-y-candidaturas.md` |
| Mejoras acordadas del CV y estructura de sus versiones | `docs/producto/cv-mejoras.md` |
| Auditar que muestra la web frente a la base de datos y mejoras pendientes | `docs/producto/cobertura-de-la-web.md` |
| Fuentes para descubrir empresas | `docs/decisiones/ADR-0003-descubrimiento.md` |
| Envio de candidaturas por correo: aprobacion, cuenta y limites | `docs/decisiones/ADR-0004-envio-de-candidaturas.md` |
| Agente explorador: aislamiento, operaciones, topes, regla 9 y reversion | `docs/decisiones/ADR-0005-agente-explorador.md` |
| Agente asistente (chat en la web): herramientas, confirmacion de acciones, topes y regla 10 | `docs/decisiones/ADR-0006-agente-asistente.md` |
| Agente de incidencias: diagnostico, issue y PR ante fallos, alcance, bucle y topes | `docs/decisiones/ADR-0007-agente-de-incidencias.md` |
| Extraccion estructurada de ofertas con Claude: flujo, campos, validacion, coste y regla 10 | `docs/decisiones/ADR-0008-extraccion-estructurada-con-claude.md` |
| Crear o preparar issues | `docs/flujo/issues.md` |
| Siguiente trabajo previsto | Issues abiertas del repositorio (`gh issue list`) |
| Configurar GitHub, Komodo, Telegram y el token de Claude | `docs/operaciones/configuracion-github.md` |
| Entorno local de desarrollo con recarga en caliente y datos de ejemplo | `docs/operaciones/entorno-local.md` |
| Migraciones en produccion: orden de despliegue, base aplicada a mano y recuperacion | `docs/operaciones/migraciones.md` |
| Envio de candidaturas por correo: montaje del CV, reservas huerfanas y envios fallidos | `docs/operaciones/envio-candidaturas.md` |
| Primer arranque del worker, empresas semilla y pasada a demanda | `docs/operaciones/primer-arranque.md` |
| Servidor interno del asistente: activacion, variables, aislamiento y version del CLI probada | `docs/operaciones/asistente-interno.md` |
| Limpieza puntual de ofertas guardadas con las reglas del perfil y, opcionalmente, con Claude | `docs/operaciones/limpieza-ofertas.md` |
| Reextraccion bajo demanda de ofertas ya guardadas y referencia viva de la extraccion | `docs/operaciones/reextraccion.md` |
| API de incidencias de la web: autenticacion, limites y contrato del informe y del estado | `docs/operaciones/api-incidencias.md` |
| Agente de incidencias: activar, apagar, variables, topes y diagnostico | `docs/operaciones/agente-incidencias.md` |
| Que ocurre al desplegar o parar el worker durante una pasada y como se retoma | `docs/operaciones/parada-ordenada.md` |
| Lo que busca el usuario | `config/perfil.yaml` |
