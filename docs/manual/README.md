# Manual corporativo M7 · Internet Operadores

Borrador completo v0.9, 24 de diciembre de 2026. Destinatario prioritario: el programador que se incorpora; también dirección, responsables de área y usuarios autorizados. Referencia corporativa: Guía de Conectividad Empresarial 2026.

## Lectura

- [Manual en Markdown](manual-corporativo-m7.md): fuente editable del contenido.
- [PDF corporativo](manual-corporativo-m7.pdf): versión maquetada con índice y paginación.
- [Word editable](manual-corporativo-m7.docx): mismo contenido con índice actualizable y campos de página. La paginación puede variar entre versiones de Word/LibreOffice; actualizar campos tras editar.
- [Verificación de la entrega](verificacion-m7.md) e [historial documental](historial-m7.md).

El manual incluye diez capítulos: dirección; mapa y configuración de sistemas; guía del primer día; arquitectura; uso de los siete grupos; usuarios y permisos; operación; seguridad/RGPD; estado y hoja de ruta; anexos con inventarios completos.

## Entorno documental

`.env.example` contiene 275 nombres con asignaciones vacías. Es un catálogo documental, no una configuración funcional. **No copiarlo íntegramente como `.env`**: distinguir requisitos runtime, nombres automáticos del host, CI, herramientas y compatibilidad histórica; seleccionar solo los necesarios según la guía del programador. Nunca introducir valores reales en esta carpeta ni en un PR.

Las capturas de `assets/` se han recortado para mostrar navegación y barreras sin identidades ni cifras de negocio. Los diagramas resumen el sistema; los capítulos técnicos precisan los límites y excepciones.

## Alcance y revisión

Corte de código: staging `20ec8c09d97877f6327f75a09c16adddf1ebc28e`. Corte de producción observado: main `e538a0a10f3dcfb4e7fca8bd17489140d82e0071`. Las fuentes del manual están fijadas a SHA cuando corresponde. M1–M6 se documentan como encargos en curso al corte, no como entregas aceptadas.

Rama documental nacida de staging y PR hacia staging. Esta entrega solo añade `docs/manual/`; no modifica código, variables, Azure, usuarios, DNS o producción. No fusiona ni promueve staging a main. Una eventual Preview automática de Vercel no cambia los aliases de producción o staging.

La aprobación del manual corresponde a Claude y Dirección. Los puntos sin evidencia se marcan **por confirmar**. Build local PASS no equivale a QA global: lint y tipos fallan en el código heredado, y algunas pruebas de infraestructura no pasan.

El registro efectivo en `desarrollo_historial` queda pendiente de un operador autorizado en la base aislada tras integración; el workflow solo escucha push a staging y no esta rama documental. No se ha escrito en Railway para completar M7.
