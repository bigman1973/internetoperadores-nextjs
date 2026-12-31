# Historial documental M7

Fecha: 24/12/2026. Rama documental: `docs/manual-corporativo-m7-20261224`. Base de revisión: staging `20ec8c09d97877f6327f75a09c16adddf1ebc28e`.

| Desarrollo documental completado | Resultado |
|---|---|
| Manual corporativo de web y panel | Borrador v0.9 en Markdown, PDF y Word editable: dirección, sistemas, arquitectura, uso, permisos, operación, seguridad y hoja de ruta. |
| Guía de incorporación del programador | Requisitos y versiones reales, arranque aislado, comandos, deuda de QA, cambios de página/API/permiso y checklist del primer día. Catálogo `.env.example` documental con nombres vacíos. |
| Inventarios y evidencias de continuidad | Rutas App Router, modelos/tablas/SQL, crons y nombres de configuración; capturas reales recortadas sin identidades ni cifras, fuentes fijadas a SHA y configuración externa de lectura. |

La preparación documental está completada. El manual es un borrador pendiente de revisión y aprobación, no una publicación funcional. M1–M6 siguen como encargos en curso en el corte del manual.

## Registro en `desarrollo_historial`

Pendiente tras integración en staging. El workflow `update-historial.yml` solo se dispara con push a staging; esta rama documental no lo ejecuta. Usa `STAGING_DATABASE_URL`, comprueba el destino y no hace fallback a producción en ese flujo. Un workflow con éxito puede haber omitido la inserción si falta el secreto.

El operador autorizado debe verificar el destino aislado y registrar los desarrollos que no recoja la acción. Comprobar título, fecha, tipo documental y referencia del commit/PR antes de deduplicar. No registrar como publicado ni ejecutado en producción. M7 no modifica datos de negocio ni conecta a Railway para forzar la inserción.

## Verificaciones

Instalación congelada: PASS. Inventario A4: 11/11 PASS. Infraestructura básica: 7/7 PASS. Batería conjunta infraestructura: 8/9 PASS. Lint y tipos: FAIL heredados, documentados. Build: PASS con PostgreSQL local desechable y marcador de IA no funcional. No se acredita QA global ni aceptación de integraciones live.

Los archivos modificados se limitan a `docs/manual/`; no se alteran código de aplicación, variables, Azure, usuarios, DNS o producción.
