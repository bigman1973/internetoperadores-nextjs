# Área 3 + registro Área 4: imputaciones y plazas pendientes, 02/12/2026

Encargo y ampliaciones de Víctor para el comité: implementación exclusivamente en staging. No autoriza publicación ni migración en Production, cambios de perfiles, escritura ISP, envío corporativo ni creación de usuarios/sesiones. Claude toma las capturas autenticadas con la sesión existente de Víctor tras READY.

La nueva configuración está en Rentabilidad → Reglas de imputación. Su coste por persona sólo se consulta mediante API privada de SUPER_ADMIN activo, sin Actuar como. Nómina exacta del mes o coste manual de planificación; porcentajes GGCC leídos, no aceptados del cliente. Los informes contienen únicamente bolsas, imputaciones por cliente y márgenes derivados, nunca salarios/configuración nominal. Los pesos suman 100 y la externalización queda fuera de la bolsa. Las versiones conservan vigencia mensual y descriptores de cambio, sin valores salariales en la auditoría.

El módulo Draxton (grupo) muestra Comisión comercial como subtotal de costes proveedor, con adicional cero. La identidad fiscal y cobertura REAL no se infieren del nombre genérico ni del importe. Las plazas N1/N2/N3 son planes sin empleado, append-only, con SIMULAR antes de GUARDAR. Su coste de puesto al 100% se aplica una sola vez por dedicación. Un coste desconocido permanece null/PENDIENTE; no cambia costes reales ni asignaciones.

El registry incorpora /api/admin/rentabilidad/imputaciones, /plazas y /draxton-comision bajo Rentabilidad, sin ampliar ACL ni aplicar perfiles. Sólo los dos POST de configuración están en la allowlist exacta del sandbox de staging. El bloqueo global readonly y las guardas posteriores permanecen intactos. La autenticación vuelve a comprobar al superadmin principal activo en el servidor y dentro de cada transacción.

La migración 20261202_121300_area3_imputaciones_privadas crea exclusivamente tabla, índices, función y trigger privados. No altera el CHECK ni las filas de rentabilidad_versiones. El nuevo namespace rentabilidad_versiones_privadas admite sólo imputacionesConfigPrivado y draxtonVacancy, exige actor SA vivo y versión consecutiva, bloquea UPDATE/DELETE y exige usuario/base io_staging_finanzas. No se ejecuta por build y no tiene excepción en el check de áreas. El ensayo transaccional con rollback conserva huellas y recuentos de fuentes, snapshots, contratos y asignaciones existentes.

El libro completo de ISP continúa pendiente de líneas/periodos; las simulaciones se identifican FUENTE_ACTUAL_299. El escenario después de personal no sustituye la contribución anterior y conserva pendiente cuando faltan datos. Los escenarios de módulo contratado/proyección GGCC no se rotulan coste REAL de un mes histórico.

La migración preexistente 20261202_area3_easy_auto_ventana_20261125 permanece intacta en staging por decisión anterior del usuario. El check global de migraciones la rechaza léxicamente; no se ha eliminado, renombrado ni creado excepción. Cualquier publicación futura a main necesita su circuito de candidata y check completo; esta entrega no habilita Production.

## Cierre de implementación y pruebas

Campo de coste vacío utiliza la nómina exacta del mes de Área 5. Una edición manual explícita SA pasa a ser override de planificación desde su vigencia incluso si existe nómina, identificado MANUAL/ESTIMADO, sin modificarla. No se crea automáticamente un override copiando un valor de Área 5.

La API de comisión reconstruye únicamente month/aggregates/rows y disponibilidad no personal con publicDraxtonCommissionDto. La acreditación de inclusión exige pieza documental canónica única en snapshot; las representaciones del mismo documento no acreditan costes diferentes sin línea/periodo/contrato inequívocos. Se conserva additionalCost=0. El trigger BEFORE TRUNCATE complementa los triggers por fila. Los cuatro hallazgos focales quedan corregidos y probados.

Ensayo final SQL 12:31 CET: SHA256 2d2ad70a98a3b49eb1f96f600010832f3b5d25328a3b3e5d0146e8fa54a5f309, rollback completo, guardas UPDATE/DELETE/TRUNCATE/versión/actor/kind verificadas. Aplicación del mismo SQL sólo staging 12:32 CET; filas y CHECK anteriores idénticos. El build no aplica migraciones.

Plaza Pol PCB26-00799 guardada a las 12:35 CET mediante SIMULAR/GUARDAR nativos: id da6472e8-0b63-436f-b7ef-1de3675a110d, versión 1, N1/100%/PENDING desde 2026-12. Coste de puesto de referencia ESTIMADO editable SA. Replay idempotente, una versión y sin nuevas personas ni cambios de asignación. No se ha guardado una configuración personal por el ejecutor: corresponde a la revisión del panel.

Pruebas: núcleo/API/integración y regresiones económicas, comisión, test:area4, seis regresiones de carreras/denegación en el componente real y siete interacciones visuales locales ficticias. TSC global mantiene 48 diagnósticos preexistentes y cero en archivos propios. test:areas global no se declara verde: conserva la migración antigua rechazada y faltan requisitos productivos en el entorno local. No se toca el arnés ni se añaden excepciones. Capturas locales 1360/400 no equivalen a aceptación autenticada de staging.
