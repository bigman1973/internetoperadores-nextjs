# Rentabilidad: rendimiento sin alterar cifras — 05/12/2026

## Alcance y estado de entrega

Trabajo PERF exclusivo sobre Stage `021f2d94`, con la release `/home/ubuntu/rentabilidad-20261124/release-cinco-bloques-20261205` **sólo leída**. No commit, build, push, deploy, instalación, generación Prisma, escritura BD, cambio de variables remotas, usuarios o sesiones. Las otras modificaciones concurrentes pertenecen al padre/otros agentes y no se incluyen en esta entrega.

**Actualización integración 15:06 CET:** cursor nativo **ACTIVO por defecto en `bloques-reader.ts` Stage**, con igualdad integral medida en una misma transacción RO. No se afirma GET de pocos segundos: el lector Stage completo sigue en 22–24 s. El componente de caché agregada continúa sin conectar. Los apartados de diseño inicial se conservan como historial; el cierre integrado al final precisa el conjunto de dependencias del GET (no confundirlo con el conjunto más amplio del rebuild/publisher).

Archivos nuevos:

- `lib/rentabilidad/public-summary-cache.ts`: allowlist cerrada numérica/de estados; sello ligado a head, hash de proyección, publicación, versión, manifest, source pin, revisión, motor, mes, modo y ámbito tenant/audiencia/entorno. Copia importes originales sin redondear, sumar, repartir o recalcular.
- `lib/rentabilidad/native-sales-cursor.ts`: paginación por `f.id > cursor` para el censo nativo, conserva todo el SELECT, condiciones y comprobaciones de espejos. No cambia reglas económicas; integrado en una sola llamada Stage y comparado sobre extracción real en transacción RO común.
- `scripts/test-rentabilidad-cache-20261205.ts`: pruebas de igualdad, negativos/nulls, invalidación, ACL, aislamiento de valores, concurrencia, reintento, mezcla de publicaciones y no PII; corpus real opt-in, nunca empaquetado en repo.

**Se modifica únicamente la llamada nativa de `bloques-reader.ts`, su módulo cursor y tests de lector/fixture anual en esta continuación. No se modifican `report.ts`, `store.ts`, motores Zoom/ISP, schema, workflows o config en esta entrega PERF.**

## Mediciones reales Production RO

Conexión validada antes del cliente: host/puerto exactos autorizados, DB `railway`, usuario `postgres`; `default_transaction_read_only=on` y transacciones explícitas `SET TRANSACTION READ ONLY`, `RepeatableRead`. Sin auth web ni lectura deliberada de usuarios/sesiones. Middleware Prisma sólo admite operaciones RO y el único executeRaw permitido es SET TRANSACTION READ ONLY. Se registran etiquetas/timings, nunca SQL con parámetros, credenciales o filas privadas.

Medición nativa local contra Production (NO HTTP ni cold start Vercel; cliente ya conectado, primer acceso al reporte en el proceso):

| Ruta enero 2026 | Wall | Tamaño transporte | Bloques públicos |
| --- | ---: | ---: | ---: |
| Primer GET del proceso | 58.002 s | 4,748,408 B | 178,127 B |
| Segundo GET mismo proceso | 54.142 s | 4,748,408 B | 178,127 B |

La medición no vacía buffers PostgreSQL, caches OS ni módulos Node. Las comprobaciones de perfiles anteriores abortadas ocurrieron **después** de lecturas RO por un campo `documents.length` no presente en el DTO público: se corrigió el medidor, no la release. Los valores finales anteriores corresponden a dos ejecuciones completas correctas.

Desglose SQL/roundtrip observado (sumas de eventos Prisma, puede solaparse trabajo del Promise.all inicial; no es tiempo CPU):

| Grupo | Primero | Repetido | Consultas por GET |
| --- | ---: | ---: | ---: |
| Censo ventas nativas + identidad espejo, OFFSET | 34.317 s | 33.629 s | 9 |
| Snapshots (carga informe + proyección anual cerrada) | 6.855 s | 6.392 s | 2 |
| Envelope público entero, cargado dos veces | 5.350 s | 3.081 s | 2 |
| Versiones/historiales/overrides | 4.536 s | 4.540 s | 50 |
| Emitidas sin FK + anti-mirror | 2.287 s | 2.114 s | 1 |

El DTO no contiene documentos: el gasto ocurre **antes** de la allowlist pública. Consultar anualmente todo el censo, snapshots JSON, 44 tandas aproximadas de sidecar y envelopes grandes para sólo mostrar 70–178 KB de agregados es el patrón a retirar del GET resumido, no la privacidad.

### Evidencia SQL por EXPLAIN ANALYZE RO

Se captura el SELECT exacto de la release, sin editarlo. Mismo año y última página; se cambia únicamente OFFSET por un cursor ID equivalente.

| Experimento | Execution time PostgreSQL | Filas exteriores examinadas | Filas devueltas |
| --- | ---: | ---: | ---: |
| OFFSET 0 | 845.314 ms | 500 | 500 |
| OFFSET 4000 | 5,778.490 ms | 4,316 | 316 |
| Keyset último tramo equivalente | 470.202 ms | 316 | 316 |

El plan es Merge Join/Index Scan con un subplan correlacionado `Bitmap Heap Scan` sobre `facturas_emitidas`: 4,316 loops en OFFSET final, 316 loops en keyset. Cada loop examina aproximadamente 2,382 candidatos y aplica identidad fiscal/nombre/fecha/serie e importe. Los OFFSET repiten comprobaciones caras de filas de páginas anteriores. Esto explica una parte dominante del retraso, sin culpar a Prisma/motor JS por hipótesis. El cambio de cursor reduce ese coste, pero **no demuestra por sí solo GET de pocos segundos**: siguen envelope, snapshots, sidecars y anti-mirror.

### Aclaración sobre source pin

En el código exacto de esta release, `readBlocksSourcePin` hash de 18 tablas está en `production-blocks-publication.ts`, invocado durante preparar/aplicar/verificar publicaciones. `readProductionBusinessBlocksFromTransaction` no lo llama; ni los GET perfilados registran ese hash. Debe conservarse como guarda de publicación, no eliminarlo. Si otra candidata añade el pin en cada GET, hay que medir ese camino adicional; no confundirlo con lo medido aquí.

## Componente de proyección y validez

`projectPublicSummary` conserva 12 meses, selected, YTD, cinco bloques en su orden original, residual/puente, subgrupos y todas las cifras/flags/reconciliaciones allowlisted. Sin documentos, nombres/IDs cliente, referencias de facturas, notas/texto libre, enlaces, sueldos, empleados, OCR o grafo privado. `null`, negativos, cero y estados se conservan: ninguna ausencia pasa a cero. El nuevo DTO **no reemplaza** `BusinessBlocksPublicDTO`: no incluye textos/presentación/metadatos de ese DTO. La UI de resumen debe consumir esta interfaz nueva o emplear una extensión exacta, expresamente auditada, de la allowlist pública existente. No parchear silenciosamente el DTO legacy.

Cada llamada del lector:

1. Ejecuta ACL viva del adapter; no cachea sesiones/roles.
2. Abre snapshot RO y prueba DB/usuario/RO/isolation según Stage/Production. Adapter debe probar URL exacta antes de crear conexión, igual que hoy.
3. Lee head barato *vigente* con hash de proyección y revisión lista. Revisión sucia/ausente => `null`; nunca stale-while-revalidate financiero.
4. Clave completa `{scope, head}`. Hit memoria evita únicamente cargar el JSON; identidad/head/ACL siguen ejecutándose.
5. Cold: carga una fila pública inmutable persistida, verifica schema estricto, head, ámbito y `dtoHash === head.projectionHash === hash(dto)`.
6. Rechaza mezcla de publicación/mes/motor/hash/ámbito, corrupción y propiedades desconocidas. Devuelve clones por serialización. Single-flight por clave; límites LRU e inflight acotados. Fallo no queda cacheado.

La memoria sólo optimiza repeated JSON validation. El contrato de persistencia del adapter es lo que hace posible cold. El módulo no contiene SQL, DSN, env, cliente global, cron, writer ni efecto al import.

### Opciones de validez admitidas (no activar sin cumplir)

**A. Mantener full source pin.** Adapter calcula el pin exacto en el snapshot RO y selecciona únicamente proyección con el mismo pin. Es correcto incluso para updates/deletes sin timestamp, pero el GET seguirá pagando el pin. No usar max(created_at), COUNT, xmin, timestamp TTL o publicación sola como sustitutos: se pueden editar fuentes sin cambiar esos indicadores. Se mide por separado el coste de las 18 tablas; no se presupone que sea barato.

**B. Revisión transaccional durable (recomendada si se exige < pocos segundos también frío).** Un contador/sello de revisión del conjunto completo de dependencias se invalida atómicamente con **cada** write relevante (insert/update/delete/truncate, importaciones, correcciones, privados y tablas de configuración). Head guarda currentRevision y readyRevision: sólo iguales se sirve DTO. Publisher offline prepara las 12 proyecciones bajo snapshot consistente, conserva full source pin como sello/auditoría y publica mediante CAS sobre revisión/head. Fallo, concurrencia o cambio de origen deja estado dirty, nunca sirve antiguo como actual. Scope no se comparte entre tenant/audiencia/entorno.

No se ha creado esa infraestructura: requiere DDL o integración exhaustiva de todos los writers, **antes debe aprobarse el plan mínimo del apartado siguiente**. El campo enum de validez no es una prueba mágica: adapter debe demostrar cómo mantiene esa revisión. No aceptar `TRANSACTIONAL_REVISION_V1` sin evidencia de cobertura de todos los writes.

## Plan mínimo para el padre, antes de DDL o writes

1. **Primer paso sin DDL / aún RO:** decidir contrato del endpoint de resumen separado. Conservar GET legacy/historiales/drilldowns y todas sus ACL/guardas/fallback Stage. Integrar cursor de forma controlada en UNA llamada `pages()` del censo de facturas, sin importar ciegamente el resto de Main. Comparar censos completos y DTO antes/después en la misma transacción RO; sólo entonces activar Stage.
2. **Precálculo Stage acotado, previa autorización:** usar un carrier nuevo en el JSON de un snapshot/publicación Stage ya versionado, o artefacto privado firmado cuyo head sea leído mediante BD. Debe tener 12 filas lógicas por publicación/mes/motor/reportHash/scope, `dtoHash` incluido en manifest/head de confianza. Allowlist permite sólo el DTO agregado; nunca snapshot completo o persona. No crear publisher Production nuevo en esta rama. Stage carece del publisher/reader Production: ese port es integración mínima controlada aparte, no un import masivo.
3. **Sin DDL es viable sólo con A o semántica de publicación congelada explícita.** Carrier versionado evita recalcular y descargar el envelope entero: SQL debe extraer únicamente metadatos head y el JSON de UN mes. Full source pin vigente conserva la semántica actual de fuentes vivas. Congelar por head solo cambiaría la semántica a “a fecha de publicación” y dejaría de reflejar overrides/facturas nuevos; no hacerlo sin decisión expresa y aviso, ni presentarlo como invalidación completa.
4. **Si el pin no cumple presupuesto:** solicitar DDL mínimo, NO ejecutado aquí. Propuesta: una fila de revisión por tenant/dependency-set; triggers statement-level sobre las 18 dependencias y cualquier tabla Stage adicional de material/overrides que lea el adapter; invalidación de revisión + dirty en la misma transacción, con permisos auditados. Tabla/portador de proyección inmutable por scope/publicación/revisión/mes/motor/schema y hash, unicidad/CAS. Guardar sólo agregados y sellos. Validar también truncate/rollback, cascadas y escrituras directas antes de habilitar. No limitar invalidación a los writers de rentabilidad: facturación, nóminas, clientes/contratos y fuentes externas pueden mutar el mismo resultado.
5. **Publicación controlada:** full pin antes/después y CAS de publicación/revisión, corpus enero/agosto/octubre/noviembre/diciembre y 12 meses/YTD; mantener source pins/ACL/identity/guards. Preparación puede tardar decenas de segundos fuera del GET; no hay cron ni nuevo trabajo desatendido autorizado en esta tarea.
6. **Leer:** tras ACL y pruebas actuales, head/revisión baratos + 1 DTO de mes, en transacción RO; si dirty/missing fallback Stage actual o estado explícito “pendiente” según endpoint. Production jamás fallback Stage. No servir histórico como vigente.
7. **Criterio de aceptación posterior real:** >=30 requests cold-process y warm, p50/p95, SQL count, payload, concurrencia y mutaciones de cada dependencia, en Stage y después Production RO sólo bajo nueva autorización. Objetivo orientativo ≤3 s p95 (no medido ni prometido aquí). Medir componente no sustituye medir ACL/BD/red/SSR.

No hace falta migración para guardar un carrier en JSON existente, pero **sí hace falta una revisión durable completa para invalidación barata con fuentes vivas** o seguir calculando el full pin. No hay solución honesta universal sólo en TypeScript y memoria que elimine ese coste en cold serverless manteniendo exactamente la validez actual.

## Igualdad y tests

Ejecución final de caché + regresiones lector y public-year: **46/46 PASS**, corpus privado real activado. Tests nuevos: **10/10 PASS**. Sin corpus privado los 2 tests reales se saltan explícitamente; los fixtures económicos sintéticos se usan sólo para pruebas de software, nunca como análisis Production.

- Igualdad numérica/estados para todos los meses del corpus real extraído por GET RO y selected/YTD enero.
- Igualdad contra corpus accepted del padre: enero/agosto/octubre/noviembre/diciembre, cinco bloques, totales, residual/puente, pesos, costes, márgenes, personal y subgrupos.
- Normalización transporte `JSON.parse(JSON.stringify(dto))`: hash determinista, sin undefined.
- Invalidación por fuente/revisión, publicación/version, manifest, payloadHash y reportHash; distinto scope/tenant/entorno no reutiliza caché. Cambios de schema/engine están en head/key y validados.
- ACL incluso warm, rechazo identidad no RO/otro entorno, datos corruptos, error carga, concurrencia 16 llamadas / 1 proyección, publicación cambiando durante carga sin contaminar clave nueva.
- No PII por allowlist estricta, sin texto libre; campos inesperados rechazados al leer.
- Paginación cursor: corpus sintético con IDs no contiguos, igualdad completa de filas, duplicados/desorden/máximo/SQL erróneo rechazados.

Comprobación TypeScript strict **módulos nuevos**: PASS. La comprobación strict transitiva de tests importa ficheros ajenos y encuentra errores existentes en `lib/area4/section-assignments.ts` (roles unknown/null) y `lib/rentabilidad/bloques.ts` (roundRatio sin tipo retorno); no se retocaron. Comprobación TS sin strict transitiva también pasó antes del cierre; no es build.

## Benchmark local de componente (no Production ni Vercel)

Corpus agregado real, guardado en disco privado local; identidad/ACL/head fijos del adapter **simulados**. 30 lectores nuevos sin caché memoria, mismo proceso/módulos/OS: p50 **11.82 ms**, p95 **15.43 ms**. 30 lecturas del mismo lector: p50 **4.33 ms**, p95 **4.73 ms**. DTO 70,221 B, envelope 71,218 B. Incluye hashing/validación + comprobación igualdad del benchmark; no contiene red, BD, permisos vivos, cold Vercel ni SSR. Demuestra bajo coste del componente y persistencia, **no acredita objetivo end-to-end**.

## Recibo privado (no versionar corpora ni secrets)

En `/home/ubuntu/rentabilidad-20261124/privado/`:

- `20261205-perf-production-measurements.json`: los dos GET reales y tiempos SQL agrupables sin SQL/param values.
- `20261205-perf-sql-measurements.json`: planes sanitizados OFFSET/keyset, sin valores cliente.
- `20261205-perf-aggregate-corpus.json`: DTO público real sin documentos; permisos locales 0600.
- `20261205-perf-local-projection.json`: envelope del benchmark, scope/head metadata sintéticos; **no es una publicación Production ni un sello listo para desplegar**.
- `20261205-perf-summary-bench.json`, `20261205-perf-final-tests.log`, `20261205-perf-module-types.log`: reproducibilidad.
- Scripts `20261205-perf-{readonly,sql-readonly,pin-readonly,summary-bench}.cjs`: no imprimen credenciales; RO scripts validan URL/identidad y transacciones. Reejecución exclusivamente con flags RO explícitos; nunca usar para writes.

No se han leído ni registrado claves del env por consola. Ningún corpus/DSN entra en el repo. Pendiente informe del coste específico del full pin; se adjunta al recibo al terminar, sin atribuirlo a los GET anteriores.

### Cierre de medición específica del full source pin (RO real)

`20261205-perf-pin-measurements.json`: hash exacto de 18 tablas, **10,466.437 ms** primer cálculo y **10,381.298 ms** repetido en la misma conexión. Ambos devuelven el mismo pin del recibo accepted (`249f2cd9…b3fc99`). Coste dominante: `rentabilidad_snapshots` 7,417/7,484 ms; después líneas 942/784 ms y versiones 631/526 ms. No salen filas privadas de SQL: sólo hashes agregados y tiempos.

Esto descarta como solución de “pocos segundos” calcular el full pin en cada GET, incluso si el DTO ya estuviera precalculado. El pin sigue siendo necesario en el publisher y en verificaciones; sólo puede retirarse del camino caliente mediante una prueba transaccional de cambios equivalente y aprobada, **no simplemente omitiéndolo**. Mantener validación actual, cero BD writes y pocos segundos cold simultáneamente no se demuestra con los permisos actuales: se entrega el componente y el plan de integración, no una falsa afirmación de rendimiento end-to-end resuelto.

## Continuación: cursor integrado y corpus real · 05/12/2026 15:06 CET

### Parche entregado

`bloques-reader.ts` importa `readNativeSalesCursorPages` y sustituye **sólo** la llamada `pages()` del censo `SELECT f.id AS native_id…ORDER BY f.id`. La plantilla SELECT completa es idéntica byte a byte, incluidas columnas y expresiones de identidad/conflicto de espejos. La primera página usa `LIMIT 500`; las siguientes añaden únicamente `AND f.id > $3::integer`. Continúan las guardas URL exacta Stage, identidad DB/usuario, RO y el wrapper RepeatableRead; ninguna segunda conexión/transacción ni write. Otros censos, overrides, snapshots y overlay de material permanecen intactos. No hay parámetro HTTP de paginación ni opción libre del caller.

Los tests del lector ahora exigen cursor/args y ausencia de OFFSET en el único censo nativo, mientras issued-only y otros censos conservan OFFSET. El fixture de `test-rentabilidad-bloques-public-year.ts` devolvía 53494 antes de 9696 pese a prometer `ORDER BY f.id`: se ordena el fixture, no se debilita la guarda del cursor. **60/60 PASS, 0 skip**, con corpus agregado real y corpus accepted enero/agosto/octubre/noviembre/diciembre activados. TypeScript strict del módulo cursor: PASS; `git diff --check`: PASS. Sin build, commit, push o deploy (los ejecuta el padre con la unión).

### Medición Stage real, una MISMA transacción RR/RO

DSN de `repo/.env`, probado antes de conectar: host/puerto exactos autorizados y DB/usuario `io_staging_finanzas`. Transacción explícita `REPEATABLE READ READ ONLY`, `default_transaction_read_only=on`, identidad e isolation verificadas. Reporte noviembre de la foto real guardada, proyectado en SQL a campos utilizados por el lector y agregados públicos; no se cargan personas/nóminas. Baseline es la copia privada del lector previa al parche, transpilada en memoria; candidata es el archivo integrado, con cargador equivalente. Ningún archivo de release se modifica.

| Lector Stage noviembre | Total lector | Censo nativo | Páginas / filas |
| --- | ---: | ---: | ---: |
| Baseline OFFSET | 23.213 s | 0.961 s | 9 / 4.315 |
| Cursor integrado | 23.542 s | 0.904 s | 9 / 4.315 |
| Cursor repetido misma TX | 22.065 s | 0.756 s | 9 / 4.315 |

**Igualdad completa, no deducida del conteo:** serialización de todas las filas/columnas nativas en su orden; todos los campos del resultado `BusinessBlocks` incluyendo documentos; y todos los campos del DTO mediante el proyector público real de la release. Se comprueba comparación completa y SHA-256 idéntico de cada conjunto. DTO público 190.488 B. Los recibos guardan sólo hashes, medidas y metadatos, no filas PII.

Limitación de alcance: se mide la función real `readBusinessBlocksSource`, no auth HTTP/SSR, no el overlay material posterior del wrapper (no se ha cambiado), ni cold Vercel. En Stage el censo no era el cuello dominante: proyecciones snapshots 16.38–17.60 s y versiones/overrides 3.78–4.00 s. **El cursor no mejora de forma demostrada el total Stage**, aunque elimina repetición de páginas y mantiene equivalencia. No usar las ganancias de Production como una medida de Stage.

Recibos reproducibles privados: `20261205-perf-cursor-integrated-stage.{cjs,json,log}`, `…-source-proof.json`, `…-stage-before.ts`, `…-tests.log`, `…-types.log`. Una primera ejecución instrumental abortó por resolución ESM del cargador antes de concluir candidata; el recibo final corresponde a la ejecución completa correcta, no se usa el intento abortado como evidencia.

### Siguiente parche mínimo concreto, sin ampliar esta entrega

1. El SSR `app/admin/rentabilidad/page.tsx` espera `getRentabilidadReport` completo; `RentabilidadClient` monta `resumen` pero también recibe clientes, contratos, alertas, histories y fuentes para las pestañas legacy. `BloquesNegocio` principal sólo requiere agregados. `loading.tsx` no elimina ese trabajo.
2. **Prioridad inmediata Stage:** precalcular por demanda los 12 resúmenes del lector/overlay actuales y guardarlos como carrier JSON público versionado en una foto existente (no requiere DDL). Servir por SQL sólo el head/sellos y el objeto de UN mes, sin descargar el payload completo. Conservar exactamente cifras, estados, subgrupos, residual y textos auditados del contrato UI. El módulo `public-summary-cache.ts` es numérico/de estados y NO sustituye sin más el DTO UI: conservar proyector real o adaptar UI expresamente. Mostrar fecha/versión de la foto; no presentar una foto antigua como vigente.
3. **Validez alineada al GET real, no al rebuild:** fotos existentes pueden identificarse por `id/version/source_hash` en el modelo versionado. Para cada tabla viva realmente consultada por el lector/overlay, calcular un digest canónico sólo de IDs, campos SELECT relevantes y orden estable; incluye ediciones/deletes de facturas, espejos, links, componentes, referencias, contratos/sociedades, overrides y fuentes/decisiones material según dependencia efectiva. No basta COUNT/MAX/timestamp. No es necesario invalidar por una nómina que sólo afectará una futura reconstrucción y no cambia la foto leída. El full source pin de 18 tablas sigue intacto en el publisher; no es una regla de cada GET ni hay que copiarlo a ese camino. Auditar que ninguna foto existente se edita in-place o incluir hash mínimo efectivo si existe ese writer. Esta estrategia no exige por principio triggers de todo payroll ni nueva aprobación inventada; hay que medir el digest y comprobar mutaciones de cada dependencia efectiva antes de servir como vigente.
4. **Lazy:** SSR/resumen consume sólo el carrier con ACL/guardas actuales; cargar el DTO legacy por el GET existente al abrir productos/clientes/meses/alertas/contraste/estado. Mantener los endpoints de drilldown ya existentes (`detalle`, mayorista, instalaciones-material), sus límites y permisos. Ante miss/invalidez, reconstrucción por demanda controlada o estado explícito pendiente, nunca stale como actual. Una foto histórica explícita es otra semántica y debe etiquetarse, no mezclarse con vigencia viva.
5. Independientemente del carrier, `listSnapshots` hoy descarga `payload` de todos los últimos kinds aunque `getRentabilidadReport` sólo usa el de PROYECCION (o el primero fallback). Separar lista de metadatos y SELECT de un único payload elegido **con la misma prioridad y fallback** conserva valores y reduce transporte. No sustituir la prioridad actual por simplemente la mayor versión global. Aún así, Stage sigue pagando las proyecciones anuales: sólo paginar metadata no acredita <3 s.

Esta es una vía concreta compatible con el precálculo Stage ya autorizado; **≤3 s sigue siendo objetivo pendiente**, no garantía derivada del benchmark local. El primer criterio será medir resumen SSR/API frío y repetido con head+digest+carrier reales y corpus completo; si el digest supera presupuesto, optimizar esa proyección concreta antes de diseñar infraestructura global.

### Censo Production completo comparado RO · cierre 15:06 CET

`privado/20261205-perf-cursor-integrated-production.json` verificado. DSN exacto Production autorizado, rol/sesión `railway/postgres`, `default_transaction_read_only=on`, **misma transacción RepeatableRead/READ ONLY**, cero writes. Se captura el SELECT real desde el lector de la release, sin editarla, y se ejecutan las nueve páginas OFFSET y las nueve páginas cursor sobre el mismo snapshot.

| Censo completo Production 2026 | Wall | Filas | Páginas |
| --- | ---: | ---: | ---: |
| OFFSET real baseline | 34.616 s | 4.316 | 9 |
| Cursor, idénticas columnas/predicados | 7.641 s | 4.316 | 9 |

Comparación completa de serialización **de todas las columnas y orden de las 4.316 filas**, no sólo count: idéntica; SHA-256 `a3a0e28336bf581deade7db2cb6672ab7a830fad5fd992825fdff8eef1dddcd5`. Reducción medida del censo **26.975 s / 77.93 % / 4.53×** en esta ejecución. No es medición GET completo después del parche, ni Production desplegada; Production sigue intacta. La candidata activada continúa siendo Stage, cuyo corpus completo/DTO sí se comparó arriba. No se comparan cifras Stage–Production como si compartieran fuentes.

Experimento adicional RO, **no integrado**: distribuir el `EXISTS(identityA OR identityB)` de espejo en `EXISTS(identityA) OR EXISTS(identityB)`, copiando verbatim identidad fiscal/nombre, documental y conflicto. EXPLAIN de última página: cursor actual 472.388 ms; variante 430.217 ms. Igualdad completa de los 316 resultados de esa página, pero **no validación de todo el corpus para esta variante**, ni ganancia suficientemente decisiva para ampliar el parche. Se mantiene la consulta original exacta. Primeros intentos de instrumentación fallaron por resolución de módulo del loader antes de capturar el SELECT, sin queries empresariales adicionales; se corrigió mediante transpilación exclusivamente en memoria. Sólo el recibo final completo se considera evidencia.
