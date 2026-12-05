# Rentabilidad · orden de Víctor 05/12/2026 16:41 CET

## Autoridad vigente

Esta orden sustituye el plan anterior de reparto de Zoom. **Zoom y las licencias anuales no se mensualizan:** cada venta y cada coste se reconoce en el mes de su propia factura. Westelco 2026/741 y 2026/739 corresponden a noviembre. Se retira el escenario por vigencia del plan de ejecución; los recibos anteriores se conservan como evidencia histórica, no como una propuesta vigente. Las fechas reales fiscales, de transferencia y cobro no se alteran. La alarma de vencimiento de licencias se anota para más adelante: **no se implementa ni programa ahora**.

Actualizar primero la foto de staging con la referencia actual de Production: noviembre **63.208,97 €** de ingreso y diciembre al corte. No se repiten cargas ni cambios ya aceptados en Production. La comparación se hace sobre una misma base/versiones y distingue foto de referencia de cualquier nueva simulación.

Con las **93 líneas reales de las quince INST mayores** ya obtenidas por GET, cruzar material con líneas de compras presentes en el panel. Evidencias: descripción/referencia no genérica, cantidad, fecha anterior cercana e importe neto acreditado. Presentar confianza y propuestas en la selección manual, con resultado por instalación: ingreso, coste propuesto, porcentaje cubierto y margen de material condicionado. No convertir ausencia en cero, no usar precio de venta como coste, no interpretar universalmente importe_remesar como base ni duplicar compras compartidas/costes futuros ISP. La nueva propuesta no modifica costes confirmados ni el margen consolidado. Se preservan Simular, Guardar, parciales e historial.

## Publicación autorizada: exclusivamente rendimiento

Víctor da «ADELANTE» **sólo al resumen rápido de Rentabilidad**, sin cambiar cifras y con paridad exacta. No autoriza publicar el nuevo matcher de material, propuestas, reglas financieras, cambios de licencias, imports ISP, perfiles o funciones pendientes de otras áreas.

La candidata se prepara desde main aceptado `d22a4b4988475767c088d284a90c53acad95d8e2`, no por merge general de staging. Sólo se trasladan proyección pública, persistencia/validez de cache, lectura rápida con ACL viva y carga diferida de vistas del informe actual. Contratado y las restricciones de solo lectura de Production permanecen intactos. Los importes, signos, etiquetas de estimación, exclusiones de margen, subgrupos y acumulados deben coincidir exactamente con la ruta actual de Production.

No se aplica una nueva política financiera en la candidata de rendimiento. En particular, la orden de no repartir licencias no justifica cambiar silenciosamente el coste legacy de /739 en una publicación cuyo criterio es paridad exacta. El refresco de Stage se contrasta primero con la foto aceptada; cualquier cambio económico posterior queda fuera de este PR.

Protocolo: copia nueva íntegra con checksum y restauración local comprobada, build limpio con dependencias propias de main y sin upgrades, PR normal y `areas/publicacion` verde, migraciones sólo de cache expresamente revisadas (nunca `migrate deploy` global), seed cache-only bajo identidad exacta y paridad, READY del SHA exacto y alias, humo anónimo sin 5xx. Ante fallo nuevo se para; rollback reservado a fallos del despliegue. El humo y medida autenticados los realizan Claude/Víctor con su sesión existente; no se crean usuarios, sesiones ni capturas falsas.

## Punto de retorno fijado antes de actuar

Vercel consultado el 05/12/2026 a las 16:42 CET: `www.internetoperadores.com` sirve **`dpl_7Butc2HoFahnpkwpnrFVcCmCXPqN`**, READY Production en `sfo1`, main `d22a4b4988475767c088d284a90c53acad95d8e2`. Éste es el despliegue de rollback de esta tanda, no un despliegue anterior.

No se modifican secretos, variables, nginx, VPS, scheduler, automatizaciones, barreras ISP/Prisma, correos, Brevo ni Azure. Las únicas escrituras autorizadas en Production son las indispensables de estructura/cache de rendimiento e historial de desarrollos; las fuentes financieras y la publicación analítica aceptada permanecen intactas.

## Evidencia

Los resultados de actualización, pilotos, builds, copia, PR, migración y despliegue se registrarán tras su ejecución real. Este documento acredita alcance y decisiones, no anticipa una publicación completada ni un tiempo HTTP medido.

## Piloto de material ejecutado · 16:54 CET

Cruce determinista offline de las 93 líneas ISP ya guardadas con la captura nativa Stage READ ONLY de las 16:46:57 CET: 937 compras y 4.315 ventas; quince INST por 45.794,36 € de base. Sin nuevas llamadas ISP ni escrituras. Se obtienen seis pares candidatos en cinco instalaciones, todos con confianza BAJA y bloqueos visibles; cero confirmaciones, cero costes reconocidos. Las alternativas e inventario compartido no se suman.

- INST26/114: dos alternativas de la misma Galaxy TAB A11, 119,24 € cada una; copia/estado/calidad pendientes. No se suman como dos tablets.
- INST26/128: ThinkCentre, 3.298,35 € orientativos por cinco unidades; compra cinco días posterior y stock rival con /123.
- INST26/126: USW-16-POE, 275,36 €; compra dos días posterior.
- INST26/123: ThinkCentre, 659,67 € por unidad; generación distinta, paquete sin desglosar y compra treinta días posterior.
- INST26/129: Galaxy S26 Ultra, 1.057,02 €; pendiente de validación y naturaleza de la compra.

Las otras diez INST carecen de correspondencia acreditable en este corpus. El coste propuesto acreditable, cobertura y margen siguen pendientes, nunca cero. Los importes individuales orientativos permanecen visibles incluso en candidatos bloqueados. La cobertura técnica de propuestas es fracción media de cantidades por línea material, no coste/ingreso ni ponderación fiscal. El margen condicionado sólo se calcula si todas las líneas de material están cubiertas y no quedan líneas desconocidas; no acredita margen final del trabajo.

La UI cruza las líneas bajo demanda con las compras ya leídas y amplía el catálogo al buscar/paginar. Seleccionar una propuesta sólo añade un borrador explícito; siguen siendo obligatorios Simular y Confirmar/Guardar nativos. Parciales, reservas globales, historial, CAS y guardas se conservan. No se implementa confirmación automática. El ejecutor offline se denomina `scripts/rentabilidad-material-propuestas-pilot-offline.ts`, requiere tres argumentos y queda fuera del glob de tests sin argumentos.

Pruebas focalizadas del agente: 90/90 core/UI/ISP/matcher, 23/23 store y 9/9 grupos API; tipos focalizados limpios. Build exacto, despliegue y revisión con sesión pendientes del padre en este punto. El corpus aún tiene el libro Stage anterior sin INST26/140: este resultado no certifica por sí mismo el refresco Stage→Production.

## Paridad de presentación Stage · 17:16 CET

La revisión detectó que el transporte rápido Stage omitía `label/costLabel`, mientras el de Production los conserva. Se activa la misma proyección pública con presentación en Stage, sin cambiar cálculo, importes, estados, nulabilidad ni campos privados. Se amplían las pruebas: etiquetas y costes exactos en los cinco bloques y total, con corpus real anual; 9/9 PASS sin skips. Esta corrección es sólo Stage y no cambia la candidata mínima Production ya ensayada. La paridad final se contrastará con doce meses completos obtenidos del lector nativo Production en READ ONLY, no sólo con cinco cortes ni sólo con totales.
