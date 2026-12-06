# Área 3 · Instalaciones: margen estimado 8 % · 06/12/2026

## Autorización vigente y límites

Víctor autorizó el **06/12/2026 01:58 CET** publicar margen estimado **8 % / coste 92 % de BASE sin IVA**, desde **enero de 2026**, para **Instalaciones Draxton** e **Instalaciones resto de clientes**. Su autorización adicional escrita del **06/12/2026 11:34:06 CET** permite una **tabla nueva append-only exclusiva de Instalaciones**, reglas y BASE cubierta manual, con historial, owner Víctor, CAS/huella e invalidación de caché. Exige prueba en copia restaurada, build limpio, PR normal con checks verdes, caché de doce meses y rollback incluida la reversión de la migración.

Esta segunda orden resuelve el bloqueo real observado a las 02:37 CET: `rentabilidad_versiones_append_only` llama a `rentabilidad_append_only_guard()`, cuyo INSERT rechaza incondicionalmente `RENTABILIDAD_PRODUCTION_READ_ONLY`. No se cambia esa función, el ledger histórico, las guardas ISP ni el interruptor `RENTABILIDAD_PRODUCTION_READ_ONLY=1`. La alternativa anterior de append en el ledger Production se descarta; no se ejecutó.

La diferencia histórica Stage **3.457,71 €** sigue aplazada. No se importan fotos Stage, no se republica la publicación analítica, no se modifican licencias, Mayorista, contratos, personal, fuentes financieras, vínculos de compras, matcher, cobros, bancos, ISP, usuarios, sesiones, Brevo, correos, Azure, variables o scheduler. El humo autenticado lo hace Víctor/Claude con su sesión existente.

## Regla, vigencia y cobertura manual

Motor `2026-12-06.business-blocks-v8-installation-estimates`, diferente del motor del despliegue de retorno. La propuesta no se activa por cargar el formulario: exige **Simular y Guardar**. La vigencia y el historial son versionados; sin regla guardada, el margen permanece pendiente, nunca 0 % ni 8 % implícito.

Se calcula por factura elegible: **coste manual nativo validado + HALF_UP((BASE de venta − BASE cubierta) × 92 %)**. Los acumulados suman los céntimos mensuales, no recalculan un porcentaje sobre un total. Ejemplo sintético: venta BASE 100 €, compra 30 € asignada al 50 % y BASE cubierta acreditada 40 €: coste 15 € + 55,20 € = 70,20 €. Con BASE cubierta completa de 100 €, coste sólo 15 €, sin otro 92 %.

La cobertura de venta no se deduce del coste ni del porcentaje de compra. Exige evidencia de **todos los costes de la parte cubierta**, scope `ALL_COSTS_OF_SALE_SLICE`, BASE positiva y no superior a la venta. «Material completo» no significa «todos los costes del trabajo». Parciales sin BASE/evidencia válida y abonos sin evidencia propia siguen pendientes, con margen null; las ventas excluidas permanecen visibles en ingreso y peso, sin falso beneficio.

La BASE sólo acredita **compras ya vinculadas nativamente**, sin crear compras, ventas o vínculos. Valida el grafo global y reservas competidoras, porcentajes por compra no superiores al 100 %, compra validada, coste positivo, identidad no conflictiva y fecha de compra no posterior a la venta. La huella recoge identidad y asignaciones competidoras relevantes. Un cambio invalida la simulación o la acreditación. Retirar cobertura añade una nueva versión `coverage:null`, conservando el historial.

## Persistencia y seguridad

Production usa exclusivamente `public.rentabilidad_instalaciones_versiones`, claves cerradas `installation-estimates:config:v1` e `inst-native-base:<saleId>`, versiones y source_hash. La tabla arranca vacía, sin trasvase ni seed. Sus guardas son separadas y **ALWAYS**: UPDATE, DELETE y TRUNCATE rechazados incluso sin filas o en modo réplica; INSERT validado por owner, clave/payload y versión contigua. El SHA canónico se revalida por los lectores nativos; no se sustituye por un digest incompatible de `jsonb::text`.

STAGING debe conservar su contrato ya validado de reglas/historial e invalidación; no se traslada ni modifica su historia para publicar Production. No existe fallback Production a reglas o fotos Stage.

Únicas superficies nuevas: `/api/admin/rentabilidad/imputaciones/instalaciones` y `/api/admin/rentabilidad/instalaciones-base`. Owner real **3**, usuario activo de rol primario `SUPER_ADMIN`, sin «Actuar como» ni cabeceras privadas de identidad. POST exige HTTPS, Origin exactamente igual al origen de petición, JSON limitado, DTO cerrado y confirmación C. El cliente no decide actor, compra, vínculo ni permisos.

Lecturas en RepeatableRead **READ ONLY real**. Guardado revalida owner vivo, fuentes, publicación, vigencia y HMAC dentro de Serializable, con FOR SHARE, advisory writer lock y CAS. Comprueba `transaction_read_only=off` real; no falsea metadatos, singleton Prisma, middleware ni ALS. Conserva `IO_PRODUCTION_READ_ONLY` y `FINANCE_DEPLOYMENT_READ_ONLY` como bloqueos generales. Personal sigue sólo consulta en Production. Costes individuales, evidencia BASE y huellas privadas no entran en informes/caché públicos.

## Dos migraciones aditivas e invalidación

1. `20261206_113400_area3_instalaciones_versiones`: tabla y guardas exclusivas de Instalaciones.
2. `20261206_113401_area3_instalaciones_cache_dependency`: dependencia adicional sobre la tabla nueva, reutilizando la función de invalidación existente exacta; **20 triggers ALWAYS**, sin modificar los 19 históricos ni funciones/checks de caché.

Se ejecutan sólo estos dos archivos revisados, en transacción explícita con DSN, identidad y propietarios verificados. **Nunca `prisma migrate deploy` global**. La extensión añade una revisión cache-only para invalidar entradas anteriores; no añade datos financieros ni una regla implícita.

`production-blocks-publication.ts` y **pin18 histórico permanecen intactos**. La caché nueva utiliza pin derivado separado: `sourceHash({schema,engine,historicalSourcePin,installationsSourceHash})`. La huella de Instalaciones incluye todo el historial config/BASE, no sólo el último registro. Preparación y publicación validan ambas huellas, head analítico, revisión y fence; un cambio exige nueva preparación. GET conserva ACL viva, veinte dependencias, revisión y engine, sin escanear fuentes completas en cada hit.

## Copia y baseline frescos

Copia **20261206instalacionesmigpre**, snapshot READ ONLY **11:38:09.995 CET**, verificación final **11:41:05.459 CET**: **103.084.396 bytes**, SHA256 `f5c886d92926882e92ccacb39a95e823084020efd2e5456e87b288ce820604cc`; **255 tablas / 321.078 filas**, restauración local exit 0, hashes íntegros de todas las tablas, **cero diferencias**, cero escrituras fuente y cero migraciones. Sustituye como copia de esta ejecución a la captura anterior de las 02:04, que precedía a actividad nocturna.

Baseline real nuevo, completado a las **11:40 CET** con el código Production aceptado, **12 meses y acumulados exactos**, revisión 1, pin18 `249f2cd91b00f88d65113711f72c6cb2f5ab9b826fdc5570855cd8a397b3fc99`, publicación v2 intacta. Noviembre: ingreso 63.208,97 €, margen antes 17.753,80 €, personal 8.587,60 €, después 9.166,20 €. Agosto: ingreso 171.873,44 €, antes 25.436,44 €, después 16.848,84 €. Ene–nov: ingreso 1.098.874,82 €, antes 332.228,32 €, después 237.764,72 €. Estos son **importes previos**, no resultados nuevos de la regla.

## Retorno y reversión

Production verificada a las **11:37 CET** en main `25803436d7c7d829557dc5fd278c0747533859be`, **`dpl_51bjjLsBvNwgMVrqgLfMvD2pzvPK`**, READY, www alias sin error. Éste es el retorno de esta tanda.

Ante fallo de despliegue: restaurar/quiescer primero el código anterior, que no conoce la tabla nueva ni el engine v8. Exportar y verificar privadamente el historial nuevo antes de cualquier reversión de tabla. Regenerar la caché con código/motor anterior y revisión/pin actuales si se requiere conservar rendimiento. Ejecutar primero `docs/areas/sql/20261206-instalaciones-cache-rollback.sql` y después `docs/areas/sql/20261206-instalaciones-versiones-rollback.sql`, sólo objetos nuevos y sin CASCADE. Preservar fuentes, ledger histórico, publicación analítica y cachés históricos; no restaurar un backup completo encima de Production para deshacer esta extensión.

Verificar después catálogo original, 19 invalidadores históricos, pin18 y definiciones de guardas intactas, nuevo namespace ausente y cifras antiguas. El proceso controlado no hace retry ni rollback automático por diferencias informativas; ante fallo nuevo se detiene y revisa estado/recibos.

## Evidencia de revisión y estado

Las 155/155 pruebas focales de las 02:36, incluidas las dos regresiones UI BASE corregidas, son evidencia histórica; no equivalen a build ni DDL probado. Pruebas finales padre **44/44 PASS**, cero omitidas, y tipos focales PASS después de propagar entorno y reforzar guardas ALWAYS/rollback. Caché y publicación: **9/9 existentes + 11/11 nuevas + 100/100 publicación/lectura/RO PASS**, cero omitidas. Contrato privado de ejecución: **38/38 offline PASS**, sin conectar ni ejecutar fases.

La revisión independiente detectó guardas nuevas no ALWAYS y una fixture de rollback que exigía otra tabla; ambas se corrigieron antes de publicación. Reversión: exportación externa privada íntegra, SHA256, hashes JS y manifiesto/recuento SQL verificados antes de DROP exclusivo, sin crear otra tabla BD. Check de migraciones **70/70 PASS**, sin cambiar su protección ni añadir excepciones destructivas. Versiones de package/lock/schema intactas y cliente Prisma generado sólo en dependencias propias de candidata.

Build limpio v1: compilación exit 0, pero batería ampliada **441 pruebas / 427 PASS / 14 FAIL / cero omitidas**, por lo que se detuvo la publicación sin push ni escrituras Production. Trece fallos corresponden a un entorno de tests offline incoherente: bandera de sandbox Stage con DSN ficticio de puerto 9 y nombre/usuario `dummy`. La guarda `lib/prisma.ts` rechazó correctamente esa combinación y permanece intacta. El ejecutor privado separa ahora la conexión Stage READ ONLY de compilación de una fixture offline de puerto 9 con nombre/usuario aislados `io_staging_finanzas`, sin identidad Production ni conexión real. Desactivar sin más la bandera Stage no satisface los tests legacy de desglose y se descartó. Regresión focal de fixture/desglose/middleware: **26/26 PASS**, cero omitidas. El otro fallo fue el cargador UI, que buscaba componentes reales `.tsx` como `.ts`; ahora resuelve las dos extensiones existentes, sin sustituir componentes ni omitir casos. Regresión UI corregida: **14/14 PASS**, cero omitidas. El build completo v2 aún requiere resultado efectivo.

Ensayo local v1: las dos migraciones exactas se aplicaron a la copia restaurada, hashes previos de **255 tablas exactos**, catálogo nuevo ALWAYS y **paridad de los doce meses sin regla** verificados. Alcanzó previews enero–octubre antes de detenerse por el límite de 15 minutos; **no completó guardado ni rollback**, por lo que no es evidencia de ensayo completo. Se descarta únicamente esa copia temporal para volver a restaurar el dump verificado. El ensayo revisado conserva SQL nativo y RepeatableRead real, evita repetir SELECT idénticos dentro de la misma transacción, exporta microsegundos completos y emite progreso. Ninguna modificación a Production.

Ensayo PostgreSQL de los archivos exactos y su reversión, suite completa, types, build limpio con dependencias propias, checks PR, migraciones Production, guardado nativo único de regla, comparación independiente de doce previews antes del save, doce cachés/hits, READY, humo e historial final **pendientes de sus evidencias efectivas**. No se afirma ninguna escritura Production o publicación nueva en este punto.

## Revisión ISP separada · INST26/140

Consulta directa Production READ ONLY **11:39:12 CET**, trabajo `ec155708-99f1-4802-ba71-d28ad1f4962f`: único elemento `isp-factura:54712`, **INST26/140**, `REVISAR` / `ISP_SOURCE_REQUIRES_REVIEW`. Ambas representaciones locales corresponden a SANTBER; el snapshot del lote no. Nombre y NIF difieren incluso normalizados, y también ID/código de cliente. Número, serie, fecha, base/IVA/total, ID externo y FK explícita sí coinciden. No es un fallo de transporte ni una diferencia de céntimos.

Resolver requiere contrastar factura original y ficha fuente ISP: corregir allí el origen si es erróneo, o revisar una corrección local de identidad explícita, auditada y autorizada si la fuente actual se acredita correcta. No sobrescribir automáticamente, no enlazar por semejanza ni duplicar la factura. Esta tarea sólo diagnostica; no modifica identidad ni reintenta ISP.
