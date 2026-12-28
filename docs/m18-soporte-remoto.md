# M18: descargas de soporte remoto

Ámbito: staging y Preview. La publicación en producción necesita un «adelante» posterior de Víctor; este trabajo no lo concede.

## Originales y alojamiento

Los seis instaladores se recuperaron del adjunto original `OneDrive_2026-05-25.zip` que Víctor aportó a la tarea WEB el 25/05/2026. El ZIP de 178.411.249 bytes se descargó íntegro y pasó su comprobación interna. No se descargaron sustitutos de otros sitios ni se ejecutaron los instaladores.

La carpeta histórica se llamaba `Rustdesk/APP Client`; el DEB declara `sat-internetoperadores` versión 1.4.6. Esa información no demuestra por sí sola la configuración personalizada, firma o seguridad del producto. La procedencia acreditada es el adjunto de Víctor. El MSI `SAT_IO-WIN(MSI).msi` se renombró a `SAT_IO-WIN-MSI.msi` sin cambiar su contenido.

Los archivos están en `public/descargas/soporte-remoto/`, forman parte del despliegue Vercel existente y se sirven como estáticos, sin función de descarga ni proyecto gratuito de almacenamiento aparte. Los seis botones de `/soporte` usan rutas relativas del mismo dominio. Se añaden `attachment`, `nosniff` y revalidación. No se creó cuenta ni almacenamiento adicional.

El manifiesto canónico es `lib/soporte-remoto/manifest.json`. También se publica `SHA256SUMS.txt` junto a los archivos.

| Archivo | Bytes | SHA-256 |
|---|---:|---|
| SAT_IO-ANDROID.apk | 48401766 | `497e773d23968f804a10f600de939a2e7a03457959aa59f67b165ee7ba02fcaa` |
| SAT_IO-LINUX.deb | 23139988 | `b189c5b05b152ab8cf0433abe3aee5ae906b4b3b82791709b502c985993619f1` |
| SAT_IO-MAC_ARM.dmg | 24182709 | `e1c1dc6d7d0e409be3ea18ed67db5bc90422ce45ac6e546f4755bad38507d284` |
| SAT_IO-MAC_X86.dmg | 30095258 | `edcdfe1f5d9779c86faad354dcc3e208443270a9ad3d4ce2b1b228021ff68d4a` |
| SAT_IO-WIN-MSI.msi | 24686592 | `e56361c69312ce392c60586eb1a93c577c90df5079e994e2dfe56a72f25edf9e` |
| SAT_IO-WIN.exe | 27904024 | `0d2b3bd641096e1e17ddbd8bab4d1ffe9657f852307f656cf3127eade78aed1f` |

## Comprobación HTTP

La primera Preview del commit `6509f117342d01c3c1d950b6c2ded1f66233ee2f` quedó READY. El 28/12/2026 se verificaron la página con los seis enlaces propios, seis HEAD 200 con tamaños exactos y seis GET completos con SHA-256 idénticos al manifiesto. Las pruebas usan la puerta Basic nativa existente de staging; sin autenticación la redirección a `/acceso-staging` es esperada y no equivale a un instalador correcto.

`scripts/check-soporte-remoto.mjs BASE --sha256 --output=RUTA` realiza esa comprobación de sólo lectura. La credencial opcional `SUPPORT_DOWNLOAD_STAGING_AUTHORIZATION` sólo se permite sobre el origen canónico Stage o las Previews del proyecto propio, sin redirecciones ni valores en el informe. Una comprobación HEAD acredita estado y tamaño, no el hash del cuerpo: el SHA-256 remoto sólo se acredita al realizar el GET completo.

No se han instalado ni abierto los programas en los seis sistemas operativos. HTTP y hash correctos no son aceptación funcional del cliente SAT.

## Monitor y M3

M18 es el único dueño del monitor; M3 revisa su integración de sólo lectura. El endpoint es `GET /api/cron/soporte-remoto-check` y sólo admite origen, entorno y rama staging exactos, sandbox aislado, ausencia de actuación y ventana de escritura abierta. Conserva todas las otras guardas del proxy y exige el Bearer Stage existente `RENTABILIDAD_STAGING_CRON_SECRET`; no abre cron vecinos ni producción.

El ejecutor valida primero la configuración aislada y la identidad SQL real `io_staging_finanzas`. Usa exclusivamente las seis URLs canónicas de staging del manifiesto. Cada HEAD tiene timeout de ocho segundos, no sigue redirecciones, no descarga cuerpos y exige HTTP 200, longitud decimal exacta y contenido no HTML. Utiliza la credencial Basic nativa ya existente a través de `SUPPORT_DOWNLOAD_STAGING_AUTHORIZATION`, exclusivamente del servidor y sin incluirla en recibos, errores o logs. No crea usuarios, permisos, sesiones admin ni modifica Azure.

Cada intento deja un recibo append-only en `sync_logs`, fuente `m18-soporte-remoto`, tipo `check`. Esquema versión 1, entorno staging, día Madrid, inicio, fin, seis resultados únicos y resultado derivado. Los resultados guardan nombre, bytes y SHA-256 de referencia, HTTP observado, bytes observados y código acotado. No se guarda el hash como si se hubiera calculado por HEAD. No hay nueva tabla ni migración.

M3 añade el proceso `support-downloads`, «Descargas de soporte remoto», sólo en staging. Lee el último intento, no el último éxito, por fecha e id descendentes. Valida el recibo contra el manifiesto y sólo hace SELECT, nunca HEAD, correo ni escrituras al abrir el panel. Fallo HEAD comprobado: rojo inmediato. Sin recibo, recibo inválido o fecha futura: ámbar. Un éxito pierde el verde a las 30 horas y queda rojo si supera 54 horas. El fallo del adaptador nuevo no derriba los seis procesos ni los cinco grupos de avisos anteriores.

Cuando hay fallo, el backend intenta un correo agregado a `sat@internetoperadores.com`, con prefijo `[STAGING]`, mediante el transporte Graph existente. Antes de llamar al proveedor reserva una clave única diaria en `sync_logs`, tipo `mail`; un éxito HTTP de las descargas no consume esa reserva. Los replays y la concurrencia no duplican el primer aviso diario. `SENT` significa aceptación HTTP 200/202 del proveedor, no entrega acreditada. `FAILED` y `UNCERTAIN` quedan visibles y no provocan reenvío ciego. Una reserva incierta tras caída exige revisión manual. La caída de DB impide enviar sin recibo.

### Programación diaria: pendiente

El runner independiente es `scripts/run-soporte-remoto-staging-daily.cjs`, dirigido únicamente al endpoint canónico Stage. No es un scheduler instalado. No se modificó el contrato ni el runner de Rentabilidad.

WEB y M2 no han acreditado un ID/dueño/invocación diaria activos para la ScheduleTask 04:00 mencionada en la documentación antigua. Un documento, un cron en Git o una ejecución manual no acreditan ejecución automática. Vercel Cron se ejecuta en producción, por lo que no se añadió uno para simular programación de staging. El resumen de WEB a las 08:00 permanece de sólo lectura.

Para cerrar este punto hace falta un invocador independiente autorizado, limitado a Stage, con ID, dueño y primera ejecución automática verificables. Hasta entonces el monitor se puede probar manualmente, pero **la comprobación diaria no está acreditada**. Tampoco se acredita un correo real a SAT con pruebas sintéticas o un transporte Preview simulado/desviado.

### Prueba manual trusted Stage 1 (TEST, no LIVE)

La entrada explícita `executeSupportDownloadOperatorTest` se invoca desde código trusted, el CLI `scripts/run-soporte-remoto-staging-operator-test.ts` o la alternativa backend trusted descrita abajo. No existe selector de escenario en query, cabecera ni flag global. El handler, la guarda y el runner LIVE conservan su contrato. El CLI no carga `.env`, no acepta argumentos y exige terminal interactivo y confirmación literal: `CONFIRMO M18 STAGING TEST: 1 SIMULADO + 5 HEAD REALES + CORREO SAT`. Su eventual invocación autorizada usa `node --import tsx scripts/run-soporte-remoto-staging-operator-test.ts` desde el repositorio con el entorno Stage ya provisto de forma segura; **no se ha ejecutado ese CLI real en este recorte local**.

Antes de cargar Prisma o hacer I/O externo valida el Stage actual, el DSN aislado y la identidad SQL real. Conserva un snapshot privado de configuración y bloquea cambios durante el intento; comprueba de nuevo identidad/configuración dentro de cada escritura y antes del correo. El CLI crea un cliente Prisma propio sólo tras la confirmación y lo desconecta en `finally`. No instala scheduler ni agrega servicios.

La seam del comprobador vigente devuelve únicamente un 404 sintético para el archivo literal `SAT_IO-ANDROID.apk`, sin pedirlo por red. Los otros cinco archivos canónicos sí pasan por los HEAD habituales, con sus límites y credencial nativa, sin descargar cuerpos. En las pruebas locales esos cinco HEAD también se inyectan: ningún resultado local acredita red real. El recibo TEST es versión 2, `mode: TEST`, escenario literal `STAGE1_FIXED_404`, filename fijo, UUID v4 `runId`, `realHeadCount: 5`, `syntheticCount: 1` y procedencia por resultado `SYNTHETIC_404`/`HEAD`. `ok` siempre es falso. `scenarioPassed` sólo es verdadero si los otros cinco HEAD son correctos; sus fallos nunca se ocultan.

El parser conserva el discriminante y rechaza contratos mixtos, campos extra o procedencia incoherente. LIVE mantiene su forma versión 1, seis resultados y resultado derivado; su parser ahora exige las claves exactas en lugar de borrar campos desconocidos que pudieran ocultar TEST. El check TEST tiene ID `m18-check-staging-test-DAY-RUNID`, es append-only, `estado: FAILED` y `registros: 5`. M3 lo muestra rojo, `TEST: fallo simulado`, cinco filas y detalle de un resultado simulado más cinco HEAD reales. No envejece a verde: sólo un nuevo LIVE correcto con los seis HEAD reales acredita recuperación. El lector sigue haciendo sólo SELECT y no cambia los seis procesos ni los cinco grupos de avisos anteriores.

El correo TEST reutiliza from/to `sat@internetoperadores.com`, prefijo `[STAGING][TEST]` y texto explícito de un simulado más cinco reales. Se reserva primero `m18-mail-staging-test-DAY` en `UNCERTAIN` y luego se crea el resultado relacionado `m18-mail-staging-test-DAY-RUNID-result`. Ambos son CREATE append-only: la reserva nunca se actualiza. Cada recibo conserva modo, escenario, filename, día, runId, checkId, reservationId y fase. El lector valida literalmente el ID por fase/día/runId y muestra etiqueta TEST y fecha; no admite IDs arbitrarios ni IDs LIVE para recibos TEST.

El transporte Graph compartido admite un observador opcional de fallos que recibe sólo códigos cerrados. TEST lo usa para evitar que los logs históricos del transporte impriman errores raw en el CLI. Sin observador, todos los correos existentes conservan su comportamiento y diagnóstico; no cambian autenticación, destinatarios, endpoints ni solicitudes a Azure. El cliente Prisma del CLI no habilita logging y también se desconecta si su carga termina después del deadline.

La reserva TEST es diaria e independiente de `m18-mail-staging-DAY` de LIVE. Sólo `P2002` en la reserva acredita deduplicación; cualquier fallo previo impide enviar. Tras un envío incierto o un fallo al crear el resultado, la reserva durable queda UNCERTAIN y no hay reenvío ciego. El mismo runId no sobrescribe su check; un replay con él se rechaza al persistir, sin enviar. El CLI sólo devuelve código 0 si los cinco HEAD son correctos y el proveedor acepta el correo TEST; código 2 si falla el escenario o el correo queda fallido/incierto/deduplicado, y código 1 para guardia/persistencia/cleanup. Ninguna salida incluye secretos ni errores raw. Aceptación 200/202 no es entrega.

### Alternativa mínima: TEST trusted desde Backend Stage

`POST https://staging.internetoperadores.com/api/cron/soporte-remoto-test` es una entrada exclusiva trusted para la prueba manual autorizada, no un endpoint público ni un selector del monitor LIVE. Sólo admite Preview de la rama literal `staging`, sandbox `1`, ventana no readonly y el origen/ruta exactos. Rechaza query, actuación, impersonation, Next Action, contenido de cuerpo, transfer-encoding y content-length distinto de cero. NextRequestAdapter conserva un stream en un POST nativo vacío: sólo con longitud cero y sin content-type puede continuar; después del Bearer, el handler exige EOF con plazo de un segundo antes de cargar el motor. Bytes, incluso con framing cero declarado, o un stream pendiente impiden cualquier import de DB/Graph. No exporta GET ni HEAD. Exige el Bearer `RENTABILIDAD_STAGING_CRON_SECRET` de al menos 16 caracteres, sin CR/LF y comparado en tiempo constante antes de cargar el motor, DB o Graph.

El backend llama al motor PR95 con la confirmación constante propia, sin argumentos del caller: un 404 simulado fijo, cinco HEAD y correo SAT TEST con reserva diaria TEST separada. La respuesta sólo proyecta el outcome propio; los errores externos se redactan como 503 y todas las respuestas usan no-store. El proxy sólo amplía su excepción M18 en los dos bloqueos cron/external existentes con el OR de las dos guardas. No añade early return ni altera readonly, ACL, cookies, usuarios o la puerta Azure/Basic previa.

Esta alternativa usa el entorno ya provisto al backend: no extrae credenciales sensibles de Azure ni cambia Azure o variables de entorno. Clasificación de superficie: API cron trusted Stage, fuera de admin/empleado/peticiones; el inventario A4 exigido por el build sólo registra esos tres ámbitos, por lo que no se añade descriptor baseline ni grant. Aquí sólo se han preparado código y pruebas locales con dobles; no se ha invocado el endpoint, DB, HEAD real ni correo real. No acredita envío o entrega a SAT, ejecución diaria, despliegue, build ni integración. A4 integra PR95 antes del nuevo PR; M3 revisa la lectura y las fronteras de build/push se coordinan aparte.

## Inventario de enlaces externos

Auditoría estática sobre `d0d4748c3fa5b19f20d53e5e60126401de612676`, 28/12/2026: 1.824 archivos fuente/PDF, 432 APIs, 119 hostnames y 58 destinos HEAD únicos. No incluye contenido dinámico de DB, destinos de variables privadas ni servicios autenticados.

| Referencia | Resultado y alcance |
|---|---|
| Seis antiguos enlaces en `app/soporte/page.tsx` a `gjdfjawxpneglbivplfs.supabase.co` | NXDOMAIN A/AAAA; corroborado en Google y Cloudflare. Sustituidos por archivos del dominio propio. |
| `app/api/cron/keep-supabase-alive/route.ts` y su entrada de `vercel.json` | Referencia heredada al mismo Supabase desaparecido, cada tres días. No es el monitor nuevo ni una dependencia de las descargas reparadas. Se inventaría para retirada coordinada; no se activó ni se cambió su cron de producción en este trabajo Stage. |
| `lib/contrato/template.ts:357`, `www.usuariosteleco.gob.es` | DNS válido; HTTPS falla por certificado que venció el 16/12/2025 23:59:59 GMT. No se desactivó TLS ni se cambió el enlace sin confirmar sustituto. |
| `lib/propuesta/generar-pdf-html.ts:534,718`, correo `david.perez@internetoperadores.es` | Dominio con SERVFAIL corroborado en dos resolutores. No demuestra caducidad ni se probó entrega SMTP. Pendiente confirmar destinatario correcto. |

No se encontró otro NXDOMAIN en los hosts inspeccionados. Cisco/Gartner/NBER con HTTP 403 y Graph con 405 no se clasifican como caducados. Un 404 en la raíz de una API tampoco demuestra que sus recursos hayan desaparecido.

Fuentes de las limitaciones Vercel: [límites](https://vercel.com/docs/limits) y [gestión de cron](https://vercel.com/docs/schedules/cron-jobs/manage-cron-jobs).

## Límites de entrega

Build, pruebas sintéticas, verificación Preview y verificación Stage son evidencias distintas. El primer build sin `DATABASE_URL` falló y se conserva como tal; el segundo build con destino Stage aislado terminó con código 0. La configuración previa `ignoreBuildErrors` no se modificó: un build correcto no equivale a TypeScript global sin errores.

La integración sigue PR normal a `staging`, CI vigente y revisión rápida, sin push directo. Tras READY debe comprobarse el dominio Stage y verificarse la fila real de `desarrollo_historial`, con deduplicación. Una GitHub Action en SUCCESS que omite INSERT no acredita historial.
