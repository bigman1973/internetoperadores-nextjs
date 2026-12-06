# Rentabilidad · PR18 · casado Zoom y clasificación revisada · 06/12/2026

## Autorización y límites

Decisiones escritas de Víctor del 06/12/2026, 18:00 (Europe/Madrid): preparar staging y un PR selectivo desde main; PARAR antes de Production. Hace falta un nuevo «adelante» para fusionar o publicar. Production permanece en PR17, main `5b1ff85ad562c0543409730f7286ad71c4706b5a`, despliegue `dpl_CZ4dgMttN6n1ZeeBmczXFyhML65P`. No se reutiliza la autorización consumida de PR17.

## Cambios PR18

1. **Zoom**: IO revende licencias anuales West Telco. Basta el cliente final exacto, declarado o identificado por alias estructurado; cuenta/licencia/período NO son requisitos. El mapa confirmado por Víctor prevalece sobre OCR histórico. /122+/131→SERINZA, /387→SUARA y /169→SUPSA en febrero; /324→PSC en marzo; /353→CRITERIA en abril; /397→FCAC en mayo; /741→GESTORS en septiembre; /739→CONFUCIO en octubre. El coste completo se lleva al mes de la venta, sin mensualización. Once compras por 28.554,58 € se conservan; nueve compras casan con ocho ventas. /297 Sitges y /569 ampliación PSC Rooms conservan su mes y alerta. Semiconductores ZOOM26/5 y BME ZOOM26/9 mantienen coste desconocido; una compra futura BME de diciembre inequívocamente identificada se asignará a octubre, sin inventar importe. Candidatos ambiguos no se asignan por similitud ni se reparten.
2. **Margen prudente de Zoom**: las ventas sin compra acreditada siguen en ingreso/peso, pero se excluyen de la base del margen: Semiconductores 431,71 € en abril y BME 2.655,97 € en octubre, total 3.087,68 €. El margen de producto es subtotal de clientes con coste; no se presenta como margen completo ni se recalcula ingreso menos coste parcial. Desconocido no equivale a cero. Estados de casado y revisión contable son distintos.
3. **Telefónica**: AC006 y AC021 permanecen íntegramente en IO. Ajuste de reimputación a Draxton = 0. Escenarios A/B descartados; revisión antigua de staging archivada como NO vigente. La vista Draxton telecom separa cuota GGCC, facturación ligada, coste del módulo observado/estimado y TE+TM recibido, con advertencia de NO adición. Desde abril cuota GGCC 6.429,04 €/mes; documentación vinculada no equivale a devengo ni certifica conciliación de todas las cabeceras.
4. **DRAX26/24**: censo exacto PK 6247/ISP 52321 de 3.027,07 € excluido del ingreso, con motivo, sin borrar. PK 8057/ISP 52325 de 3.164,07 € incluido una sola vez: 3.027,07 € recurrente telecom 5757 y 137,00 € telecom puntual dentro de Draxton. No se envían 137 € a Instalaciones. La excepción de falsos cruces de espejos exige ambas cabeceras/identidades/importes exactos; conflictos generales, FK y terceros siguen en cuarentena. Abril: sin clasificar 0; ingreso total −3.027,07 €.
5. **IT 5125**: no forma parte de IT fuera de Draxton; está representado en el ledger Draxton y no se vuelve a sumar allí. Enero/febrero IT externo queda 943,16 €/mes y coste desconocido. La fórmula residual existente devuelve 5.166,67 €/mes a IO; no es facturación nueva y el total de ventas no aumenta.

Motor `2026-12-06.business-blocks-v9-pr18-invoice-classification`; nuevas claves aíslan cachés PR17/PR18. Proyección y DTO públicos con allowlists estrictas; no se publican filenames, pistas OCR, documentos privados, decisiones internas ni costes individuales. UI de detalle PR18 diferida y limitada a modo real con motor PR18; no aparece sobre informes PR17 aunque el código esté desplegado.

## Copia y alineación nativa de staging

Copia nueva `20261206pr18stagepre`: 17:07:05.717Z–17:08:50.486Z; 107.476.337 bytes; SHA-256 `f8b0408f9391f2437bafa5492efa846c69fe08a9529a14212d2d250164d29a39`. Archivo custom con TOC legible y checksum; no se afirma una restauración que no se ha realizado. La copia Production PR17 ya restaurada local se conserva para el ensayo sin red.

Alineación staging aplicada de forma acotada: dos compras Westelco faltantes /739 y /741 desde la copia LOCAL, sin URLs, IDs OneDrive ni acciones externas; doce snapshots PROYECCION nuevos con `store.saveSnapshot`, conservando versiones. Ventas 4.316 y espejos 4.316 sin cambios; recibidas 940→942; snapshots 56→68. Sin cambios de usuarios, actividades CRM o tareas. La paridad financiera posterior se debe medir con lectores nativos, no se presume ni se fabrica copiando cachés de otro entorno.

## Validaciones y entrega

- Pruebas PR18 enfocadas, SQL local y baterías ampliadas se registran por separado; el recibo final identifica el commit compilado y los totales efectivos, sin presentar omisiones opcionales como pruebas ejecutadas.
- Ensayo REALIZADO sobre copia restaurada local: lectores/publicadores EXACTOS de la candidata main, doce resúmenes y veinticuatro detalles (real/contratado), paridad nativa completa y 12/24 HIT, sumas mensuales/acumuladas, bolsa estimada 8.587,60 €/mes y diciembre ABIERTO fuera del acumulado ene–nov. Se compararon 257 huellas: 255 tablas fuente intactas y solo dos tablas de caché derivada modificadas. Unix socket local, cero conexiones remotas, sin otros Prisma ni transacciones sustituidos. Recibo privado `20261206-pr18-local-native-caches-v1.json`, SHA-256 `f4e66050eb7c4d03d236995a2df2759f5008fb0355625a1229eb9c12e4c69370`.
- Staging: resumen y detalles preparados con sus propias fuentes nativas, comparación financiera frente al ensayo local, publicación explícita de cachés por CAS/fence y comprobación HIT. No copiar payloads financieros de la copia Production como cachés staging.
- `pnpm build` limpio, Node 22.23.4 y dependencias propias sin upgrades antes de cada push. Candidata selectiva desde main: solo PR18, sin pilotos/editores/material ni revisión antigua exclusiva de staging. Sin migraciones, nuevas variables, excepciones del check ni cambios de guardas.
- El check global de áreas de staging arrastra la migración ajena `20261202_area3_easy_auto_ventana_20261125`, rechazada por `NEW_MIGRATION_REQUIRES_AREA_PREFIX_AND_ADDITIVE_SQL`: no se relaja ni modifica. La candidata selectiva debe pasar áreas sobre main.
- Entrega financiera enero–noviembre: IO después de personal, consolidado antes/después de personal PR17→PR18 y Zoom por cliente. El acumulado es suma de meses a céntimos. Coste Zoom anual conservado no implica delta cero de margen: hay reclasificación IT/DRAX y ventas Zoom con coste pendiente excluidas del margen.
- Verificar SHA/READY/alias de staging y humo anónimo sin 5xx. Capturas y pruebas autenticadas: Claude/Víctor con sesión existente; no crear usuarios ni sesiones.

## Rollback y parada antes de Production

Staging previo: commit `582d92e8b24e2080b19fda6d67d352ae6ff8e51f`, despliegue `dpl_EHxfjw8K4LCXUWRmBfPy4vrGTF7i`. Ante fallo del nuevo despliegue, restituir alias al previo. Sus cachés y snapshots permanecen; el motor anterior ignora las nuevas claves. La alineación de fuentes es intencional y no se deshace por una mera diferencia informativa; una eventual restauración de la base requiere valorar las escrituras posteriores y autorización, nunca se ejecuta automáticamente. No hay DDL PR18 que revertir.

Para una futura publicación Production: nuevo «adelante», copia NUEVA verificada/restaurada justo antes, PR normal con checks verdes, cachés nativas y rollback al despliegue PR17 identificado. NO fusionar ni publicar en esta tarea sin esa orden.

Sin ISP escritura, CRM ISP-manda ejecutado por scripts, Brevo, correos, Azure, bancos, cobros, variables Vercel, nuevos cron/diarios/reintentos ni acceso a `scheduler.env`. La revisión nocturna ya programada se mantiene independiente y solo lectura. PDF histórico, alarma e informe de horas siguen aparcados.

## Comprobaciones adicionales durante preparación

La primera preparación nativa de los doce resúmenes staging coincide a céntimos con la simulación offline en ingreso, coste conocido/estimado, margen, bolsa y base/exclusión de margen de IO, Draxton, IT y consolidado. IO después de personal: junio 7.499,00 €, noviembre 6.055,23 €. Esto valida la foto, no afirma aún publicación/HIT del nuevo motor.

SQL local explícito: clasificación 7/7 y Zoom 14/14 correctos, sin omisiones. La extracción del basename usa `chr(92)` y no literales escapados incompatibles con el léxico raw existente; no se modifican guardas. Las pruebas históricas de privacidad aceptan únicamente el SELECT Zoom exacto que proyecta basename y claves Cliente/Referencia filtradas de líneas; siguen rechazando OCR entero, columnas privadas, SELECT estrella, ampliación de claves y omisión de límites. Regresión de 27 variantes negativas y 51/51 tests de lectores/subgrupos correctos. El corpus de transporte antiguo PR17/v8 no se reetiqueta: para la validación final se genera un corpus PR18/v9 desde la salida del ensayo nativo local y se contrasta con los doce resúmenes independientes de staging.

## Corrección exclusiva de presentación staging

La paridad nativa de detalle detectó en enero una diferencia exclusivamente en cuatro posiciones de `notices`: el lector normal reconstruía los avisos desde la foto original y perdía los avisos Zoom proyectados de PR18. Se cambia solo `report.notices` por `projected.notices` en el adaptador legacy staging; condición y mensaje legacy se conservan. No se copia esta rama específica al lector main, cuyo ensayo completo ya pasó. Regresión VM: siete casos, tres fallaban antes y siete pasan después. Comprobación RO real posterior de enero: reporte público íntegro y hash exactos, diecinueve dependencias intactas, cero escrituras de fuentes/cachés/sesiones y cero conexiones Production. La paridad anual restante y contratado siguen como comprobación obligatoria antes de publicar las cachés staging; no se relaja el comparador.
