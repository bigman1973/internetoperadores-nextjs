# Draxton · Excel y publicación autorizados · 03/12/2026

## Orden vigente de Víctor

A las 11:24 CET Víctor adjunta `IO-DRAXTONRRHHExtrasyactuaciones.xlsx`, SHA-256 `9b08696f88792e52bbcf3f0fc526d4e4346e3df5fdbfa5e0728c3ebd6547513d`. Sólo se leen «Facturar Draxton» (nombre real de la hoja solicitada como «Facturar a Draxton») y «Actuaciones mensuales Aleja». Se ignoran el resto de pestañas, incluidos Extras HRLOG y Horas acumuladas personal. Esta orden sustituye la carga anterior desde mayo de 2025 y la selección de HRLOG.

Sólo 2026 se carga como pendiente de facturar. 2023–2025 se conservan como información separada: 148 h 50 min reales, 595 h 20 min equivalentes de contrato (×4), 15.853,73 €. Los valores 148,8 h y 595,3 h son presentación redondeada, nunca la precisión de cálculo. Las cuatro actuaciones de 2025 de la primera hoja se excluyen del pendiente. No se borran los históricos existentes.

Tras la auditoría sólo lectura, a las 11:32 CET Víctor confirma expresamente:

- «JULIO», 8 h, es la ejecución existente del **25/07/2026**: enlazar, no duplicar.
- Redondeo del conjunto con conciliación de céntimos documentada para mantener **10.714,58 €** de subtotal sin IVA.
- Parking: **pendiente de justificante**.
- Contradictorio Fonolleres: **«declarado por Víctor»**, 5.845,00 € aparte.
- Adelante con la carga en staging y después Production, conforme al plan, con backup y rollback antes.

## Facturación y coste privado son dominios distintos

Actuaciones/guardias: 51,66 €/h. Desplazamiento explícito: 47,37 € fijo; los kilómetros NO se facturan a Draxton. Actualizaciones N2 de Alejandro fuera de horario: 4 × 26,63 €/h N1 = 106,52 €/h real. Parking y gastos al coste documentado; el importe conocido sin justificante puede constar en el pendiente declarado, pero no habilita su inclusión en albarán.

El coste interno según tarifa declarada es 18 €/h real y 0,28 €/km, exclusivamente SUPER_ADMIN principal activo. No se multiplica por cuatro, no acredita una nómina real ni modifica Área 5. DTO no-SA, replay, snapshots anidados y documentos cliente nunca contienen tarifas o costes del empleado ni anotaciones de nómina. Los PDF/XLSX cliente tampoco los incluyen al exportar como SA.

## Cuadre y deduplicación

33 líneas candidatas: 17 actuaciones (1.752 minutos), tres desplazamientos, un parking y doce actualizaciones (5.100 minutos). Facturación por conceptos: 1.508,47 € + 142,11 € + 9,80 € + 9.054,20 € = 10.714,58 €. Con Fonolleres declarado: 16.559,58 € + IVA, sin inventar fecha de actuación ni factura de ese contradictorio.

Sumar actuaciones redondeadas individualmente daba 1.508,48 €; el ajuste neto autorizado es −0,01 €. El motor conserva minutos exactos y documenta la asignación determinista de céntimos; líneas, totales y exportaciones deben sumar exactamente. No se fuerza sólo la cifra de cabecera.

Lectura staging 10:26:57 UTC: ocho actualizaciones con fecha completa coinciden por fecha/minutos/N2; la de julio es el noveno vínculo confirmado por Víctor. Las otras tres son 19/09 (8 h), 24/10 (9 h) y 14/11 (6 h). Cualquier nueva ejecución formará parte del manifiesto y del recibo, sin imputaciones automáticas a contratos y sin duplicar las existentes. Las ejecuciones de 25/06 y 27/06 son distintas y se conservan.

La carga debe usar núcleo y persistencia nativos, actor vivo, transacción única, bloqueo, manifiesto/huella, identidad exacta staging y recibo idempotente. Repetición idéntica: cero nuevas escrituras; cambio de fuentes/selección: rechazo antes de aplicar. La tarifa 2026 es una versión nueva acreditada por la instrucción de Víctor, no una extrapolación de la tarifa inicial de diciembre a años anteriores. No se reaplica la migración ya existente de Actuaciones.

## Publicación aprobada

La autorización de las 11:24 y 11:32 amplía el plan `/home/ubuntu/rentabilidad-20261124/20261203-rentabilidad-produccion-plan.md` a **Rentabilidad y Actuaciones facturables**. Quedan fuera la granularidad, captura/activación general del libro completo ISP y clasificación jurídica de las doce empresas; continúan exclusivamente en staging. El botón de informe Draxton con un clic queda pendiente y no se desarrolla ahora.

Candidata selectiva desde main, rama de release y PR normal, sin merge completo de staging ni saltar protecciones. Se preserva Rentabilidad Production readonly; sus POST de configuración, simulación, recálculo y cierre siguen bloqueados. Actuaciones conserva ACL específica y protecciones contra actuaciones externas: no emitir facturas, correos, pagos ni escrituras ISP. No se crean roles, usuarios o sesiones; la revisión autenticada corresponde a Víctor/Claude con la sesión existente. No se crean variables sin comunicarlas previamente.

Current Production comprobado mediante alias www: `dpl_DPpCKCvRfdAFSVCNj4UTpfY7vNFK`, SHA `eaf668a04a4b3cba73cb24d302cc7f468c15e7c0`, READY. Interruptores comprobados por nombre/valor: RENTABILIDAD_ENABLED=1, RENTABILIDAD_PRODUCTION_READ_ONLY=1, FINANCE_EXTERNAL_ACTIONS_DISABLED=1. Este ID es el punto de rollback inicial y se vuelve a comprobar antes de merge.

Backup staging `20261203draxtonstagingpre`: 298 tablas, 93.482.964 bytes, SHA-256 `69d8574d84bc836e0e4797e210b04ff320bee92c74b164721f992f5776b99e23`; restaurado en socket PostgreSQL local aislado, hashes de todas las tablas idénticos, cero diferencias. Source en transacción repeatable-read readonly y mismo snapshot exportado. Backup Production se prepara aparte; no se considera verificado hasta su recibo final.

Antes de publicación: pruebas económicas/privacidad/idempotencia, ensayo en memoria y transaccional, build limpio del SHA exacto, check áreas verde, lista blanca de SQL específico si procede y su ensayo en copia restaurada; rollback de código y datos sin borrar fuentes ni restaurar toda Production para un cambio analítico. Las fuentes Production se contrastan y no se reemplazan por cifras de staging silenciosamente. Historial actualizado al finalizar cada desarrollo.

## Estado de este registro

Registro de autorización y preparación; no constituye recibo de carga, commit, build, READY ni publicación completada. Esos hechos se acreditarán con sus recibos independientes al terminar.

## Avance acreditado · 12:17 CET

Backup Production `20261203rentabilidadactuacionespre`, terminado 10:43:41 UTC: 250 tablas, 315.742 filas, 100.602.731 bytes, SHA-256 `9edbf299a94cffcc8976d3cd3acdf28e67d0598035e985d5056c10a343ce50d6`. Restauración local aislada con cero diferencias; se revalidará su frescura justo antes de publicar.

Ensayo staging real a las 11:00:22 UTC: 33 actuaciones, tres nuevas ejecuciones y tarifa/recibo dentro de transacción; rollback final confirmado y 25 tablas protegidas idénticas. Apply staging terminado 11:09:54 UTC: 33 líneas pendientes, 12 actualizaciones enlazadas —9 existentes y 3 creadas—, tarifa v2 y 35 eventos append-only. Subtotal 1.071.458 céntimos, Fonolleres declarado 584.500 céntimos, total declarado 1.655.958 céntimos. Parking conocido 980 céntimos con justificante NULL y motivo pendiente; cero albaranes. Replay nativo: cero filas, ejecuciones, tarifas o eventos nuevos. Huellas de las 25 tablas protegidas sin cambios.

Pruebas staging integradas económicas, privacidad, store, API, import puro/nativo y exportación/UI completadas. Área 4 staging pasa; el TSC global conserva 48 errores preexistentes ajenos y no se declara verde. Se amplían pruebas negativas de POST/DELETE legacy antes del commit final.

Candidata selectiva desde main `eaf668a0`, rama `release/prod-rentabilidad-actuaciones-20261203`: no incluye plazas ni libro completo ISP. Registro aditivo con una sección Draxton y cinco superficies nuevas; baseline de 427 superficies y 79 identidades conservado. Superficie imputaciones conserva V/E/C/X sin abrir POST Production ni modificar perfiles.

Las tres migraciones nuevas específicas Production son aditivas y no se aplican a staging: Actuaciones, publicación analítica e imputaciones privadas sólo configuración. Pasan el check lexical selectivo (67 migraciones, cero fallos) y se ensayaron exclusivamente en socket PostgreSQL local restaurado, BD local railway, usuario postgres. Production sigue sin SQL ni datos nuevos. El check lexical staging conserva el fallo previo de easy_auto, sin excepción ni modificación del check; esa migración no existe en la candidata selectiva.

Current Production revalidado 12:15 CET: `dpl_DPpCKCvRfdAFSVCNj4UTpfY7vNFK`, SHA main `eaf668a04a4b3cba73cb24d302cc7f468c15e7c0`, READY, aliasError null, www correcto. Los tres interruptores Production relevantes siguen exactamente `1`, sin cambio.

Contraste Production en sólo lectura: noviembre IO ingreso 29.239,62 € frente a 27.096,42 € staging por comisiones Xfera/Hotspot adicionales 2.143,20 €. Guardias semanales registradas en Production explican costes Draxton inferiores 42,85 € octubre y 321,42 € noviembre. Preparación provisional después de personal: octubre 11.900,49 € / 18,55 %; noviembre 11.940,99 € / 19,65 %. Bolsa 8.587,60 €. Las cifras propias Production no se fuerzan a staging. Sin costes individuales en este registro.

Pendientes: cierre del publicador/rollback nativo analítico, ensayo completo local, commit/build/push staging, build/PR/check normal de la candidata y aplicación/publicación Production. Este avance no constituye READY nuevo.
