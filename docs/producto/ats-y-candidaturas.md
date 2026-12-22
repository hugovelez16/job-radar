# ATS y candidaturas: analisis y recomendacion

Fecha de la investigacion: 2026-12-18. Issue #56. Es documentacion y recomendacion: no se implementa nada aqui (autorrelleno, navegacion automatica o envio quedan fuera).

## Metodo y limites

- Solo se leyeron paginas publicas (documentacion oficial, condiciones de uso, portales de empleo) con ritmo bajo y sin login, captcha ni cuentas (CLAUDE.md regla 9). No se envio ninguna candidatura ni se llamo a ningun endpoint de envio.
- Cada afirmacion lleva su fuente. Etiquetas de calidad: `[OF]` documentacion o soporte oficial del ATS; `[INST]` institucional o universitaria; `[ACAD]` estudio academico; `[PRENSA]`; `[VEND]` marketing de vendedores (poco fiable, no se usa como base).
- `[inferencia]` marca lo que se deduce de la documentacion y no es una cita literal. `[sin fuente]` marca lo que no se pudo verificar: se deja anotado y no se da por cierto.
- Varias fuentes se leyeron como resumen del buscador y no en la pagina completa; se indica donde pasa. Antes de implementar cualquier via hay que releer la fuente concreta y las condiciones de uso vigentes del ATS y de la empresa.

## Resumen ejecutivo

1. Ningun ATS analizado tiene verificado un endpoint de envio utilizable por un candidato. Donde existe API de envio (Greenhouse, Lever, Ashby, Workable, Personio) exige una clave o token que, segun la documentacion, se gestiona en la cuenta de la empresa (que un candidato no pueda obtenerla es [inferencia] en Greenhouse, Ashby y Workable); el unico con especificacion sin autenticacion es Recruitee (por verificar en la practica).
2. Los portales de las empresas semilla son sobre todo portales de Workday y Avature, con cuenta de candidato probable pero no verificada; Mapfre, Indra y Trevenque quedan sin identificar o con portal propio; T-Systems usa SmartRecruiters (#227). Ninguna semilla verificada usa un ATS de formulario hospedado como Greenhouse. Con cuenta obligatoria, automatizar es la via mas fragil y la de peor riesgo.
3. Recomendacion: via (a), autorrelleno asistido en el navegador del propietario que se detiene antes de enviar; empezar por los formularios hospedados sin cuenta; dejar Workday y SuccessFactors para el final o en via (c). La via (b) se descarta.
4. Los ATS parsean el CV y lo almacenan; el rechazo automatico existe, pero es de reglas que configura cada empresa (preguntas eliminatorias), no una criba general por formato. Aun asi, un CV de una columna con texto seleccionable evita fallos de parseo documentados.
5. CV: un unico CV base por idioma, con variaciones pequenas solo en el resumen y el orden de los logros, coherente con GitHub y el portfolio.

## Fichas por ATS

### Greenhouse

- Lectura de ofertas: `GET https://boards-api.greenhouse.io/v1/boards/{board_token}/jobs?content=true` devuelve el board entero con el HTML de cada oferta en una sola respuesta. El conector admite hasta 20 MiB para esta peticion, frente a los 5 MiB por defecto (#286). Medido el 22-12-2026: Nebius 5,3 MB, Elastic 6,6 MB, Databricks 8,0 MB y Cloudflare 10,0 MB. Si un board supera los 20 MiB, falla la empresa entera.
- Envio: formulario hospedado por Greenhouse con proteccion anti-spam integrada; tambien formularios propios de la empresa sobre la API, cuyos envios "should be proxied by your own servers". https://docs.greenhouse.io/job-board.html [OF]
- Endpoint: `POST https://boards-api.greenhouse.io/v1/boards/{board_token}/jobs/{id}` con Basic Auth, donde el usuario es la API key. La clave se gestiona en "API Credentials" de la cuenta de la empresa. https://docs.greenhouse.io/job-board.html [OF]. Que un candidato no pueda usarlo es [inferencia]: la pagina no dice literalmente quien genera la clave.
- Captcha y limites: reCAPTCHA invisible; puede pedir captcha visible o codigo por correo segun la sensibilidad anti-spam de la empresa y el riesgo de la sesion. https://support.greenhouse.io/hc/en-us/articles/4416552708507 [OF, leido como resumen]. La API indica "Requests may be rate limited" (misma documentacion).
- Condiciones: el acuerdo de usuario de My Greenhouse prohibe el acceso por medios automatizados (spiders, robots, crawlers). https://my.greenhouse.io/users/agreement [OF, leido como resumen]. Los terminos del sitio publico no se pudieron abrir (404).
- Campos: obligatorios `first_name`, `last_name` y `email`; opcionales o configurables telefono, `resume`, `cover_letter`, preguntas propias (`question_{id}`), educacion, empleos y `data_compliance` (consentimiento RGPD); las preguntas demograficas son opcionales. https://docs.greenhouse.io/job-board.html [OF]
- CV: acepta .doc, .docx, .pdf, .rtf y .txt; no parsea CV de mas de 2,5 MB; una imagen en lugar de documento falla el parseo y, si falla, el reclutador rellena los datos a mano. https://support.greenhouse.io/hc/en-us/articles/360052218132 y https://support.greenhouse.io/hc/en-us/articles/200989175-Unsuccessful-resume-parse [OF]
- Rechazo automatico: reglas de auto-rechazo solo sobre preguntas cerradas (Si/No, seleccion), en los planes que lo incluyen. https://support.greenhouse.io/hc/en-us/articles/203105595-Application-Rules-Overview [OF, leido como resumen]

### Lever

- Envio: formulario hospedado por Lever; la API publica recomienda redirigir al formulario de Lever si no se pueden encolar envios. https://github.com/lever/postings-api/blob/master/README.md [OF]
- Endpoint: `POST /v0/postings/SITE/POSTING-ID?key=APIKEY`; la clave "a Super Admin of your account can generate", asi que un candidato no puede usarlo. Misma fuente [OF].
- Captcha y limites: la documentacion no menciona hCaptcha y recomienda captchas en formularios propios; responde 429 por mas de 2 POST por segundo. Misma fuente [OF]. El captcha del formulario hospedado: [sin fuente].
- Condiciones: [sin fuente] (las paginas de terminos devolvieron 404).
- Campos: obligatorios `name` y `email`; tambien `phone`, `org`, `urls`, `comments`, CV (solo `multipart/form-data`) y `consent.marketing` y `consent.store`; la API no expone preguntas propias. Misma fuente [OF].
- CV: parsea Word, PDF, RTF, WordPerfect, HTML y ODF; no extrae informacion de imagenes. https://help.lever.co/hc/en-us/articles/20087345054749 [OF, resumen]. Sugiere comprobar que el texto se puede seleccionar con el cursor. https://lever-old.zendesk.com/hc/en-us/articles/360056337151 [OF]
- Rechazo automatico: Lever afirma que las preguntas eliminatorias las configuran reclutadores y gestores. https://www.lever.co/blog/applicant-tracking-system-myths-debunked [OF, blog corporativo con interes comercial]

### Ashby

- Envio: formulario hospedado por Ashby o formulario propio de la empresa que envia a `applicationForm.submit`. https://developers.ashbyhq.com/docs/creating-a-custom-careers-page [OF]
- Endpoint: `POST https://api.ashbyhq.com/applicationForm.submit`, "Requires the candidatesWrite permission". https://developers.ashbyhq.com/reference/applicationformsubmit [OF]. Las claves las gestiona un Admin de Ashby en la app. https://developers.ashbyhq.com/docs/authentication [OF]. Un candidato no tiene clave [inferencia].
- Captcha y limites: la documentacion de la API no los menciona; la respuesta puede traer `blocked: true` si se superan los limites de solicitudes que configura la empresa. https://developers.ashbyhq.com/docs/creating-a-custom-careers-page [OF]
- Condiciones: no mencionan scraping ni bots; prohiben eludir o desactivar caracteristicas de seguridad (5.1(f)) y sobrecargar el servicio. https://www.ashbyhq.com/terms [OF]. Estan redactados para clientes del servicio.
- Campos: esquema exacto [sin fuente] (parte no leida); los ejemplos muestran un nombre obligatorio y `submittedValues`.
- CV: texto completo y autorrelleno con un maximo de 16 MB; acepta .txt y .md en campos de archivo. https://docs.ashbyhq.com/application-forms [OF, resumen]. Auto-rechazo al enviar, configurado por la empresa sobre preguntas del formulario. https://docs.ashbyhq.com/auto-reject-applications [OF, resumen]

### Workable

- Envio: existe API de creacion de candidato para empresas, con la que pueden montar un formulario propio. https://workable.readme.io/reference/job-candidates-create [OF]. El flujo del formulario hospedado: [sin fuente].
- Endpoint: `POST` de creacion de candidato en un empleo, con token Bearer de scope `w_candidates`; sin acceso anonimo. Misma fuente [OF]. Que el token lo genere la cuenta de la empresa es [inferencia].
- Captcha y limites: [sin fuente].
- Condiciones: https://workable.com/terms no contiene clausula explicita sobre bots o scraping; las mas cercanas (4.5.4 y 5.1.1(c)) se refieren a clientes y reclutadores. [OF]. Los terminos del job board son otro documento y no se confirmaron.
- Campos: nombre y email obligatorios; CV (pdf, doc, docx, rtf), carta opcional y respuestas a preguntas propias. https://workable.readme.io/reference/job-candidates-create [OF]
- Rechazo automatico: descalificacion automatica con preguntas Si/No personalizadas; el candidato no recibe aviso de la descalificacion. https://help.workable.com/hc/en-us/articles/115012238688 [OF]

### Recruitee

- Envio: la Careers Site API permite aplicar a una oferta con un formulario propio de la empresa. https://docs.recruitee.com/reference/offersoffer_idcandidates [OF]
- Endpoint: `offers/{offer_id}/candidates` ("Apply for the job offer (create candidate)"). La especificacion OpenAPI declara `"security": []`, es decir, sin autenticacion [inferencia a partir de la spec]; la creacion dispara un correo de confirmacion. Misma fuente. El endpoint de candidatos de la API principal si exige token personal. https://docs.recruitee.com/reference/candidates-post [OF]
- Captcha y limites: no aparecen en la pagina del endpoint; fuera de ahi [sin fuente]. Si es realmente anonimo en la practica: no verificado.
- Condiciones: https://recruitee.com/terms y https://tellent.com/terms; la clausula sobre acceso automatizado [sin fuente] (no se pudo leer).
- Campos: por defecto name, phone, email y cv; en la spec solo `name` y `email` son obligatorios; el CV va como `candidate[cv]` o `remote_cv_url`; preguntas de cribado. RGPD y diversidad no se mencionan. https://docs.recruitee.com/reference/offersoffer_idcandidates [OF]
- Rechazo automatico: preguntas eliminatorias con motivo de descarte elegido por la empresa. https://support.recruitee.com/articles/6108676 [OF]

### Personio

- Envio: Recruiting API `POST /v1/recruiting/applications`, pensada para el backend de la empresa. https://developer.personio.de/v1.0/reference/post_v1-recruiting-applications [OF]
- Endpoint: exige Bearer mas cabecera `X-Company-ID`; el token se genera en Ajustes > API > Access Data de la cuenta de la empresa; la documentacion recomienda llamarlo desde backend para no exponer el token. https://developer.personio.de/docs/getting-started-with-the-personio-api [OF]. El feed XML solo publica ofertas, no recibe candidaturas (misma fuente).
- Captcha y limites: responde 429 al superar el limite, sin cifras (misma primera fuente). Captcha: [sin fuente].
- Condiciones: https://personio.com/terms/ y https://personio.com/gtc no recogen scraping ni bots [OF]; los terminos de las paginas de empleo publicas: [sin fuente].
- Campos: obligatorios `first_name`, `last_name`, `email` y `job_position_id`; opcionales mensaje, ficheros y atributos (nacimiento, genero, telefono, disponibilidad, expectativas salariales, campos propios). RGPD: no se menciona. https://developer.personio.de/v1.0/reference/post_v1-recruiting-applications [OF]
- CV: hasta 20 MB por documento y 64 MB por envio; parseo con Textkernel como subcontratista. https://developer.personio.de/docs/getting-started-with-the-personio-api y https://support.personio.de/hc/en-us/articles/360010193018 [OF]
- Rechazo automatico: el cribado automatico rechaza si las respuestas no cumplen criterios; es reversible y deja la etiqueta auto-disqualified. https://support.personio.de/hc/en-us/articles/28017305502493-Set-up-automated-screening [OF]

### Workday

- Envio: formulario hospedado en el career site. La cuenta de candidato depende de cada empresa: existe el ajuste "Require Candidate Home Account"; tambien se puede enviar un CV como prospect sin aplicar. https://doc.workday.com/admin-guide/en-us/human-capital-management/recruiting/career-sites/ddo1548786792678.html [OF]. Si se puede aplicar a una oferta concreta sin cuenta: no verificado (el manual de formacion se contradice).
- Endpoint publico de envio para candidatos: [sin fuente]; no se encontro ninguno.
- Captcha y verificacion: existe el ajuste "Enable Candidate Verification Email" (misma pagina) sin detallar su comportamiento; captcha [sin fuente].
- Condiciones: https://workday.com/en-us/legal/site-terms.html; la prohibicion de "data mining, robots or similar data gathering or extraction methods" solo se vio en un agregador secundario [VEND]; la version japonesa de los terminos prohibe ademas ignorar robots.txt y eludir restricciones de acceso. https://www.workday.com/ja-jp/legal/site-terms.html [OF]. Terminos de los portales de cada cliente: [sin fuente].
- Campos y CV: procesa DOC, DOCX, HTM, HTML, PDF, RTF y TXT (documentacion de prospectos y candidatos). https://doc.workday.com/admin-guide/en-us/human-capital-management/recruiting/candidates/set-up-prospects-and-candidates/hdc1552497830785.html [OF]. El parseo rellena "My Information" y el candidato lo revisa: solo una guia de terceros (https://www.tealhq.com/post/workday-resume) [VEND]. Campos de contacto, carta, RGPD y diversidad: configurables, [sin fuente].
- Rechazo automatico: reglas de condicion que avanzan o rechazan al aplicar, dependientes de cuestionarios; motivos de rechazo como dispositions. https://doc.workday.com/admin-guide/en-us/human-capital-management/recruiting/candidates/prospect-and-candidate-management/fiz1660939646169.html [OF, resumen]

### SAP SuccessFactors

- Envio: "Apply Now" lleva a un inicio de sesion; sin cuenta se pasa por "Create an Account"; casillas de privacidad y marketing configurables. https://learning.sap.com/courses/sap-successfactors-recruiting-candidate-experience-administration/describing-career-site-builder [OF]. Aplicar sin cuenta: [sin fuente].
- Endpoint: la API OData de `JobApplication` se controla con permisos RBP y autenticacion OAuth 2.0, pensada para integraciones con credenciales. https://userapps.support.sap.com/sap/support/knowledge/en/3370154 [OF, resumen]. No hay endpoint abierto a candidatos [sin fuente que lo afirme; no se encontro].
- Captcha y limites: [sin fuente].
- Condiciones: los Terms of Use for SAP Websites (revision de febrero de 2026) prohiben, segun el resumen del buscador, la extraccion automatizada, falsear el user agent y saltarse limites de tasa. https://www.sap.com/about/legal/terms-of-use.html [OF, resumen]
- Campos y CV: perfil de candidato, revision y envio; parseo de CV y formatos: [sin fuente].
- Rechazo automatico: las preguntas de preseleccion pueden descalificar; el texto libre no. https://userapps.support.sap.com/sap/support/knowledge/en/2204476 [OF, resumen]

## Portales de las empresas semilla

Identificado desde los enlaces de las paginas corporativas publicas. En ningun caso se llego a ver el flujo de solicitud: si exige cuenta, queda como no verificado.

| Empresa | ATS o portal | URL | Notas |
|---|---|---|---|
| Airbus | Workday | https://ag.wd3.myworkdayjobs.com/en-US/Airbus | Todos los enlaces de busqueda de airbus.com/en/careers apuntan aqui. La pagina oficial de FAQ indica que hay que crear una cuenta de candidato antes de enviar (https://www.airbus.com/en/careers/careers-faqs) [OF]; no nombra Workday. El portal se pinta con JavaScript y no se pudo ver el formulario. |
| BBVA | Workday | https://bbva.wd3.myworkdayjobs.com/BBVA | Enlaces de bbva.com/es/empleo/. El destino de "Deja tu CV" (acortador) no se vio. Con conector (#125): slug `bbva.wd3/BBVA`, endpoint `POST https://bbva.wd3.myworkdayjobs.com/wday/cxs/bbva/BBVA/jobs` (578 ofertas el 2026-12-19). Su `robots.txt` permite `/BBVA/` y veta `/BBVA_Turkey/`. |
| Santander | Workday | https://santander.wd3.myworkdayjobs.com/es/SantanderCareers | Enlace de santander.com/es/trabaja-con-nosotros. Contenido por JavaScript. |
| Kyndryl | Avature | https://kyndryl.avature.net/en_US/careersmarketplace/SearchJobs | Todos los enlaces de kyndryl.com/es/es/careers apuntan aqui. Avature no esta entre los ATS detectados; muestra "Login" y una Talent Community. Sin conector (#125): su `robots.txt` permite `/careersmarketplace`, pero no hay API JSON documentada y no se implementa un conector de Avature aqui (issue aparte si interesa). |
| Mapfre | SuccessFactors (Recruiting Marketing) | https://jobs.mapfre.com | Portal vigente de Mapfre: https://www.mapfre.com/talento/. Con conector (#228): slug `jobs.mapfre.com` (host), lee `/sitemap.xml` y las paginas `/job/<slug>/<id>/`. Sin API publica. Su `robots.txt` permite `/search/` y `/job/` y veta `/services/`, `/talentcommunity/` y `/applybutton/` (no se piden). |
| Indra | SuccessFactors (Recruiting Marketing) | https://careers.indragroup.com | Con conector (#228): slug `careers.indragroup.com` (host), mismo modelo que Mapfre: `/sitemap.xml` y paginas `/job/<slug>/<id>/`, sin API publica. Su `robots.txt` permite `/search/` y `/job/` y veta `/services/`, `/talentcommunity/` y `/applybutton/` (no se piden). |
| T-Systems | SmartRecruiters | https://careers.smartrecruiters.com/T-SystemsIberia | Conector `smartrecruiters` (#227) con la API publica https://api.smartrecruiters.com/v1/companies/T-SystemsIberia/postings. Fijado en `config/perfil.yaml`. |
| Semidynamics | Teamtailor | https://careers.semidynamics.com/jobs | Conector `teamtailor` (#241): slug `careers.semidynamics.com` (host), lee el feed publico `/jobs.rss` (sin autenticacion, descripcion incluida, sin pedir el detalle). Su `robots.txt` veta `/app/`, `/messages/`, `/messenger/`, `/facebook/tab/` y `/jobs/internal/`, no `/jobs.rss`; declara `Content-Signal: search=yes, ai-train=no` (uso solo de lectura personal, sin republicar). Fijado en `config/perfil.yaml`. |
| Verisk | Oracle HCM (Recruiting Cloud) | https://fa-ewmy-saasfaprod1.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/jobs | Conector `oraclehcm` (#239): slug `<host>/<siteNumber>` (`fa-ewmy-saasfaprod1.fa.ocs.oraclecloud.com/CX_1`), lista con `/hcmRestApi/resources/latest/recruitingCEJobRequisitions` (finder `findReqs`, `limit=200`, paginado por `offset`) y pide el detalle con `recruitingCEJobRequisitionDetails` (finder `ById`). API publica que usa la propia pagina, sin login ni clave; sin `robots.txt` (404). Fijado en `config/perfil.yaml`. |
| Akamai | Oracle HCM (Recruiting Cloud) | https://fa-extu-saasfaprod1.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/jobs | Mismo conector `oraclehcm` (#239), slug `fa-extu-saasfaprod1.fa.ocs.oraclecloud.com/CX_1`. Segundo portal que prueba que el conector es reutilizable: cada empresa nueva con Oracle HCM es solo una semilla con su host y su `siteNumber`. |
| Campos de Granada | Factorial | https://camposdegranada.factorial.es | Conector `factorial` (#240): slug `camposdegranada` (subdominio de `factorial.es`). Sin API ni JSON-LD: lee la portada (`<li class='job-offer-item'>` con `data-job-postings-url`) y cada pagina `/job_posting/<titulo>-<id>` (ficha con contrato, jornada, sueldo, modalidad, ciudad y equipo, mas el texto). Su `robots.txt` es `User-agent: * Allow: /`. OGA.ai (`oga`) y FMIT (`fmit`) usan la misma plantilla y el conector las leeria sin cambios, pero no se siembran: no se ha confirmado que sean empresas de producto y no consultoras. |
| Trevenque | propio, sin ATS externo visible | https://www.trevenque.es/quienes-somos/trabaja-con-nosotros/ | Formulario de CV en la propia pagina; campos no vistos. #125: sin enlaces a ningun ATS; su `robots.txt` solo veta `/wp-admin/`, pero no hay un listado de ofertas estructurado que leer. Falta confirmar que es la empresa de Granada. Sin conector. |

Alternativa para Kyndryl y Trevenque (#125): el agente explorador (ADR-0005) con su hook de la regla 9, o esperar a un conector de Avature (Kyndryl). Mapfre e Indra usan SuccessFactors y tienen conector `successfactors` (#228); T-Systems usa SmartRecruiters y tiene conector `smartrecruiters` (#227). Hasta que la siembra o el propietario les fijen ATS, `/empresas` las muestra como aprobadas sin conector. Las empresas viven en la base de datos y la siembra no modifica filas existentes con ATS ya fijado: para que BBVA recoja ofertas, el propietario debe fijar en su fila `ats = workday`, `ats_slug = bbva.wd3/BBVA` y `url_empleo = https://bbva.wd3.myworkdayjobs.com/BBVA`.

Consecuencia: tres de las ocho semillas (Airbus, BBVA, Santander) usan Workday, que es el ATS con peor encaje para automatizar (cuenta de candidato probable, terminos que prohiben robots, sin API para candidatos). Esto cambia el orden: el mayor numero de semillas cae en la via (c).

## Tres vias para ofertas por formulario

| | (a) Autorrelleno asistido | (b) Envio automatico con navegador | (c) Solo preparar los datos |
|---|---|---|---|
| Que hace | Rellena en el navegador del propietario y se detiene; el propietario revisa y pulsa enviar | Rellena y envia sin intervencion | Genera una ficha con los datos, el CV adecuado y respuestas sugeridas; el propietario copia |
| Captcha y verificacion | El propietario los resuelve el mismo, a la vista; no se eluden | Choca con el captcha o el codigo por correo: o falla, o habria que saltarselo (prohibido) | No aplica |
| Terminos de uso | Menor riesgo: la accion final es humana; aun asi hay que releer los terminos de cada ATS (segun lo leido, Workday, SAP y el acuerdo de usuarios de My Greenhouse prohiben el acceso automatizado; son fuentes parciales, ver fichas) | Contrario a los terminos citados arriba; riesgo de bloqueo de IP o cuenta | Sin riesgo |
| Bloqueo de cuenta | Bajo, pero posible si la sesion parece automatizada | Alto | Ninguno |
| Imagen ante el reclutador | Controlada: el propietario ve todo antes de enviar | Alta exposicion: errores o envios duplicados sin revision | Controlada |
| Datos mal rellenados | Mitigado por la revision; riesgo en campos de diversidad y consentimientos, que nunca deben marcarse solos | Sin red de seguridad | Mitigado |
| Esfuerzo y fragilidad | Medio-alto: un adaptador por ATS, se rompe si cambia el formulario | Alto | Bajo |

Decision propuesta: se descarta (b). Se implementa (c) primero por ser barata y util en todos los portales, y (a) solo para formularios hospedados sin cuenta de candidato, con las condiciones de uso releidas por ATS. Los consentimientos RGPD y las preguntas de diversidad las responde siempre el propietario.

## Como procesan el CV los ATS

- Parseo y almacenamiento: Greenhouse y Lever extraen campos del CV y, si el parseo falla, una persona introduce los datos a mano (fuentes de las fichas). Personio parsea con Textkernel; en Workday solo consta la lista de formatos que procesa.
- Formatos: PDF y DOCX constan como aceptados en Greenhouse, Lever, Workable, Personio y Workday; en Ashby, Recruitee y SuccessFactors no hay fuente de los formatos de CV. Un PDF escaneado o una imagen no se lee (Greenhouse, Lever).
- Que se rompe: Greenhouse enumera como causas de fallo graficos, fotos o word art, tablas, cabeceras y pies, diseno en columnas, datos de contacto en cabecera, pie o cuadro de texto, letras separadas por espacios, empresas sin sufijo legal, titulos abreviados y datos de ejemplo. https://support.greenhouse.io/hc/en-us/articles/200989175-Unsuccessful-resume-parse [OF]. Las guias universitarias coinciden: una columna, sin tablas ni cuadros de texto, contactos en el cuerpo. https://capd.mit.edu/resources/make-your-resume-ats-friendly/ , https://www.scu.edu/careercenter/toolkit/job-scan-common-ats-resume-formatting-mistakes/ [INST]. Iconos y fuentes raras: solo hay afirmaciones de vendedores; no hay prueba seria, asi que se evitan por prudencia, no por evidencia.
- Filtros automaticos reales: son reglas que configura la empresa, sobre todo preguntas eliminatorias (Greenhouse, Workable, Recruitee, Personio, Ashby, SuccessFactors y Workday lo documentan; ver fichas). No hay fuente seria de que el ATS descarte por defecto la mayoria de CV por formato. La cifra "75 % de CV rechazados por el ATS" circula sin fuente verificable y no se usa.
- Revision humana: Lever sostiene que el ATS no toma las decisiones importantes y que la IA puede ayudar a preseleccionar pero no decidir (https://www.lever.co/blog/applicant-tracking-system-myths-debunked) [OF, interes comercial].
- Lo que si esta estudiado: el estudio "Hidden Workers: Untapped Talent" (Harvard Business School y Accenture, 2021) es una encuesta a directivos y trabajadores en EE. UU., Reino Unido y Alemania; concluye que los filtros que configuran las empresas excluyen a candidatos cualificados, no mide el comportamiento del software. https://hbswk.hbs.edu/item/how-to-tap-the-talent-automated-hr-platforms-miss [ACAD, cifras vistas solo en resumenes: no se citan]. Un estudio de Enhancv con 25 reclutadores concluye que casi ninguno rechaza por formato; muestra pequena y autor con interes comercial [PRENSA sobre VEND], se anota solo como indicio.
- Foto y formato en Espana: la foto no es obligatoria por ley y es practica extendida; la AEPD tiene resolucion sobre una convocatoria que exigia foto de carnet (no leida completa) y una nota sobre IA en el analisis de CV. https://www.aepd.es/documento/ai-00321-2023.pdf [INST, no verificado]. Longitud tipica en Espana y vigencia de Europass: [sin fuente]. Prevalecen las instrucciones de cada oferta.
- Sin fuente seria: efecto de las palabras clave en el ranking, formatos de Ashby y Workable, politica de ranking por IA de Greenhouse, Workday y Ashby.

## Propuesta de CV

Se redacta a partir de `config/perfil.yaml` y no se inventa experiencia. El CV real del propietario se queda fuera de git.

### Reglas de maquetacion compatibles con ATS

1. Una columna, de arriba abajo; sin tablas, cuadros de texto ni graficos de habilidades.
2. Texto real seleccionable, PDF generado desde un procesador de texto (o DOCX si la oferta lo pide); menos de 2,5 MB; nunca imagen ni escaneado. Comprobacion: seleccionar con el cursor y pegar como texto plano.
3. Contacto en el cuerpo del documento, no en cabecera ni pie.
4. Secciones estandar con nombre convencional: Resumen, Experiencia, Formacion, Habilidades, Idiomas, Certificaciones.
5. Fechas con un unico formato; titulos completos; empresas con su nombre legal completo.
6. Fuente estandar, vinetas simples, sin iconos ni emoji.
7. Palabras clave tomadas del texto real de la oferta, solo si es verdad.
8. Foto: opcional; sin ella no hay perdida documentada en ATS.

### Idiomas y variantes

- Dos versiones base: espanol e ingles (ingles B2 declarado en el perfil; revisar el nivel que se afirma en el CV en ingles).
- Variantes por tipo de puesto, sin cambiar el enfoque profesional: DevOps y plataforma, cloud, redes y seguridad. Cambian el resumen de tres lineas, el orden de los logros y la seccion de habilidades destacadas; el resto es identico.
- Contenido disponible en el perfil: Ingenieria Informatica (UGR); seis meses de practicas con backend Java y Spring Boot, portal de ciclo de vida y aprovisionamiento de POCs de Snowflake y dbt con Terraform, y despliegues CI/CD; redes avanzadas; Docker, Kubernetes (aprendiendo), Linux, Proxmox, Python y TypeScript; preparacion de AWS Solutions Architect. Todo lo que no conste ahi lo aporta el propietario.

### CV base unico o variantes: recomendacion

Un unico CV base por idioma, con pequenas variaciones solo en el resumen y el orden de los logros, y como mucho tres variantes por tipo de puesto (DevOps y plataforma, cloud, redes y seguridad) que no cambian el enfoque profesional. Razones:
- La preocupacion del propietario es valida: un CV reenfocado (por ejemplo a IA) que contradiga GitHub y el portfolio, que dicen DevOps, genera una incoherencia que un reclutador puede ver con facilidad [inferencia]. El CV, GitHub y el portfolio cuentan la misma historia.
- Un CV por candidatura multiplica el trabajo y el riesgo de afirmar de mas, y no esta respaldado por evidencia de que mejore el paso por el ATS (el filtro real son las preguntas eliminatorias, no el texto del CV).
- Los ambitos "IA y agentes" y "Datos" son neutros en el perfil y no justifican variante propia; si aparecen, entran como un logro mas.

### Revision del CV actual: pendiente del propietario

El criterio de revisar el CV actual no se puede cumplir aqui: el CV real esta fuera del repositorio y no se ha aportado. Se propone este procedimiento, que el propietario lanza en local con su CV y que no deja datos personales en git:
1. El propietario pasa el CV a un agente que actue como especialista en seleccion de personal con esta rubrica: claridad; logros medibles (solo cifras reales); orden; longitud; palabras clave reales del puesto (extraidas de ofertas de `config/perfil.yaml`, no inventadas); errores de forma (fechas, coherencia, ortografia); y la lista de reglas de maquetacion de arriba.
2. El informe devuelve cambios propuestos, sin reescribir de golpe ni inventar experiencia; el propietario decide cuales aplica.
3. El informe se guarda fuera del repositorio. En git solo puede quedar la estructura y la rubrica.

## Recomendacion final y orden de implementacion

1. Hecho (#52): `docs/decisiones/ADR-0004-envio-de-candidaturas.md` fija el envio por correo uno a uno con aprobacion en Telegram y sus limites. Las vias por formulario (a), (b) y (c) de este documento no estan cubiertas por ese ADR: la eleccion de (a) y (c) necesitaria su propio ADR antes de implementarse.
2. CV base en espanol e ingles con las reglas de maquetacion, mas la revision con el agente de seleccion (propietario, fuera de git).
3. Via (c) transversal: ficha de candidatura por oferta con los datos de contacto, el CV adecuado y respuestas sugeridas, en la web interna (#14), con el registro de estado ya existente.
4. #53 y #54: envio por correo solo para ofertas que publican un correo de candidatura, con aprobacion en Telegram.
5. Via (a) para formularios hospedados sin cuenta, un ATS por issue y en este orden tentativo de menor a mayor friccion [inferencia, el captcha de varios esta sin fuente]: Lever, Ashby, Recruitee, Workable, Personio, Greenhouse (captcha invisible y codigo por correo). Antes de cada uno, releer sus condiciones de uso y las de la empresa.
6. Workday, SuccessFactors y Avature: via (c) solamente, hasta comprobar con el propietario si acepta el riesgo de la cuenta de candidato y los terminos; el mayor numero de semillas (Airbus, BBVA, Santander) esta aqui.
7. Pendiente de verificar antes de implementar: Mapfre, Indra y Trevenque; si Recruitee es de verdad anonimo; condiciones de Lever y de los portales hospedados.

Issues de seguimiento propuestas (se crean tras el merge con `issue-create`): ficha de candidatura por oferta (via c); adaptador de autorrelleno asistido, un ATS por issue; verificacion de los portales de Mapfre, Indra y Trevenque; conector del portal de Kyndryl (Avature) si interesa vigilarlo.
