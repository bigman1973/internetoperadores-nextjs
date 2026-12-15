# PR25 · candidato durable selectivo Production · 15/12/2026

## Autorización y estado

Víctor autorizó el 15/12 una nueva rama selectiva desde `main` `9d1b2eb90ccf8e96f616270d99c8cec5f25a65b7`, únicamente con la publicación durable DETAIL → SUMMARY → runtime y el permiso de lectura web. A las 18:39 autoriza corregir los dos tipos propios y clasificar/adaptar los 37 fallos, sin borrar ni saltar pruebas. La parada anterior queda conservada como evidencia, no como prohibición vigente. Publicar sólo tras batería/build del mismo SHA sin fallos, SKIP justificados y cero diagnósticos nuevos; backup verificado de menos de dos horas, inversa y vuelta atrás identificados. Ante diferencias no aceptadas o validación final roja, detenerse y avisar.

Rama local: `release/pr25-durable-root-production-20261215`. En esta preparación aún no hay nuevo push, PR, merge, despliegue ni migración en Production. Las asignaciones humanas siguen paradas. No se activa el diario avanzado ni otro cron; ISP permanece sólo lectura y no se crean usuarios o sesiones.

## Preparación completada

La Production identificada es `9d1b2eb90ccf8e96f616270d99c8cec5f25a65b7`, deployment `dpl_669ZWz49czyS6TDp8v27dhFAbXpa`, READY y con alias `internetoperadores.com` / `www.internetoperadores.com`. Es el despliegue de vuelta atrás identificado; no se ejecutó rollback.

Copia fresca `20261215pr25durablerootprodpre`: restauración efectiva en un clúster nuevo aislado, usuario postgres, base railway, socket nativo y puerto 5432. Snapshot RR/RO común, 261 tablas, 330.937 filas y cero diferencias de hashes. Dump de 144.415.004 bytes; SHA-256 `c2427fc6bead4a95086dc92f7b6619a1542c62d8a0eec50eace2962f49b354dd`. Se conserva la única decisión original de 256,10 € al contrato 4744. Backup y evidencias privados, no incluidos en Git.

Migración aditiva exacta PASS en la copia. Cuatro triggers ALWAYS. SQL inverso ejecutado y verificado con las 261 tablas y funciones públicas originales exactas. Aplicación final exclusivamente en la copia: job Production revisión 29, fase DETAIL y generación deseada 1. No se repitió backup ni DDL.

## Worker nativo y lecturas

El primer montaje se detuvo antes de consultar la copia: la dependencia Prisma del repositorio principal cargaba su .env de staging y reponía FINANCE_STAGING_SANDBOX=1. Se corrigió sólo el cargador privado para usar dependencias propias del candidato sin .env. No se cambió una guarda del producto.

Con configuración Production y AREA4_OWNER_USER_ID literal 3, el lector durable inicial PASS. La prueba negativa sin OWNER explícito rechaza el fallback IMPERSONATION=3 con 403. El worker exacto completó una fase por invocación: DETAIL → SUMMARY 93.496 ms; SUMMARY → RUNTIME 42.953 ms; RUNTIME → COMPLETED 134.416 ms. Son tiempos de la copia local, no de Vercel ni navegador. Se conservaron presupuesto, lease, CAS, fences y productores nativos.

Noviembre y enero–noviembre mantienen exactamente las cifras previas de la copia. Noviembre: ingreso 63.208,97 €, margen antes de personal 23.290,29 € y después 14.702,69 €. No se comparan estas asignaciones con el fixture de staging. Año con doce informes legibles. Las 258 tablas no derivadas permanecen exactas, incluida la decisión original.

Lecturas anuales de Conciliación válidas: Zoom 17 líneas, Datos 101 144 y Acens 77. Google responde sin error con cero líneas y doce avisos de factura ausente; la copia no contiene facturas Google nativas ni cargas manuales. Exigir al menos una línea era un error de la comprobación privada, corregido mediante inspección exclusivamente de lectura sin repetir el worker. Totales exactos de la Production verificada por Claude: compra 52.167,74 €, asignado 28.127,68 € y estructura 24.040,06 €.

No se ejecutó aún regresión de alta nocturna en la copia ni humo HTTP Next Production. No hubo alta sintética en Production.

## Parada de validación

Los tests específicos de worker, permiso y gate durable pasan 46/46 después de corregir dobles VM y Prisma. Los dos arneses Production de Conciliación pasan 42/42, sin cambiar producto. Este apartado conserva el primer cierre de validación, anterior a las autorizaciones de continuación.

La batería integrada sobre el perfil Main termina en rojo: 879 pruebas, 839 PASS, 37 FAIL y 3 SKIP. Varios arneses conservan imports/expectativas de staging o del lector anterior; se conservan sus fallos y no se eliminan para declarar verde.

TypeScript: 127 diagnósticos globales reales y dos propios. Uno de producto en `lib/rentabilidad/production-runtime-adapter.ts:27`: TS2322, el paquete nativo tiene `rows[].period` opcional y la interfaz del adaptador lo exige. Otro del arnés del worker: TS1501 por una flag de expresión regular con target inferior a ES2018. No se modifica el target global ni se añade un cast para ocultar el conflicto. OWN0 no cumplido; no se declara TypeScript global verde.

## Continuación autorizada · 18:39

El adaptador usa los tipos completos del paquete nativo y un typeguard explícito para `period` y `hash`. Si falta el periodo o es inválido, rechaza la fila; no imputa ni reconstruye metadatos. Conserva schema, source, rows y seal, llama una sola vez a la preparación nativa validada y mantiene los publicadores y fences originales. No usa any ni casts para estrechar el paquete. La regex del test sustituye dotAll por `[\s\S]`, sin modificar el target ES2017.

35 regresiones offline del worker y adaptador PASS, sin SKIP. Incluyen paquete completo sin pérdida, ausencia/invalidación de periodo/hash y propagación del rechazo nativo. Ocho arneses independientes clasifican los 37 fallos originales como (a), expectativas/imports de Stage o del lector anterior; cero (b) acreditados. Se conservan todas las pruebas originales y sus rechazos. La clasificación individual completa y los TAP se guardan en recibos privados.

| Ordinal | Comprobación original | Clase |
|---:|---|:---:|
| 1 | POST sólo encola, dos peticiones | a |
| 2 | Sesión, actor, actuación, rol y capability | a |
| 3 | Flags readonly y cabeceras | a |
| 4 | Origen, HTTP, query y JSON inválidos | a |
| 5 | Callback nativo tras fences/CAS y antes de INSERT | a |
| 6 | SSR anual, ACL y summary diciembre | a |
| 7 | API anual, paquete íntegro y 11 cerrados | a |
| 8 | ACL anual y MISS sin reconstrucción | a |
| 9 | Compatibilidad de otros años | a |
| 10 | API report durable y metadata separada | a |
| 11 | ACL report y paquete ausente | a |
| 12 | Contratos GET/SSR y selectors | a |
| 13 | SSR mensual/anual sin motor | a |
| 14 | Diciembre cerrado, paquete coherente | a |
| 15 | viewReport ACL en cada HIT | a |
| 16 | Selector anual antes de motor/fallback | a |
| 17 | Summary diciembre y ACL fresca | a |
| 18 | Durable 2026 y compatibilidad Stage 2025 | a |
| 19 | Summary ausente, deshabilitado o corrupto | a |
| 20 | Año/revisión/cierre/huecos inválidos | a |
| 21 | Cierre octubre/diciembre | a |
| 22 | Modelo puro tras ACL y paquete | a |
| 23 | Carrera/MISS antes de builder | a |
| 24 | Selección exclusiva Production | a |
| 25 | Error del builder saneado | a |
| 26 | Summary runtime y MISS sin fallback | a |
| 27 | Paquete anual y pins legacy fuera de 2026 | a |
| 28 | Carreras y report inválido antes de builder | a |
| 29 | Revocación de ACL antes de leer | a |
| 30 | Gate vivo sin roles privilegiados añadidos | a |
| 31 | Grafo UI con aviso DerivedPublicationNotice | a |
| 32 | API Production HIT y ACL por lectura | a |
| 33 | API Production MISS sin fallback | a |
| 34 | SSR Production summary HIT/MISS | a |
| 35 | Owner literal3, V/E/C y lectura viva | a |
| 36 | UI petición compartida y pestaña más reciente | a |
| 37 | Anual Production, paquete íntegro | a |

La batería integrada aporta el corpus privado real que requiere el test completo de DETAIL; su ejecución aislada sin esa variable no se contabiliza como validación final. Los tres SKIP originales son pruebas opt-in de SQL local/corpus privado que necesitan entradas no presentes; no se añaden SKIP para ocultar fallos. Se verificará la lista exacta y el corpus retenido al repetir la batería. La cifra de diagnósticos heredados indicada por Claude no se toma como baseline inventado: se mide main con las mismas dependencias y se comparan los diagnósticos efectivos.

Pendientes para esta preparación: regresión de alta nocturna exclusivamente en COPY ya migrada, humo HTTP Next con adquisición de sesión doblada y permisos/Prisma reales de COPY, validación final del mismo SHA y publicación normal tras checks. Ningún humo local se presentará como navegación autenticada de Víctor; esa verificación corresponde a Claude/Víctor con su sesión existente.

## Auditoría previa · publicación detenida

La auditoría independiente readonly de las 18:52 encontró tres bloqueos adicionales fuera de los 37 fallos del TAP. Se detuvo sin corregirlos ni publicar. La nueva autorización escrita de las 18:58 permite ahora corregir los tres; esta parada se conserva como evidencia histórica:

1. `assembly.ts:508–518`: el añadido exige el principal literal3 y la instalación/escritura de derivados antes del turno P2. Un actor P2 originalmente válido distinto de 3, una guarda readonly o instalación ausente pueden lanzar al catch y evitar `runBudgetedWorker`. La cola opcional no debe bloquear el sincronizador nativo.
2. `derived-publication-jobs.ts:71–82`: el botón encola con `runtime_invalidated=false`; un job COMPLETED devuelve `pending:false` sin comparar la fuente. El pin nativo incluye datos bancarios de Dacast (`runtime-presentation-production.ts:89–99`), pero los nuevos AFTER cubren sólo revisión/eventos/contexto/Red. Un cambio de esa fuente sin revisión nueva deja aviso pendiente sin reencolado efectivo; el cron excluye COMPLETED. Falta una recuperación consistente dentro de la misma revisión, sin modificar productores ni guardas.
3. `derived-publication-worker.ts:23–25`: el rechazo de STAGING ocurre después del claim; éste ya puede modificar supersesión, attempts y lease. La exclusión Production-only debe preceder cualquier efecto.

La auditoría confirma intactos los productores y lectores nativos, tipos, proxy, next.config y prisma/schema frente a main. También PASS de binding SUMMARY `bloques-reader`, budgets/leases/CAS, paquete nativo preservado, OWNER literal3 sin fallback y segunda TX RR/RO independiente.

Baseline TypeScript medida de main exacto, con las mismas dependencias: 125 diagnósticos. Los 127 del candidato anterior eran esos 125 más los dos propios; no se usa la cifra informativa de 176 como sustituto de una comparación. Se cerrarán batería/tipos/build del mismo SHA local y el ensayo COPY ya iniciado, conservando los recibos; un resultado verde de esas pruebas no levantaría los tres bloqueos funcionales de auditoría. Sin push, PR, merge, DDL o despliegue en Production. Las asignaciones siguen paradas.

## Continuación autorizada · 18:58

Víctor autoriza expresamente corregir los tres bloqueos auditados, cada uno con su regresión. Sustituye la parada de las 18:52 para este alcance. La publicación sigue condicionada a batería completa y build del mismo SHA sin FAIL, SKIP justificados, cero diagnósticos nuevos frente a main medido, copia verificada de menos de dos horas, inversa ensayada y despliegue de vuelta atrás identificado. Si aparece otro problema no trivial, detenerse y avisar. Las asignaciones de noviembre permanecen PARADAS.

La regresión de alta nocturna en COPY terminó PASS: revisión 29 → 31, rollback íntegro de alta+enqueue, última publicación completa con aviso pendiente, DETAIL → SUMMARY → runtime, doce informes y cuatro proveedores finales vigentes. Noviembre, enero–noviembre y la decisión original quedan exactos; 258 tablas no derivadas preservadas. No se repite la alta ni se ejecuta en Production.

P2: el añadido durable sólo se intenta para el actor 3 ya autorizado por P2. La excepción local de imports, guards, instalación, turno o worker no evita el `runBudgetedWorker` original. Un SUPER_ADMIN P2 distinto de 3 no importa ni reclama la cola durable. El log contiene exclusivamente el código fijo `DERIVED_OPPORTUNITY_UNAVAILABLE`; Bearer, actor vivo, guardas, alternancia y parámetros originales siguen intactos.

Fuente dentro de la misma revisión: un job COMPLETED Production compara su checkpoint runtime con el pin nativo vigente bajo el lock corto de la cola. Si cambia, encola una nueva generación RUNTIME; los duplicados pendientes no comparan fuentes ni reinician attempts o lease. No prepara ni publica en el botón, no escribe fuentes y no introduce un motor en GET/cron. El nuevo AFTER INSERT/UPDATE/DELETE de movimientos bancarios afecta sólo Dacast de 2026 y los ocho campos exactos del pin nativo; cambios irrelevantes o no-op no reencolan. Conserva las funciones y guardas originales.

Worker Production: el gate síncrono de configuración precede el claim. STAGING o entorno ausente rechazan antes de importar Prisma o modificar supersesión, attempts, lease o timers. Se mantiene la defensa sobre la identidad del lease y el presupuesto de 215 s / lease de 245 s.

Regresiones offline específicas: 83 PASS, cero FAIL/SKIP (38 P2, 38 worker/adaptador y 7 fuente). Todos los tests originales se conservan. El nuevo SQL se aplicó en COPY con cinco triggers ALWAYS; su inversa real dejó las 261 tablas y funciones públicas exactas. Siete casos bancarios validaron cambios relevantes, cambio de pertenencia al pin, insert/delete y ausencia de invalidación en campos irrelevantes; cada cambio de fuente se revirtió íntegramente. La recuperación posterior se reanuda desde el error local de export del doble Prisma, sin repetir DDL ni movimientos.

Al congelar este candidato siguen pendientes el cierre de recuperación runtime COPY, auditoría focal, batería integrada/TypeScript/build del mismo SHA y humo HTTP Next con sesión doblada y permisos reales COPY. Los recibos finales privados fijan el SHA validado y no se atribuirá ese humo a la sesión autenticada real de Víctor. No hay nuevo push, PR, merge, DDL ni despliegue Production en esta preparación.
