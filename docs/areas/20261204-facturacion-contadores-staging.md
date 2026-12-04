# 04/12/2026 · Facturación incompleta · corrección de contadores SOLO STAGING

## Orden y frontera de autorización

Víctor pide diagnóstico urgente de noviembre/diciembre por el puente ISP de sólo lectura y puesta al día de staging; antes de cualquier escritura de facturación Production exige comunicar causa y plan. Causa y censo comunicados; autorización separada de Production solicitada y aún pendiente al preparar este cambio. El adelante del balance horario no autoriza esta corrección ni la carga Production.

No se ejecuta el diario de Rentabilidad, ningún reintento de esa automatización, ningún worker/ingesta Production ni ISP manda. No se alteran scheduler.env, credenciales, variables, permisos, usuarios, sesiones, M365/Azure, Brevo o correos. ISP sólo se consulta por GET. Este cambio de código no incorpora facturas por sí solo.

## Causa y corrección mínima

El último ISP Production terminó FAILED/PROCESSING el 04/12 a 01:25:06 UTC (02:25:06 Madrid), con `ISP_ORIGEN_NO_EDITABLE`, 325 elementos y cero procesados. El inventario está completo: 4.315 registros fuente, menor que 5.000; 1.021 en ámbito, 696 omitidos sin cambio y 325 elementos persistidos. No es un corte del inventario.

`counters()` de `lib/finanzas/sync-jobs/prisma-repository.ts` tenía un comentario `--` dentro del template SQL. El tokenizador real devuelve null ante comentarios y la guarda ISP rechaza la operación. Eso revierte la confirmación del elemento y bloquea también el cierre vacío. Se mueve exclusivamente ese comentario fuera del SQL a TypeScript, manteniendo la sentencia y sus parámetros, sin relajar la guarda ni ampliar permisos raw.

El contador es compartido con **OneDrive**, que presenta el mismo fallo. La corrección elimina ese bloqueo compartido, pero no cambia inventario, OCR, identidad, cobros ni permisos, y no lanza su ingesta. Un eventual despliegue Production debe explicitar este efecto sobre los ciclos ya configurados.

La BD no conserva stack/callsite. El mecanismo está reproducido con el código real; no se afirma disponer de una traza runtime de ese punto concreto.

## Rotulación del estado

La función pura `syncText` de Facturación ya no presenta un intento FAILED, COMPLETED_WITH_ERRORS, en curso, en espera, cancelado o desconocido como «ISP sincronizado». Distingue «último intento fallido» y dice que ese intento no acredita la última sincronización correcta. Sólo COMPLETED permite la etiqueta de éxito. No se inventa una fecha de último éxito ni se modifican cálculos bancarios.

## Censo al corte y propuesta separada

Production: noviembre 340 / 62.888,80 base / 12.528,29 IVA / 75.417,09 total; diciembre 0. ISP fresco por el puente: noviembre 346 / 63.208,97 / 12.587,98 / 75.796,95; diciembre 318 / 27.098,66 / 5.354,63 / 32.453,29. Faltan en Production exactamente 324 documentos: seis INST26/141–146 y 318 de diciembre. Las doce DRAX26/109–120 ya existen y no se repiten.

INST26/140 existe con iguales número, serie, fecha, importes y FK, pero distinta identidad nominal/fiscal frente a fuente. Debe persistir REVISAR sin sobrescritura automática ni duplicado. Se preservan todas las series, abonos firmados e IVA cero; `advanced.id` no se usa como ID de factura. No se suman las representaciones `facturas` y `facturas_emitidas`.

Staging tiene un censo distinto (321 noviembre / 0 diciembre); no debe usarse el lote de 324 de Production como si completara staging. Su lote exige cotejo propio por ID y backup verificado previo; este cambio no afirma que esa carga se haya ejecutado.

## Evidencia de pruebas

- Nueva batería `test-finance-sync-counters-isp-guard.ts`: **15/15 PASS** con repositorio, singleton/middleware y tokenizador/guarda reales en VM offline. ISP y OneDrive; defecto histórico, atomicidad, REVISAR terminal, cierre vacío, recuperación explícita e idempotencia. Sin autoreplay ni escritura real.
- Suites P2 ISP, OneDrive, delta, scope e inventory-error: **49/49 PASS**; protección ISP/Prisma: **228 checks PASS**.
- `test-facturacion-ui.ts`: **14/14 PASS**, incluida nueva regresión de la etiqueta fallida/incompleta.
- Ensayo adicional con **PostgreSQL real en clon local existente**, usuario técnico y BD `io_staging_finanzas`, socket local exclusivamente: dos rechazos del SQL histórico (ISP/OneDrive), tres ejecuciones del SQL corregido, dos inventarios vacíos y conservación de contadores del trabajo con 337 elementos. Singleton y middleware reales, rollback completo; jobs originales iguales y cero fixtures persistidos. Ninguna conexión remota, usuario de aplicación o sesión creados.

No se presenta el ensayo SQL local como prueba del ciclo completo/concurrencia PostgreSQL del worker; esos casos tienen regresiones sintéticas, no una ejecución Production.

Hay fallos previos fuera del adaptador modificado, documentados y no disimulados: mocks legacy de `test-finance-isp-legacy-sync.ts` y `test-finance-isp-november.ts` sin contexto de escritura ISP; y `test-finance-sync-errors-cancel.ts` busca una forma SQL COALESCE ausente también en HEAD sin cambios. Las suites nuevas no eluden la protección para hacerlos pasar. Otros templates SQL comentados detectados fuera de P2 quedan para revisión separada, sin afirmar impacto runtime ni modificarlos.

Antes del push se exige build limpio de este árbol exacto, dependencias propias y baterías locales de áreas. El recibo de despliegue recogerá resultados efectivos, SHA y READY; no se publica Production ni se declara puesta al día con un mero build.
