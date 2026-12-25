# M3 · Estado del panel y avisos del día

## Promoción selectiva

La referencia funcional es M3 de staging, commit `566c238161f27dd158033c8ddc35ea0f532a1fbb`, cerrado el 24/12/2026. La promoción selectiva se reancla a main `1fc6a28a8bcab3e5a02c71558cf622b02a131866`, publicado por M5 a las 00:55 del 25/12/2026 y verificado mediante fetch y referencia remota. WEB abrió el turno 2 de M3 a las 00:57. No se utiliza b5 como base final ni se acredita aquí una publicación M3, una visita real o un historial de producción todavía pendientes.

La preparación incorpora 23 archivos propios y tres comunes: el punto de montaje en `app/admin/page.tsx`, el import y spread en `lib/area4/section-registry.ts`, y las comprobaciones causales en `scripts/test-area4-registry-unified.ts`. No traslada los siete archivos comunes de staging, sus motores financieros, sus puentes ni la optimización SSR posterior de M2. Conserva autenticación, decisiones de entrada, datos y desarrollos de otras áreas de main.

## Función y protección

La pantalla `/admin/estado-panel` y la API exclusivamente GET `/api/admin/estado-panel` son para el propietario Superadmin vivo, sin Actuar como. La autorización se comprueba antes de leer datos. No se crean usuarios, roles ni permisos. La puerta propia mantiene preview/staging y permite production/main con destino ausente o production, sin añadir ni activar variables.

El resumen se incorpora a «Necesita tu decisión» y «Avisos» del Dashboard de Víctor únicamente con las cinco condiciones: entorno permitido, propietario vivo, Superadmin, sin actuación y sin vista de otra persona. Su GET se difiere hasta después del primer render y la API vuelve a autorizar al propietario. Se mantienen las decisiones nativas anteriores de main: denegación, redirección y ProductionHome, antes del lector del Dashboard. El contenido original se conserva si el monitor falla o tarda demasiado.

**Solo lectura: no ejecuta sincronizaciones ni envía correos todavía.** No llama a ISP, Graph ni a ejecutores de procesos; no modifica documentos ni datos de negocio y no añade servicios programados. El envío de correo queda para otra fase con autorización de Víctor. Textos en español normal, sin jerga.

## Fuentes de los seis procesos

| Proceso | Fuente consultada | Límite real |
| --- | --- | --- |
| Lectura ISP independiente | No hay registro global de ejecución | Ámbar «Sin datos», sin fecha ni contador inventados. |
| Importación diaria ISP | `rentabilidad_ejecuciones`, proceso `ISP_DAILY` | Último resultado registrado; no se confunde con otro proceso financiero. |
| Lector de confirming | No hay registro completo de ejecución | Los documentos existentes no prueban cuándo se ejecutó el lector. |
| Sincronización de nóminas | No hay recibo global persistido | No se consultan documentos ni importes personales para inferir una ejecución. |
| Lector de facturas OneDrive | `finance_sync_jobs_p2`, fuente `ONEDRIVE` | Última ejecución que llegó a empezar; una petición sin iniciar no oculta su resultado. |
| Cierre de mes | `rentabilidad_ejecuciones`, proceso `MONTHLY_CLOSE` | Cierre de Rentabilidad, no el cierre manual de gastos de personal. |

La última ejecución se elige sin filtrar por éxito. Una ejecución correcta antigua conserva su resultado, pero pierde el verde. Para procesos diarios, más de treinta horas da ámbar y más de cincuenta y cuatro, rojo. El cierre comprueba el mes exigible desde el día 5 de Madrid. Los fallos de consulta se distinguen de los fallos de ejecución; los errores visibles se traducen con un diccionario cerrado, sin mensajes de conexión, trazas ni secretos.

Los lectores de ISP diario y cierre usan `assertRentabilidadReadIdentity`, la guardia de lectura ya existente en main, antes de la comprobación financiera posterior y de cualquier SELECT. Se conservan las consultas, sus límites, sus resultados y los semáforos. La comprobación de entorno e identidad sigue siendo la nativa; M3 no activa su autorización de lectura en producción ni modifica variables.

## Cinco grupos de avisos

| Aviso | Criterio | Información pendiente |
| --- | --- | --- |
| Proveedor recurrente sin factura del mes | Facturas positivas validadas de los dos meses anteriores, agrupadas por CIF normalizado, sin factura validada del mes actual | Es una inferencia; no acredita periodicidad pactada, deuda ni integridad de la importación. |
| Facturado a otro cliente | «Sin datos fiables» cuando no existe una relación comprobada | Falta un vínculo general factura–contrato–cliente; no se comparan nombres ni se aproximan titulares. |
| Cobro esperado no llegado | Vencimiento explícito pasado, cobertura bancaria hasta hoy y saldo pendiente del lector nativo de Conciliar | Sin cobertura completa o atribución bancaria vigente, el total queda desconocido. |
| Recibo devuelto | Devolución documental negativa vigente y saldo abierto del cálculo nativo | Respeta recobros y reversiones; registros antiguos sin atribución actual impiden afirmar un total completo. |
| Confirming pendiente | Última versión documental sin comprobante confirmado vigente, o documento que requiere revisión | Es una alerta de revisión documental; no se infiere deuda ni cobro desde una fecha vacía. |

Se reutilizan las guardias y los lectores nativos de Finanzas y Conciliar. El importe cobrado editable no es autoridad. Las fuentes se consultan en transacciones de lectura con instantánea estable y fallan de forma independiente. Una lista incompleta no se cuenta como población completa. El detalle muestra hasta veinte casos y explica el resumen; los casos comprobados con total desconocido se conservan como mínimo «≥ N», no se ocultan bajo un cero.

Cada lectura tiene un plazo de respuesta de ocho segundos; las transacciones de avisos, seis segundos y medio. No equivalen a cancelar físicamente toda consulta SQL: Prisma 5 no ofrece AbortSignal para estas consultas. El cliente del Dashboard conserva su contenido, no usa caché para este GET y tiene su propio límite y cancelación de la petición.

## Verificación de la preparación local

El 24/12/2026 a las 23:20:53 se aplicaron exactamente las cuatro propuestas autorizadas por WEB a las 23:19 y revisadas en su alcance correspondiente por Área 4. Los doce archivos afectados coincidieron con sus hashes posteriores. El índice real no cambió; la lista acumulada contiene 26 archivos. Retirar los dos literales M3 del registro recupera main b5 completo byte a byte. La fixture comprimida canónica 0b9, SHA `af58f9661fe0ec728fa404770865d41d3b72b40f179964c522fb55bdabe2a3d5`, y su contenido original permanecen exactos, sin regeneración ni cambio de baseline. El inventario nativo de main está intacto.

A las 23:21 pasaron 76/76 pruebas propias, sin omisiones, en entorno aislado y con datos sintéticos. Cubren página y API reales con entradas/salidas sustituidas explícitamente, autorización anterior a lectura, entornos permitidos y denegados, identidad viva, errores seguros, GET diferido, cinco condiciones del resumen y precedencia de denegación, redirección y ProductionHome de main. También cubren calendarios, semáforos, fuentes incompletas, pagos, devoluciones y versiones de confirming. Pasaron 9/9 pruebas del inventario nativo de main; no se atribuyen las doce pruebas del inventario distinto de staging.

La primera ejecución conjunta de registro y menú dio 20 pruebas correctas y cuatro fallidas. Una era causal nueva de M3: el menú histórico tiene 27 entradas frente a las 26 anteriores. El mini-parche adicional de doce líneas exige una sola URL exacta `/admin/estado-panel` y retira únicamente esa entrada antes de conservar el 26 original. Área 4 cerró su revisión literal a las 23:26 y WEB ratificó su aplicación local exacta a las 23:27. Se aplicó una sola vez a las 23:28:33, con hashes anterior/posterior y reversión completa acreditados. A las 23:28:34 pasó el único caso completo de proyecciones: 1/1 correcto, sin omisiones ni fallos, incluidos los asserts posteriores que la primera ejecución no alcanzó. No se repitieron las 76 pruebas propias ni las nueve de inventario. Los recibos externos conservan ambos resultados por separado; la primera ejecución sigue siendo 20 correctas y cuatro fallidas.

Los otros tres fallos del menú son una entrada adicional `/empleado/nominas` en las matrices y callbacks, y una visita a «Mis gastos» durante actuación. Su firma coincide con la comunicada por M5, pero no se ha ejecutado aquí una reproducción propia de main sin M3. No se reparan para poner las pruebas en verde ni se afirma que los bucles posteriores al fallo se hayan recorrido. No hay PASS global, visita real a producción, medición HTTP, Safari o tiempo de carga acreditados por estas pruebas locales.

## Cierre del candidato final sobre Main M5

Área 4 cerró la revisión literal del reanclaje a las 01:05:18 del 25/12/2026. WEB recibió las 88 líneas completas a las 01:09:17 y ratificó su aplicación exacta a las 01:25:14. Se aplicaron una sola vez los ocho bloques en los tres archivos comunes a las 01:26:38, sobre main remoto y local `1fc6a28a8bcab3e5a02c71558cf622b02a131866`. Los tres hashes posteriores coinciden con la propuesta `066e73d02d419aac163f3d3bd4fe09233f8fc1034de33adc39d85ab17044ec06`.

Retirar en memoria únicamente las inserciones M3 devuelve los tres archivos completos de Main M5 byte a byte. No es una retirada ejecutada ni un cambio de producción. El registro conserva el import y spread de Renovaciones; las comprobaciones retiran sólo M3 antes de los filtros anteriores de M5 y de los valores 80, 42 y 26. El nuevo enlace de Estado del panel se añade después de Renovaciones. Los veinte archivos del desarrollo M5 permanecen íntegros: dieciocho no compartidos conservan sus hashes y los dos compartidos conservan todos sus bytes anteriores mediante la comprobación de reversión completa.

A las 01:27 pasó la integración compartida realmente afectada: 19/19 pruebas, cero fallos, cancelaciones u omisiones, con entorno vacío y sin credenciales. Incluye las comprobaciones de sección, fila derivada, inventario físico, menús, enlaces nuevos, bucles y negativas. No se ejecutó de nuevo el menú ordered ni se repitieron las 76 pruebas propias por trámite. Los resultados anteriores 20 correctas y cuatro fallidas, el caso separado 1/1 y sus límites siguen conservados; no se suman para afirmar un resultado global.

El candidato contiene exactamente 23 archivos propios y tres comunes, con índice sin preparar y raíz staging 566 intacta. Los otros veintidós archivos propios y la fixture canónica conservan sus hashes; sólo esta documentación se actualiza antes de cerrar el candidato. El nuevo build FINAL se ejecuta después de este cierre sobre una copia exacta, con PostgreSQL local vacío y lectura protegida. Sus recibos externos identifican el árbol, la lista completa, las fechas y el resultado real; no se reutiliza el build PREP ni se cambia esta documentación después del build para atribuir un resultado a otro árbol.

## Condiciones antes de publicar

M5 ha terminado y el turno 2 está abierto. La publicación M3 requiere todavía la copia fresca asignada a A4, su ACK completo sin diferencias y los checks de la PR normal. Se conservan todos los veinte archivos M5, incluidos Renovaciones, sus fixtures, el menú y sus filtros. Cada hunk común que cambie de verdad se remite a A4 y WEB para revisión literal antes de aplicarlo. No se reutiliza el dump, la instantánea, la restauración ni el ACK de M5.

El build PREP sobre b5 terminó correctamente a las 23:46 del 24/12, con sus 26 archivos y árbol pre/post idénticos, 202 páginas y validación de tipos omitida por la configuración nativa. Ese resultado queda conservado, pero no sustituye el nuevo `pnpm build` FINAL del candidato reanclado a M5. Las pruebas realmente afectadas, esta documentación quieta, la lista real y sus hashes y árbol deben corresponder al nuevo candidato exacto; las pruebas verdes anteriores no se repiten por trámite. El build utiliza sólo PostgreSQL local vacío y valores sintéticos no operativos, nunca datos ni credenciales reales. Sus recibos externos registran fechas y resultado. La copia fresca se restaura aparte, sólo en PG17 temporal aislado, con identidad y lectura protegida, sin tocar las bases residentes ni utilizarla como DB del build.

Después se requiere una PR normal, checks del SHA exacto, READY de www y visita legítima de solo lectura con la sesión normal. El historial de producción se remite a A4 sólo después de esos gates y de comprobar una omisión actual. A4 es el único writer, deduplica por SHA y título y verifica en una conexión de lectura separada. M3 no ejecuta SQL ni reutiliza el recibo de staging.

## Qué comprobar tras READY de producción

1. Con Víctor, abrir Estado del panel y revisar las seis tarjetas. «Sin datos» no debe aparecer en verde ni con una fecha inventada.
2. Contrastar ISP diario, OneDrive y cierre con sus registros de origen. Una ejecución correcta antigua debe avisar del retraso.
3. Abrir los cinco grupos y leer qué información falta; no debe aparecer cero como total completo cuando la fuente no está comprobada.
4. Volver al Dashboard y comprobar el resumen privado sin sustituir el contenido original.
5. Comprobar una vista por persona y Actuar como: no deben recibir el resumen. La API directa debe denegar a quien no sea el propietario vivo.
6. Actualizar la pantalla: no debe iniciarse una sincronización ni enviarse un correo.

## Retirada prevista

Revertir exclusivamente el futuro merge o squash de M3 mediante una PR normal, con checks y nuevo READY de www, para recuperar M5 `1fc6a28a8bcab3e5a02c71558cf622b02a131866` y su referencia de despliegue `dpl_DYdx8CUx12wKT5x2FY3u7xciHLcQ`. No hacer force push, revertir otros módulos ni sobrescribir sus archivos. M3 no requiere migraciones ni restauración automática de datos de negocio.
