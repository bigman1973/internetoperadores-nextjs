# Rollback selectivo de runtime: Fase 1 staging offline

La pista de selección está implementada en archivos nuevos y desactivada por defecto. Selecciona un manifest inmutable de doce meses mediante eventos `ACTIVATE`/`ROLLBACK`. No está conectada al lector, publicador, cola, API o interfaz actuales. La migración no se ha aplicado. Production no se ha integrado ni desplegado. El rollback real todavía requiere QA e integración autorizada.

## Alcance y archivos

La base analizada es `/home/ubuntu/rentabilidad-20261124/repo`, HEAD `ed4a7226926c07c128431258506dfa23c8878c0e`. El candidate se ha leído con `git show HEAD:…` desde `/home/ubuntu/rentabilidad-20261124/release-pr25-carriers-production-candidate-20261217`, HEAD `2ae2d0b426806f4a5c48582e095fe4c850b7214b`. No se ha usado el archivo Production untracked del staging como contrato.

| Archivo nuevo | Función |
|---|---|
| `lib/rentabilidad/runtime-selection-types.ts` | Schemas estrictos de codec, manifest, comando, evento, estado y acceso vivo |
| `lib/rentabilidad/runtime-selection.ts` | Validación pura, digest, cadena, CAS, idempotencia y selección por evento |
| `lib/rentabilidad/runtime-selection-store.ts` | Adaptador staging standalone, identidad/ACL, fences y SELECT de hashes nativos |
| `scripts/test-rentabilidad-runtime-selection.ts` | Pruebas sintéticas offline |
| `prisma/migrations/20261217_140000_runtime_selection_staging/migration.sql` | Objetos nuevos append-only y guard nativo staging |
| `prisma/migrations/20261217_140000_runtime_selection_staging/down.sql` | Eliminación exclusivamente de metadatos nuevos del selector |

No se ha editado `prisma/schema.prisma`, lector/publicador actual ni los diez untracked preexistentes ajenos. Los cambios concurrentes de otros responsables quedan fuera de esta pista. No se han leído backups privados, conectado BD/red, leído secretos, creado usuarios/sesiones, cambiado entorno, ejecutado build, commit o push.

## Por qué un SHA y un replay no bastan

`durable-runtime-read.ts` agrupa paquetes por revisión/source, exige `count(*)=12` y doce periodos distintos. Ordena por revisión numérica y `max(prepared_at)` descendentes. Cada mes se comprueba contra DETAIL/SUMMARY y snapshot/publicación **originales**. Un paquete parcial nunca se mezcla con su predecesor.

El estado compara `servedRevision`, `currentRevision` y los source hashes. Un source nuevo en la misma revisión puede dejar la lectura `pending`. Un replay completado es idempotente en la cola o en el publicador y no crea una selección explícita de un paquete antiguo. Volver al SHA tampoco modifica ese orden de selección.

### Contratos rastreados

| Contrato | Staging `ed4a7226` | Candidate `2ae2d0b4` |
|---|---|---|
| Runtime schema | `PR25_RUNTIME_PRESENTATION_V1` | `PR25_RUNTIME_PRESENTATION_PRODUCTION_V1` |
| Runtime scope | `6653f7255a9aaa303b229d31787be30860eee70ae55a881c624b1e13962b5cb6` | `9eba035e51ce8b85a6eeec409b2d1eeec58b1df775b1641168ac50c70ac37d66` |
| Native summary graph | `stage-business-blocks-material-get-v1` | `production-business-blocks-publication-pin18-v1` |
| Runtime summary schema | `io-stage-fast-summary-20261205-v1` | `io-production-fast-summary-pr25-v1` |
| Runtime summary scope | `55e29e6c614f2b11c3428c6e95f7648f11e252622c98f83359d70bcde5e71cbd` | `e2e8e6aa7bbc00c61f52e1d988ea4a7b0196c08bd8eeb075103de94b1eb920b2` |
| DETAIL schema/conversion | `io-rentabilidad-public-detail-20261206-v1` / `compact-mode-public-detail-v1` | Mismos literales, scope dependiente del entorno |
| Engine | `2026-12-06.business-blocks-v9-pr18-invoice-classification` | Mismo engine base; overlays Production específicos |

Staging calcula el runtime source hash con schema/scope/revisión, doce heads DETAIL/SUMMARY, panel-context, reconciliation events y evidencia anual puntual. Production añade publicación global, Red, grupos, política carrier y evidencia anual propia. El codec staging no acepta el codec Production ni cambia sus pins para simular compatibilidad.

Huella SHA-256 del contenido rastreado de los archivos principales:

| Archivo | Staging | Candidate |
|---|---|---|
| `durable-runtime-read.ts` | `bbe5602f13a394c6b52bee67cd05c37d2e937f2dfdf4c22c0f93c47a44b80fcb` | `db061ce6d2188f368b1241e37012b6409c4843deed9efc2dd48c002ea555d72e` |
| `runtime-presentation.ts` | `023bfb4d259ca877cb7ccaf20ee6c643e114f4216062c7a03adb0f04294defd2` | `77755196e7c923382dfb60e4338b47285cb73eb4d70f703f717bd8474c0cf0e3` |
| `runtime-presentation-store.ts` | `33bdb8e7ebb3a5116dc26cd88709df932ee407ccc37de7d3412f65e7c4692da4` | `81c0e9c5f4d729406c07943f0103d644c8a811c0c00e45502f007db05857ad04` |
| `fast-summary.ts` | `a4264359d139990c1c69550fc6df29d519460c8152dd2c4f379fe75470ed1e82` | `e4f64e4a0e81bff8dc457053bc7d6d97b35babb74a64cb4d66cd0e47a111cf7b` |
| `detail-cache.ts` | `ea76923578e98dfde0fa706254bf7fb78b8658be02b35c65c01cbe4a28c352cd` | `9ffdb447858b6778be8ebe2f05e461f7ba848c1b2f7e80b1322aee1ae3b921be` |

## Manifest y cadena de activación

El scope propio del selector staging es `cfda52080e7a00d9bb17758d0573e53328005698f7b4d8581147c3c686007d23`. No sustituye al scope del runtime. `PR25_RUNTIME_SELECTION_STAGE_CODEC_V1` fija todos los schemas, scopes, graph y engine nativos.

Un manifest contiene environment, year, codec, revisión, sourceHash, sourcePin y los doce meses enero-diciembre de 2026 ordenados. Cada mes fija snapshot id/version/hash, DETAIL hash, native SUMMARY hash y ambos hashes del DTO runtime. El digest usa el `sourceHash` canónico existente. La validación copia y congela recursivamente los datos. No contiene importes, DTO financieros, datos privados ni `prepared_at` como criterio de selección.

`readRuntimeSelectionNative` comprueba los JOINs contra revisión/snapshot originales y los scalars de las envolturas nativas. No exige que el hash de un overlay runtime sea igual al DETAIL base. La compatibilidad exige el codec exacto, no un alias de schema ni un DTO re-sellado.

Cada evento incluye version, previousHash, requestId/requestHash, acción, manifestDigest, actor 3, motivo, current revision/source observado y timestamp. Su hash incluye todo ese cuerpo. La cadena es contigua desde versión 1 y previousHash nulo; no acepta ramas ni requestId repetido.

El CAS compara `expectedVersion` y `expectedEventHash`. Además compara `expectedCurrent` contra la fuente viva en la misma transacción. Un requestId idéntico devuelve **el recibo original** sin insertar ni reactivar, aunque exista un evento posterior o haya cambiado la fuente. Reutilizarlo con otro cuerpo produce conflicto.

`ACTIVATE` exige un manifest completo con la revisión/source actuales. `ROLLBACK` admite un manifest antiguo ya referenciado por la cadena. Revalida sus doce JOINs originales y el CAS **actual**; no reescribe los source pins antiguos. Una fuente actual incompleta puede ser `null` y dejar el rollback explícitamente `pending`.

## Lectura standalone y degradación

El feature default es OFF. Las funciones standalone requieren `options.enabled === true`, configuración staging existente y `authorize()` vivo del caller. OFF retorna `null` sin autorización, Prisma o SQL. No se añade ninguna variable de despliegue.

Con feature ON, GET ejecuta `RepeatableRead` y `SET TRANSACTION READ ONLY`. Solo hace SELECTs limitados. No reconstruye DETAIL/SUMMARY/runtime, no solicita replay y no modifica ningún pin. Una selección única sirve el mes solicitado o los doce reports con el SUMMARY de diciembre del mismo manifest. El YTD, diciembre abierto, signos, null y estados pendientes siguen siendo los valores persistidos. No se suman DTO mensuales ni se decide el cierre por la fecha del sistema.

La selección toma el último evento válido, no el mayor número de revisión o timestamp de preparación. Si falta cobertura de una publicación nueva, mantiene el manifest completo anterior. El nuevo source/revisión se comunica como `pending`. Un manifest o codec incompatible provoca fallback íntegro al último evento compatible y `degraded`; un sufijo corrupto de la cadena no abre una nueva rama. Si no hay evento válido, el wrapper ON falla cerrado.

Los errores de SQL, identidad o instalación no se convierten en fallback. El DTO concreto se valida por su hash antes de devolverlo. Si ese DTO está corrupto, la lectura falla; no cambia de paquete a mitad de una respuesta anual.

## Guards y migración

El caller debe obtener `RuntimeSelectionAccess` desde las guardias **vivas existentes**: admin activo SUPER_ADMIN, owner 3 resuelto por política Area4, no «Actuar como», lectura autorizada y, para comandos, escritura autorizada/no globalReadOnly. No se acepta el actor del comando como sustituto de la sesión. Integrar correctamente ese callback sigue siendo trabajo de QA/backend.

El store vuelve a autorizar antes de la escritura y prueba en BD usuario/database staging, port nativo 5432, `origin`, actor 3 activo y aislamiento exacto. Los comandos usan ReadCommitted: adquieren los fences originales **antes** de leer source/head. El orden es revision → reconciliation → panel-context → writer → selector. Esperar un fence no permite seguir con una snapshot vieja. Los locks se mantienen hasta commit.

La migración crea solo tablas y funciones propias. Los triggers de fila INSERT/UPDATE/DELETE y statement TRUNCATE son `ENABLE ALWAYS`. Revoca acceso PUBLIC y UPDATE/DELETE/TRUNCATE; conserva SELECT/INSERT para el rol staging. Los owners de objetos conservan poderes DDL administrativos: las revocaciones no sustituyen el control de despliegue.

El guard SQL exige staging/usuario nativo/port 5432/origin/ReadCommitted/actor 3. Verifica instalación append-only original y las diecinueve dependencias de revisión. Revalida el source actual bajo los mismos fences, digests canónicos y JOINs originales del manifest, incluido rollback. Serializa la cabeza por advisory lock y UNIQUE(scope,version), UNIQUE(scope,requestId). No introduce configuración de sesión nueva ni cambia tablas/triggers existentes. Las guardias de sesión/no-acting/ACL siguen siendo responsabilidad de la aplicación viva, no se pueden deducir únicamente del rol SQL.

`down.sql` elimina solamente eventos/manifests y funciones del selector. No usa CASCADE ni borra snapshots, publicaciones, reconciliation, DETAIL, SUMMARY o runtime. Debe ejecutarse manualmente después de volver a lectores compatibles con selector OFF. No hace rollback de datos financieros.

## Runbook: lectores compatibles primero, selector después

1. **Preparar y QA los lectores compatibles en ambos lados del retorno.** El deployment A debe poder interpretar el codec de todos los manifests candidatos y servirlos sin reescribir pins. Rebaselinar también el SHA preparado para retorno: un SHA antiguo sin este lector compatible ignoraría la cadena. Registrar hashes de ambos artefactos de lectura y un manifest baseline completo de doce meses. Production necesita su propio adaptador/codec y autorización separada; este staging no lo activa.
2. **Desplegar lectores compatibles con selector OFF.** Verificar paridad mensual/anual, DTOs exactos, material, estructura, diciembre abierto/YTD y guards de sesión/Area4. Los publicadores permanecen intactos. Confirmar que deployment A y artefacto de retorno soportan exactamente los codecs acordados.
3. **Aplicar objetos del selector solo con aprobación staging y QA nativa.** Revisar migración/down, probar digest JS↔SQL contra scalars reales, fences, triggers ALWAYS, revokes, idempotencia y rollback transaccional. Crear el manifest desde metadatos nativos validados, sin reconstrucción de los doce reports ni exports privados.
4. **Deployment B: habilitar integración del nuevo selector.** Conectar el callback de autorización vivo y el GET standalone únicamente tras QA. Conectar comando controlado para `ACTIVATE` y `ROLLBACK` con requestId único, motivo y CAS leído en vivo. No enganchar GET/replay/cron a la activación ni modificar el publicador original. Activar primero el baseline actual con CAS; medir lectura y pending.
5. **Rollback selectivo staging.** Mantener el lector compatible, leer la cabeza/source actuales, elegir un manifest histórico ya activado y enviar `ROLLBACK` con nuevo requestId/motivo/CAS. Verificar doce meses y SUMMARY diciembre del mismo digest. Registrar el recibo de evento y estado pending/degraded, sin declarar actual un source histórico. Un conflicto requiere releer y una nueva decisión, no sobrescribir el head.
6. **Retorno de código.** Usar exclusivamente el artefacto rebaselinado compatible. El cambio de SHA por sí solo no es un rollback selectivo. Si hay que retirar la pista, deshabilitar integración antes del down; preservar el historial por el proceso autorizado sin exportar backups privados.

## Pruebas offline y QA pendiente

Comando acotado: `node_modules/.bin/tsx --test scripts/test-rentabilidad-runtime-selection.ts` con Node 22. La batería contiene catorce casos: invariantes doce meses/digest, hash/codec inválidos, pins falsos, replay completado/same revision/new revision, rollback histórico, CAS concurrente e idempotencia, cobertura parcial/gap12, degradación/cadena corrupta, owner/no-acting/read-only, feature OFF, JOINs originales, DTO de diciembre persistido y contrato estático de migración/down.

Los casos concurrentes simulan serialización determinista en memoria. No prueban locks sobre PostgreSQL real. El chequeo TypeScript usa `createProgram` sin emit/incremental y filtra diagnósticos de los cuatro archivos propios. `pglast` valida SQL/PLpgSQL offline; no aplica migraciones ni prueba permisos nativos.

Resultados del 17 de diciembre: **14/14 pruebas OK** con Node `v22.23.4`; cero diagnósticos TypeScript propios. `pglast` acepta las veinticuatro sentencias SQL y nueve bloques PL/pgSQL de la migración. También acepta las once sentencias y un bloque del down. HEAD continúa en `ed4a7226`.

Falta integrar el callback de autorización y rutas/UI/control de comandos; QA nativa de digests, fences, revokes, TOCTOU y transacciones; paridad del corpus REAL; verificación en los dos artefactos compatibles y rebaseline del SHA de retorno. Falta un codec/adaptador Production separado y su aprobación. Esta entrega no declara rollback real aceptado ni Production integrado.
