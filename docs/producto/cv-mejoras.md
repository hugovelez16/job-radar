# CV: mejoras acordadas y estructura

Complementa `docs/producto/ats-y-candidaturas.md` (reglas de maquetacion y recomendacion de CV base con variantes). El CV real del propietario no esta en este repositorio: es publico y el CV lleva datos de contacto. Aqui solo constan los cambios acordados con el propietario el 2026-12-18 y la estructura de las dos versiones. No se inventa experiencia: todo lo que sigue lo ha declarado el propietario.

## Cambios acordados

### Experiencia
- Cargo: "DevOps Engineer (Practicas)". El puesto figura como practicas.
- Fechas: de junio de 2026 a diciembre de 2026. Sin "Actualidad". El resumen profesional deja de hablar en presente de este puesto y lo cuenta en pasado.
- Logros, sin cifras (el propietario no tiene cifras fiables y no se anade ninguna):
  - Modulos de un backend en Java y Spring Boot con arquitectura hexagonal (dominio aislado del framework).
  - Plataforma interna que gestiona con Terraform la infraestructura de Snowflake y de dbt.
  - Participacion en despliegues de aplicaciones con CI/CD.
- Snowflake y dbt constan como tecnologias de la experiencia.

### Habilidades y certificaciones
- AWS, solo con lo hecho de verdad: como practica, gestion de cuentas (Organizations) e IAM Identity Center de la cuenta de gestion de su organizacion; curso de Solutions Architect en preparacion. Los servicios que solo conoce en teoria (Lambda, Aurora y RDS, DynamoDB, API Gateway, ALB, CloudFront, CloudWatch) no constan como experiencia ni como habilidad; como mucho, una linea de formacion en curso.
- Terraform Associate y AWS Solutions Architect Associate: constan como "en preparacion", sin fecha de examen (no hay examen previsto). No se presentan como certificaciones obtenidas.
- Jenkins no se anade: el propietario lo ha visto solo por encima.

### Proyectos
- Los dos SaaS propios describen su flujo de CI/CD: dos entornos (rama `develop` a preproduccion, rama `main` a produccion), construccion y publicacion de la imagen con GitHub Actions, y webhook a Komodo que despliega el stack con compose.
- Homelab: el rol pasa de "Network Architect & SysAdmin" a "Administrador de infraestructura" (en la version inglesa, "Infrastructure Administrator").

### Formacion e idiomas
- Idiomas: Cambridge B2 First, diciembre de 2025.
- Cursos de Cisco de abril de 2026: una sola linea. Los titulos exactos estan pendientes (ver abajo); mientras tanto la linea es generica.
- TFG: fecha prevista de junio de 2027.
- CCNA: se quita del CV (no hay fecha ni examen previsto).

### Titular y enlaces
- Titular enfocado en DevOps y cloud, sin mezclar tres areas. Propuesta: "DevOps Engineer | Cloud e infraestructura" (es) y "DevOps Engineer | Cloud and infrastructure" (en).
- Portfolio, GitHub y LinkedIn como URL completas visibles en el texto, en el cuerpo del documento, para que sobrevivan a la extraccion de texto de un ATS.
- Foto: la version para ATS sale sin foto.

## Estructura de cada version

Maximo 2 paginas, mejor 1: se evalua si cabe en 1 fusionando formacion y recortando experiencia secundaria; el detalle va en el portfolio. Una columna, sin tablas ni iconos, texto seleccionable, secciones estandar (reglas 1 a 8 de `docs/producto/ats-y-candidaturas.md`). Orden:

1. Nombre, titular y enlaces en el cuerpo (contacto en el cuerpo, no en cabecera ni pie).
2. Resumen (tres lineas, en pasado para las practicas).
3. Experiencia: practicas en Civica y, en lineas compactas, la otra experiencia.
4. Proyectos: los dos SaaS y el homelab.
5. Habilidades: DevOps e infraestructura, cloud (AWS), datos (Snowflake, dbt), redes, desarrollo.
6. Formacion: Ingenieria Informatica (UGR) con TFG previsto en junio de 2027; cursos de Cisco en una linea; certificaciones en preparacion.
7. Idiomas.

## Versiones

| Version | Uso | Diferencias |
|---|---|---|
| Espanol | Ofertas en Espana | Texto en espanol; nivel de ingles como "B2 First (Cambridge), diciembre 2025" |
| Ingles | Ofertas remotas fuera de Espana | Mismo contenido y mismo enfoque; "Practicum" o "Internship" para el cargo; nivel de ingles declarado como B2, sin afirmar mas |

Las variantes por tipo de puesto (DevOps y plataforma, cloud, redes y seguridad) cambian solo el resumen y el orden de los logros.

## Coherencia con el portfolio

Se ha leido el clon local del repositorio del portfolio (rama `test/amplify-sin-pdf`) sin modificarlo. Diferencias con lo acordado, que habria que corregir alli en una issue aparte:
- Presenta el puesto de Civica como "DevOps Engineer, Junio 2026 - Actualidad" y el resumen habla en presente.
- El titular mezcla DevOps, redes, infraestructura y desarrollo con IA.
- El rol del homelab es "Network Architect & SysAdmin".
- El nivel de ingles consta como B2 sin el titulo ni el ano.
- No cuenta el backend Java y Spring Boot con arquitectura hexagonal ni el flujo CI/CD de los dos SaaS con dos entornos.

Hasta que se corrija, el CV y el portfolio no coinciden en estos puntos.

## Pendiente del propietario

- Confirmar en el certificado el mes del Cambridge B2 First (de memoria, noviembre o diciembre de 2025).
- Titulos exactos de los dos cursos de Cisco de abril de 2026.
- URL del portfolio, de GitHub y de LinkedIn tal y como deben salir en el CV.
- Revision del CV actual con un agente de seleccion de personal (procedimiento en `docs/producto/ats-y-candidaturas.md`); el informe se guarda fuera del repositorio.
