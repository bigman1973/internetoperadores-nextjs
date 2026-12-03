# Rentabilidad y Actuaciones · candidata Production 03/12/2026

## Autorización y alcance

Víctor autoriza el plan de Rentabilidad y amplía Actuaciones con el Excel el 03/12 a las 11:24/11:32 CET. A las 16:24 CET autoriza resolver las dependencias externas del build, con idénticas versiones/configuración, repetir validaciones y publicar sólo si pasan. Excepción puntual para rama `release/prod-rentabilidad-actuaciones-20261203` desde main `eaf668a04a4b3cba73cb24d302cc7f468c15e7c0`, PR normal, check `areas/publicacion` verde; sin merge completo de staging ni bypass de protección.

Incluye reglas/bolsa Área 5, consolidado IO/Draxton con Internet en el grupo, comisión de 5.450 €/mes incluida una vez y declarada por Víctor, Proyectos separados, referencia de doce cabeceras noviembre y lectores SELECT privados/públicos. Rentabilidad Production sigue sólo lectura: configuración, simulación por POST, recálculo y cierres permanecen cerrados. Costes individuales exclusivamente SUPER_ADMIN principal activo, nunca informes generales.

Actuaciones incluye página/API, cálculo y exportación cliente sin costes/kilómetros/nómina privados; tarifa 51,66 €/h + desplazamiento fijo 47,37 €, kilómetros no facturados, actualizaciones 106,52 €/h real. Carga nativa cerrada al XLSX SHA-256 `9b08696f88792e52bbcf3f0fc526d4e4346e3df5fdbfa5e0728c3ebd6547513d`, sólo «Facturar Draxton» y «Actuaciones mensuales Aleja». Sólo 2026 pendiente; histórico informativo. Ajuste conjunto autorizado −0,01 €, parking pendiente justificante, Fonolleres declarado por Víctor aparte.

Fuera: libro completo ISP como fuente general, vista granular nueva, plazas, clasificación de doce empresas, botón informe Draxton un clic, cambios de perfiles/usuarios/sesiones, Azure/M365, correos, Brevo, escrituras ISP y sincronizaciones. No variables nuevas ni cambios de variables.

## Staging acreditado

SHA `88a32bb904fc229e6f540d693956609d77c6dda0`. Carga ya realizada: 33 líneas, 9 enlaces existentes y 3 ejecuciones nuevas; subtotal 10.714,58 €, Fonolleres 5.845,00 € aparte. Replay cero escrituras y 25 fuentes protegidas intactas. Historial staging 1063–1065, sin duplicar.

Build limpio con dependencias propias dentro del worktree, lock congelado y sin cambiar ningún archivo/version/configuración: exit 0, fuentes estables, terminado 15:29:09 UTC. El recibo fallido anterior se conserva. Push staging y Vercel READY `dpl_BJ3cjipT9DHvN9dP6TXM4QtexRC4`, alias staging, SHA exacto. No significa publicación Production.

## Ensayos de la candidata

Actuaciones/legacy 166 checks/grupos sintéticos; import-store nueve checks efectivos. Nativo Rentabilidad 17/17. Regresión Rentabilidad 163/163, incluyendo el nuevo doble transaccional que exige RepeatableRead/60000 y SET READ ONLY primero: no se modifica código funcional para hacer pasar tests. Área 4 registry 51/51, UI seis roles, surface 9/9. CI local 17/17 suites, migrationGate true; `localOnly:true/publishAllowed:false`: nunca sustituye el check real del PR ni evidencia API autenticada.

Se conservan los primeros fallos de infraestructura: precondiciones de entorno vacías y doble sin transacción; IPC de TSX bloqueado por aislamiento. No se convierten en resultados verdes retrospectivos. TSC global previo mantiene errores ajenos; no se declara verde global. El build conserva su configuración existente.

Ensayo PostgreSQL local restaurado: prepare RR READ ONLY; una Serializable para config+envelope Rent y 35 eventos Act, COMMIT sólo local; replay cero. Production tiene doce actualizaciones 2026/85 h: doce enlaces, cero nuevas ejecuciones, nunca IDs de propuestas staging. Subtotal 1.071.458 céntimos. Inyección de fallo durante escritura y después de ambos componentes demuestra rollback atómico.

Ensayo de compensación tras commit local: prepare RR READ ONLY; una Serializable con envelope/fotos anteriores y 34 eventos Act (33 líneas informativas + recibo cancelado); pendiente cero y replay cero. Fotos anteriores octubre v11 y noviembre v9 y referencia desactivada exactas. Las 250 tablas originales y función readonly antigua idénticas. No se cambian/desactivan triggers existentes.

**Límites explícitos de compensación append-only:** no había configuración ni tarifa previa. Se conservan las reglas aprobadas en versión neutral y la tarifa como historial auditado; no se restaura su ausencia ni el antiguo GET de configuración pendiente. Sí se restauran exactamente las fotos/referencias anteriores y se anula el pendiente del lote. No se borra ninguna fuente ni ejecución. Si cambiaron fuentes o cabezas, el compensador rechaza antes de escribir; no se reimporta después de compensar automáticamente.

## Copia y vuelta atrás

Current Production revalidado 16:26 CET: `dpl_DPpCKCvRfdAFSVCNj4UTpfY7vNFK`, main `eaf668a04a4b3cba73cb24d302cc7f468c15e7c0`, READY. Volver a comprobar inmediatamente antes de merge. Sólo se usa vuelta atrás ante fallo de migración/build/despliegue/humo, no diferencias informativas entre bases.

Copia nueva `20261203rentabilidadactuacionespre16`: snapshot readonly 15:27:43 UTC, restauración verificada terminada 15:31:19 UTC; 250 tablas/315.742 filas, 100.602.731 bytes, SHA-256 `e5aa0a583021c303e63adbb4a9a851e02a6ef5af1dcc996813161c91233fb32d`, cero diferencias. Las 250 huellas coinciden con la copia de la mañana. Se revalida frescura justo antes de aplicar.

SQL whitelist aditivo específico Production, sin migrate deploy general ni db push:

| Migración | SHA-256 |
|---|---|
| 20261203_120000_area3_draxton_actuaciones_production | 663921d2ed574ffb1ea52010927044917248e21e8a682786fed88fb73e88dbd0 |
| 20261203_121000_area3_rentabilidad_publicacion_production | 6de293891595eb1ddf6f218cc05c81779110abd8656c6740644161447d6d17d7 |
| 20261203_122000_area3_imputaciones_production | e579756438be95e07d49ae23862d223328e9691f6bc2f6610c48cd98e777d190 |

Sólo namespace de eventos Actuaciones, publicaciones analíticas y configuración privada con costes manuales NULL/Área 5. Las SQL se ensayaron localmente con quince negativos. Ninguna fuente fiscal/CRM/bancos/nómina/contrato/usuario se modifica.

## Contraste económico, no forzar igualdad

| Después de personal, provisional | Staging | Production preparado |
|---|---:|---:|
| Octubre | 11.857,64 € / 18,48 % | 11.900,49 € / 18,55 % |
| Noviembre | 9.476,37 € / 16,17 % | 11.940,99 € / 19,65 % |

Bolsa 8.587,60 € en ambos meses, reparto 50/50. En noviembre Production tiene ingresos Xfera/Hotspot adicionales 2.143,20 € de cuatro registros que el motor ya contempla; no se activa el libro general. Guardias reales asignadas en Production frente a referencia staging explican costes Draxton inferiores 42,85 € octubre y 321,42 € noviembre, devengados por días/redondeo agregado. Las cifras se recalculan desde Production antes de aplicar.

DRAX26/109–120: 31.525,53 € base, 6.220,64 € IVA, 37.746,17 € total. DRAX26/96: Proyectos 4.227,35 € base; coste/margen pendientes, sin enlace documental inventado. Pendientes Otros/IT y Starlink octubre; nunca cierre certificado ni coste definitivo ficticio.

## Estado

Este registro acredita autorización/preparación, no SQL aplicado, datos Production, merge ni READY Production. El recibo final independiente identificará SHA exacto, PR/check, SQL realmente aplicado, manifests/versiones/replay y humo anónimo. Revisión autenticada sólo Víctor/Claude con la sesión existente.
