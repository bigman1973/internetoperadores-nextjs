# PR25 · conciliación de proveedores y Red propia

## Autorización

Víctor autorizó preparar PR25 el 09/12/2026 a las 18:49:45 CET, exclusivamente en staging. Production permanece en PR23b, SHA `3a560a3cd72ce8ac5ab12c21383fb7c1a82f8ad5`. No existe autorización para una publicación Production ni para escribir en ISP. Las autorizaciones anteriores están consumidas.

El trabajo parte de staging `78bddba15b6f647db6c84625c01727abd548902a`. Se conservan las diferencias históricas entre staging y Production. No se refrescan fuentes ni se cambian cifras para forzar su igualdad. La verificación compara cada entorno con su propia base.

## Conciliación por proveedor

La página `/admin/rentabilidad/conciliacion` y su API están registradas como superficies de staging. Cada lectura y escritura verifica usuario activo SUPER_ADMIN, sin actuación ni identidades delegadas. Las escrituras exigen mismo origen, cuerpo JSON acotado, fuente vigente y versión/huella esperadas. El actor y la fecha proceden del servidor.

Los cuatro proveedores son Zoom / West Telco, Datos 101 / Cloud 101, Acens y Google Workspace. Las líneas proceden de facturas recibidas nativas y su detalle. El detalle OCR se distingue y no se suma al nativo. Una cabecera sin desglose sigue identificada como tal. Los importes son bases sin IVA; las ausencias y discrepancias no se convierten en cero.

Las decisiones de contrato, uso interno o sin venta se guardan en un registro aditivo append-only separado. Las reglas repetibles usan una firma exacta de referencia o dominio, vigencia y versiones. Una firma ambigua no crea una asignación automática. Las facturas originales no se editan ni se mueven de producto por asignar un coste.

La parte cubierta de un pool proporcional se sustituye por la asignación real validada. El residuo conserva su reparto y etiqueta. El presupuesto del origen impide añadir dos veces una línea, perder costes internos o sumar un coste manual encima del coste anterior. Una asignación de Datos 101 puede apuntar a un contrato Red propia sin reclasificar su producto.

Zoom conserva el coste íntegro al mes de la venta por cliente final, sin mensualizar, y presenta ventas y compras del ejercicio. Google permite introducir metadatos y líneas de una factura con base reconciliada y confirmación explícita. La carga no inventa el número de un documento ausente ni duplica un documento nativo.

Resolver o reabrir una alerta requiere motivo y crea una versión auditada. La resolución administrativa no modifica costes ni ventas ni acredita que la irregularidad económica haya desaparecido.

## Red propia por proveedor

Rentabilidad → Por producto → Red propia incorpora filas para Templus, XOC, Cogent, RIPE y DE-CIX. Cada fila presenta contratos y clientes únicos, ingreso de esos contratos, coste completo de esos contratos, coste del componente seleccionado y margen en euros y porcentaje.

Un contrato que usa XOC y Cogent aparece en ambas filas. El aviso «No sumar filas» es obligatorio. El detalle se ordena por margen porcentual ascendente; ingreso cero muestra porcentaje sin dato. La vista anual suma los meses publicados y cuenta identidades únicas, sin multiplicar cuotas. Sin evidencia de DE-CIX, la fila no inventa usuarios ni coste cero.

## Validación y entrega

Se exige identidad de las cifras anteriores cuando no hay asignaciones nuevas; pruebas de céntimos, presupuestos, idempotencia, versiones y fuentes obsoletas; negativas de permisos, origen y Production; inventario administrativo; chequeo de diagnósticos de los archivos cambiados; y `pnpm build` antes del push staging. No se declara TypeScript global verde si conserva diagnósticos heredados.

El resultado efectivo, SHA, READY, migración staging y asiento único de `desarrollo_historial` se anotarán al finalizar. No se guardan asignaciones reales ni se resuelven alertas por cuenta de Víctor durante las pruebas. Los ensayos con escrituras se limitan a pruebas aisladas que no dejan decisiones reales.

Las capturas solicitadas usan componentes React reales y datos nativos de staging en un render local con HTTP bloqueado. No acreditan una sesión autenticada. La revisión visual autenticada corresponde a Víctor/Claude con su sesión existente. No se crean usuarios ni sesiones de pruebas.

## Resultados efectivos · 09/12/2026

La batería completa final contiene 728 pruebas: 727 PASS, 0 FAIL y 1 SKIP. El inventario administrativo pasa. Las pruebas y TypeScript terminaron con fuentes estables y la misma huella de código `a82c1d37bd0410afad156184197e19831681d6d71b910f5fc31519ab9353cd9a`. TypeScript conserva 175 diagnósticos globales heredados y ninguno en archivos modificados o nuevos. No se declara TypeScript global verde.

Los arneses anteriores se adaptaron al nuevo hijo RedProviderTable y al lector de conciliación. Se conservan las aserciones financieras y de privacidad; el componente nuevo tiene pruebas propias. El buscador de conciliación mantiene altura normal dentro de etiquetas verticales. El detalle de proveedores es una región desplazable accesible, para conservar visibles los cinco proveedores.

El SQL exacto pasó 61/61 casos en PostgreSQL 17 aislado, incluida reversión y ausencia final del namespace. Su SHA-256 es `12ce0d3cb0145b30911570a89ac570ec1499e9fdc5670bcdd59e885c3c1fd641`. En staging se ensayó DDL vacío → verificación → ROLLBACK → ausencia y después se aplicó exactamente ese DDL y COMMIT. Finalizó a las 19:44:36 CET con tabla vacía y ambos triggers ALWAYS. No se reaplica la migración. Los conteos y huellas de versiones, líneas, snapshots y resúmenes fueron idénticos antes y después; cero decisiones, reglas o documentos guardados.

Las 17 pruebas puras de Área 3 pasan. La puerta completa de publicación sigue bloqueada por la migración histórica `20261202_area3_easy_auto_ventana_20261125` y por la ausencia de evidencia de restauración Production en modo local. El SQL nuevo supera su control lexical. No se modifica el baseline, no se relaja ninguna guarda y este trabajo no prepara un merge ni una publicación Production.

La lectura real de staging posterior al esquema devuelve persistencia disponible e historial vacío en los cuatro proveedores: Zoom 14 líneas, Cloud 101 129, Acens 71 y Google cero. Los contratos candidatos incluyen todos los productos. El ledger vacío mantiene exactamente las cifras, los objetos publicados y las alertas previas; resolver una alerta tampoco cambia finanzas. Los ensayos de asignaciones se ejecutaron sólo en memoria y corpus privados.

Zoom presenta el casado previo PR18 como observado, versión cero, sin convertirlo en una decisión nueva. Hay 12 líneas casadas de 14 y 683,00 € sin casar (/297: 404,73 €; /569: 278,27 €). /741 se coloca en septiembre y /739 en octubre. No hay reparto entre doce meses. El destino venta nativa sólo existe para Zoom; una nueva asignación exige venta vigente y cliente coherente. Los casos ambiguos o sin importe quedan bloqueados; no se inventan contratos mensuales ni repartos multidestino.

Datos 101 permite asignar el coste de una VM al contrato 4744 sin cambiar su producto Red propia. El corpus prueba la sustitución por 712,07 € para Castillo y Gaspar y la conservación del presupuesto completo del proveedor. No se ha guardado esa asignación real: corresponde a Víctor revisar y decidir desde el panel. Las firmas duplicadas no generan reglas automáticas.

Google conserva noviembre en 1.009,40 € estimados, procedentes de la referencia histórica del Excel «Coste por mes», L30 de octubre. Ningún mes de 2026 tiene documento Google cargado; número, cuenta, período y cantidad de facturas son desconocidos. Se entrega una lista de huecos de cobertura, no doce facturas inventadas. La carga admite metadatos y líneas JSON/CSV, no PDF; varios documentos confirmados sustituyen la estimación una sola vez.

Las cuatro capturas se generan con componentes reales y datos nativos staging, HTTP bloqueado y canWrite=false. Incluyen todas las líneas filtradas de Datos 101 noviembre y Zoom anual, y los cinco proveedores con XOC o Cogent desplegado. El rótulo visible identifica render LOCAL no autenticado y SHA. Las fuentes son los WOFF2 del repositorio. Las capturas autenticadas siguen reservadas a Víctor/Claude con su sesión existente.

Tras `pnpm build` se hará un único commit convencional y push exclusivamente a staging. El SHA, READY, humo anónimo y asiento deduplicado de desarrollo se acreditarán en el recibo privado de cierre. No se cambia Production, ISP, Azure, bancos, correos, scheduler, secretos ni usuarios/sesiones.

El build obligatorio terminó a las 19:58:16 CET con PASS, conexión staging read-only y fuentes estables. Su huella de código coincide con pruebas y TypeScript. No se cambian dependencias ni configuración para ocultar diagnósticos heredados.

## Ampliaciones de Víctor · 09/12, 22:20–22:55 CET

Estas ampliaciones permanecen exclusivamente en staging. PR25 original quedó publicado allí como `67b0d3dc181f3f5bf62d37081a3ec3c529dbcc3a`. Production conserva PR23b; no se han reabierto autorizaciones consumidas.

La regla de las 22:49 sustituye el reparto proporcional descrito arriba. Toda línea de los cuatro proveedores sin cliente asignado queda en «Estructura grupo LFGD», pendiente de asignar. Los destinos de persistencia conservan su identidad técnica; la UI cambia el nombre de uso interno. No se crea un producto ni un contrato ficticio de estructura. El coste del grupo se conserva una sola vez; los costes de estructura salen de productos/clientes y del bloque IO, con desglose mensual y acumulado cerrado separado debajo del total.

El lector de conciliación consulta los cuatro proveedores incluso con historial vacío. Las asignaciones nativas de Zoom observadas en PR18 conservan su cliente y mes de venta. Las fuentes obsoletas, importes desconocidos y presupuestos estimados permanecen visibles y pendientes. El presupuesto completo de una factura con fragmento histórico de cabecera no se suma de nuevo a sus líneas OCR. Las vistas publicadas transportan el mismo overlay opcional, con hash y validación estricta; Production rechaza ese overlay.

VEN/066384, Datos 101 noviembre, conserva base 1.663,58 €. La propuesta inicial de Víctor identifica 712,07 € para Castillo y Gaspar, 142,06 € para Borges y 809,45 € para estructura. Son una simulación inicial: no se han guardado asociaciones a contratos por cuenta de Víctor. Los contratos candidatos 4744 y 5776 no se reclasifican automáticamente.

El diagnóstico de cantidades confirma que el CSV 299 toma PRECIO como importe de línea. Las 1.415 líneas de noviembre son referencias legacy sin identidad de factura. Las 346 cabeceras nativas mantienen exactamente 63.208,97 € base, igual al consolidado. El núcleo decimal nuevo exige cantidad, semántica del descuento y neto comprobable; no supone cantidad uno. Una repetición se identifica por factura y línea, no por importe. No se reimporta 364,50 € encima de la referencia 8,10 € del contrato 3981.

La primera candidata incorpora el preset diagnóstico cerrado `billed-lines-v1`. Solicita sólo GET por el puente desde el servidor staging, sin reintentos, importaciones, recálculos, credenciales exportadas ni ejecución del diario. Conserva todas las líneas de cada página acotada, estados ausente/null/vacío, campos económicos literales y límites atómicos. El censo y la semántica de detalle deben verificarse después de READY antes de aplicar la sustitución de ingresos. La comparación completa antes/después y las diferencias finales >5 € aún dependen de esa lectura.

Dacast tiene un cargo bancario nativo de 1.834,58 € en la convención EUR del panel, fecha valor 27/10/2026 y tarjeta declarada terminada en 6440. El movimiento no está conciliado ni vinculado a una factura. La factura recibida guardada es 231001 del 08/10; Víctor declara 231328 del 26/10, 1.980 USD y vigencia 26/10/2026–26/10/2027. Se conservan ambos orígenes separados. La confirmación expresa de Víctor a las 23:22 sustituye la etiqueta ESTIMADO anterior: coste REAL del servicio en octubre 2026, Dacast 1.781,15 € más comisión 53,43 €, total 1.834,58 €. Esta comisión está incluida y no se suma otra vez. La confirmación acredita el coste del servicio, no una conciliación bancaria ni la equivalencia entre las dos facturas. No se inventa un cambio USD/EUR ni se convierte la base nativa sin moneda en EUR real.

«Servicio anual · TV streaming (Dacast)» presenta la licencia 4922 de 2.000 € en octubre y el soporte 4923 de 100 €/mes. El plan anual de 3.200 € se distingue de la facturación realizada del ciclo. El margen de referencia sólo descuenta el coste de licencia asociado, antes de Templus, personal y otros costes. La participación Templus se lee de las fuentes del mes de cada contrato; no se fija 7,28 € para todo el año ni se retira sin evidencia de uso de red. Renovación 26/10/2027 y próxima factura de licencia en octubre de 2027, con fechas de inventario de avisos 60/30 días para el roadmap. No se ha creado la alarma completa ni automatización.

La lectura real acotada del adaptador Dacast pasó contra staging en transacción repeatable-read READ ONLY. El primer ensayo detectó el tipo texto de los identificadores nativos; se corrigió el cast del lector, sin modificar esquema ni datos. La tarjeta anual sigue siendo contexto no aditivo. La sustitución financiera se integra por separado en el lector de detalle, anual y resumen rápido, después de conciliación y sobre doce detalles sellados de una única revisión. No se escribe en snapshots ni se importa una segunda venta.

Se mantienen los permisos SUPER_ADMIN, el registro servidor de quién/cuándo y las guardas de origen, versiones y presupuestos. No se crean usuarios ni sesiones. Las capturas autenticadas corresponden a Víctor/Claude con la sesión existente. Ningún cambio en Production, ISP, bancos, correos, Azure, scheduler, secretos, migraciones o fuentes financieras.

La comprobación decimal del 09/12 a las 23:22 confirma 3.200,00 − 1.834,58 = 1.365,42 € y 42,669375 % antes de otros costes. La comisión del 3 % redondeada a céntimos coincide con 53,43 €. La investigación de posible doble suscripción compara ahora las facturas 231001 y 231328 y amplía los movimientos Dacast a 2026 completo, sin cambiar sus documentos ni datos bancarios.

La primera batería ampliada terminó con 901 pruebas: 886 PASS, 14 FAIL y 1 SKIP. Los fallos corresponden a arneses anteriores afectados por nuevos imports y contexto de entorno, todavía en corrección; no se presenta esta batería como aprobada. El build inicial pasó con fuentes estables. TypeScript inicial conserva 175 diagnósticos globales y ninguno en los archivos modificados o nuevos. Estos resultados iniciales no sustituyen las validaciones que requiere el código final tras la confirmación de las 23:22.

La segunda auditoría Dacast terminó a las 23:29. Revisa las 3.235 filas bancarias importadas de 2026, sin excluir duplicados: una coincidencia Dacast o referencia de factura, un único ID. El resultado se repite por fecha valor y en las ventanas ampliada 20/09–10/11 y anterior 20/10–10/11. No aparecen otro débito, abonos o relaciones de duplicado. La cobertura corresponde a los extractos cargados en staging, no a un acceso bancario externo. La factura 231001 tiene OCR Annual Scale, cupos de datos y almacenamiento y un asiento de usuario; no contiene moneda, vigencia ni bill-to. El documento 231328, su período y USD siguen siendo declaración de Víctor. Sólo hay metadata de PDF para 231001; no se accede a OneDrive ni se afirma haber leído los originales. La discrepancia de documentos queda abierta y no se declara doble suscripción.

Los seis arneses afectados se corrigieron conservando las aserciones de finanzas, ACL, Production y ausencia de IO. El pase dirigido terminó con 74/74 PASS, e incluye nuevas negativas de aislamiento Production y error del lector anual. La sustitución financiera Dacast cuenta con núcleo puro reversible y pruebas, pero requiere fuentes propias de cada mes, no reutilizar noviembre para octubre o diciembre. Se han obtenido los doce detalles sellados en READ ONLY a revisión 37; el ensayo de integración sigue pendiente y no se activa un overlay financiero parcial.

El ensayo puro de doce informes reales terminó con 12/12 informes y 144 vistas mensuales correctas. Usa cada detalle mensual propio; admite ausencia de censo sólo con cero acreditado y sin fuentes ni contrato inventado. Las comparaciones monetarias son por céntimos, preservando null explícito. Coste Dacast REAL de octubre 1.834,58 €; la base anterior sólo acreditaba 165 € estimados en octubre, noviembre y diciembre, no 1.980 € cargados en todo el ejercicio. El delta de coste de octubre es +1.669,58 €; noviembre y diciembre −165,00 € cada uno. Enero–septiembre no cambia. El acumulado cerrado enero–noviembre incorpora +1.504,58 € de coste. El total facturado y los ingresos de los cinco bloques permanecen intactos; cambian atribución y márgenes de coste como autorizó Víctor.

El contrato 4922 conserva producto Dacast y Templus del propio mes. La venta analítica pasa a 2.000 € en octubre y cero el resto. El soporte 4923 conserva Red propia y todos sus costes; las cabeceras CLL26/1740, /1934 y /2122 acreditan la atribución de 100 € de soporte en octubre, noviembre y diciembre, respectivamente. Diciembre tenía cero en la referencia anterior: se sustituye la atribución, sin añadir 100 € al total del libro. La corrección tiene inversas, control de fuente vigente e idempotencia tras JSON; no confirma automáticamente una relación factura–banco.

Los corpus privados de aceptación se activan mediante variables explícitas del validador local y son opcionales fuera de ese entorno. No se incluyen datos privados ni rutas de lectura obligatoria en CI, y las pruebas no sobrescriben recibos. Las validaciones finales y READY se registrarán tras estabilizar estos últimos hooks.

## Candidata ampliada validada · 10/12, 00:14 CET

La revisión independiente detectó y se corrigieron cinco defectos antes de publicar: mezcla de revisiones en el lector anual, censos mensuales añadidos al DTO, orden incorrecto de inversas, espejo de diciembre sin delta y derivados de margen obsoletos al retirar costes de producto. La conciliación financiera usa ahora `PR25_LFGD_STRUCTURE_V3`; el esquema del desglose de estructura sigue siendo V2. Se deshace anualidad antes de conciliación y se reaplica en el orden contrario. Los sellos de revisión y la identidad del snapshot son obligatorios antes de adjuntar el contexto anual; una carrera aborta la lectura.

El contexto histórico de clientes y contratos sólo se usa para calcular. No se añaden esos censos a meses que no los tenían. La proyección anual compacta de noviembre pasa de 7.510.290 a 7.731.414 bytes JSON; el resultado defectuoso de 46.566.534 bytes quedó descartado. El ensayo compacto pasa doce informes y 144 vistas, con fuentes originales intactas, inversa exacta e idempotencia tras JSON. Estas medidas son offline, no una medición de carga autenticada en Vercel.

La batería final contiene 992 pruebas: 991 PASS, cero FAIL y una SKIP. El inventario administrativo y `pnpm build` pasan. Pruebas, TypeScript y build conservaron fuentes estables con huella de código `57b454646e75bbe91180ef2a026481a879f59caf76ca8639ae15dea579a1fc09`. TypeScript conserva 176 diagnósticos globales y ninguno en los archivos cambiados o nuevos; no se declara verde global. Las 17 pruebas puras de Área 3 pasan, pero la puerta completa de publicación conserva sus bloqueos históricos de migración y evidencia de restauración Production. No se relaja ninguna guarda ni se prepara un merge a main.

La candidata sólo puede publicarse en staging. No aplica DDL ni escribe fuentes financieras; la vuelta atrás de código está identificada en el despliegue READY `dpl_9tk3zqTfSHWmKadCCyx2H7izj7ur`, SHA `67b0d3dc181f3f5bf62d37081a3ec3c529dbcc3a`. El cierre privado registrará SHA nuevo, READY, alias, humo anónimo y los asientos de desarrollo deduplicados. No hay prueba autenticada ni usuarios o sesiones creados. El núcleo de ingreso neto todavía no está conectado: primero se verificará el RAW completo del nuevo diagnóstico GET de ISP. No se presenta como corregido el ingreso de 3981 ni se entrega como definitiva la comparativa >5 €.

## Cierre de fallback SSR y diagnóstico GET · 10/12, 00:23 CET

El primer push de la ampliación es `ca6484f0e1dd46d8178359ca7767d61f9a552a96`, verificado READY y con alias staging. La revisión final añadió el overlay anual al fallback SSR, que ahora sigue el mismo orden que la API: conciliación, presentación de Red propia y proyección anual. Un arnés antiguo del resumen evaluaba el import nuevo en otra VM y falló con INVALID_JSON. Se añadió su doble estrecho; la prueba mantiene ACL previa a lecturas, HIT sin lector completo y la llamada anual sólo después de presentación en MISS.

La última batería repite todo: 993 pruebas, 992 PASS, cero FAIL y una SKIP; inventario y `pnpm build` correctos. Tipos: 176 diagnósticos globales, ninguno en los archivos de toda la ampliación respecto a `67b0d3dc`. Fuentes estables y huella de código `a3b7050e69101d1f53d3f1e0f21c6600553692e9ddd27312d3933338d3afab70`. Este resultado sustituye al pase anterior para el ajuste SSR.

Sobre el primer SHA READY se ejecutó una sola lectura GET del nuevo diagnóstico `billed-lines-v1`, noviembre 2026. Páginas 0, 1 y 2: HTTP 200 y 100 facturas cada una. Página 3: HTTP 502, código cerrado `BILLED_FIELD_INVALID`. La lectura se detuvo sin reintentos. Se conserva el recibo incompleto; no se afirma haber obtenido el censo íntegro de 346 ni se normalizan/aplican ingresos parciales. Todas las respuestas acreditan cero escrituras ISP, importaciones y recálculos. La corrección de ingreso por cantidad y la lista definitiva de diferencias >5 € permanecen pendientes de completar y validar la fuente, sin relajar la validación del diagnóstico.

## Asignaciones de prueba de Víctor · 10/12, 19:28 CET

Nuevo alcance exclusivo de pruebas staging, documentado en `20261210-rentabilidad-pr25-asignaciones-prueba.md`. Fixture privado de Google, Datos 101, Acens y Dacast; núcleo puro de reparto igual por cliente conocido y grupo explícito, sin fusión de fichas ni import desde el panel. La fase futura de denominaciones ISP sólo tiene sugerencias exactas ensayadas, no reglas activadas. No se guardan asignaciones por cuenta de Víctor.

Validación final: 45 pruebas nuevas correctas; batería 1.038/1.037 PASS/0 FAIL/1 SKIP, inventario y build PASS; TypeScript 176 globales/0 propios. Código `ac50654a240ec094e41bdb32808a99d96ecff095ddd3a52d165636bae8856dd9`. Google y Datos 101 cuadran; pendiente Google 47,88 a estructura y Datos 101 estructura cero. Reparto compartido con céntimo residual explícito. Cantidades no integradas y márgenes globales Google/Datos 101 no forzados. SHA, READY e historial deduplicado nuevos se registran en el recibo de este ensayo, nunca reutilizando ejecutores consumidos.

## Integración en el panel autorizada · 10/12, 22:07:37 CET

Víctor autoriza exclusivamente STAGING para integrar el fixture de `d3ee5d7b`, el reparto igual entre clientes/grupos explícitos y el contrato principal editable. Las sociedades Picber, Vall Companys y Santber se presentan como grupo lógico; Bernegal corresponde al código ya existente de Lodeal Green Energy, sin fusionar otra sociedad por su nombre. Una cuota por destinatario lógico; los contratos de procedencia no reciben otro coste.

Principales indicados: Castillo 4744; Ilermediación 4503; Borges Datos 101 5776 y Dacast 4922; Baquero backup 4968 y M365 5758; Google del grupo Picber/Vall 5829 y Santber 5277. Los principales restantes del fixture son valores iniciales de prueba elegidos entre candidatos existentes y editables, no nuevas decisiones explícitas atribuidas a Víctor.

El contexto de prueba se almacena en una tabla aditiva exclusiva de staging, con hash, versión y autorización. El ejecutor se identifica como Manus; la declaración es de Víctor. No se crean eventos de asignación ni sesiones o actores ficticios. Google mantiene el origen `test_context`, sin PDF acreditado ni fecha diaria inventada. Cloud y Acens sustituyen sólo líneas nativas ancladas por clave, hash, versión e importe; una fuente cambiada o una factura Google coincidente obliga a revisión.

La extensión SQL de destinos añade un validador estricto, sin cambiar la migración consumida ni los triggers ALWAYS, permisos, versión o append-only. El ensayo PostgreSQL 17 aislado pasa 75 comprobaciones y verifica la reversión exacta. Se prepara un ensayo conjunto de DDL y contexto contra staging, con huellas de fuentes financieras y rollback, antes de su aplicación.

La proyección de ingreso neto se incorpora después del coste conciliado y antes de la licencia anual. Conserva los libros, el total facturado, bloques y bolsa de personal. Una línea sólo sustituye el ingreso de un contrato existente con evidencia válida; lo no enlazado permanece identificado, sin contratos ni productos residuales ficticios. Se conserva el ingreso conocido cuando la referencia anterior estaba pendiente. Un censo incompleto o inválido no aplica sustituciones.

La nueva autorización permite lectura GET del ISP por lotes de veinte, pausas y hasta dos reintentos ante un 502 del origen acreditado. Se conserva el progreso anterior de 300 documentos. El nuevo lector debe ejecutarse después del READY de esta candidata; no es el diario y no importa ni recalcula. El 502 anterior `BILLED_FIELD_INVALID` se reprodujo offline como un falso positivo telefónico sobre números de factura; no se atribuye a ISP. El resultado completo, la semántica del descuento y los vínculos reales se comunicarán tras la lectura.

No se toca Production, ISP en escritura, scheduler, bancos, correos ni Azure. Capturas locales de componentes reales se rotulan LOCAL no autenticado. La revisión autenticada corresponde a Víctor/Claude con la sesión existente.

## Validación de la integración del panel · 10/12, 22:41 CET

La batería final contiene 1.143 pruebas: 1.142 PASS, cero FAIL y una integración omitida. El inventario administrativo y `pnpm build` pasan. TypeScript completa su ejecución con 175 diagnósticos globales heredados y ninguno en los archivos modificados o nuevos; no se presenta TypeScript global como verde. Pruebas, tipos y build comparten fuentes estables y la huella de código `e380c2ecd880d7ba6dcb2b68bad6ac47f5ea8644f4bf882e2044af3a0c20497c`.

El primer pase detectó dos arneses de UI sin el nuevo componente de cobertura y cuatro errores de tipificación del helper browser-safe. Se corrigieron las dependencias del arnés y la tipificación, conservando sus aserciones. También se restauró el nombre de la variable local del fixture privado, evitando omisiones involuntarias. No se relajan controles de finanzas, permisos ni origen.

El ensayo conjunto de los dos DDL, inserción del contexto v1, negativas append-only y rollback SQL exacto pasó contra staging. Después de las validaciones se aplicó una sola vez ese conjunto; contexto v1 hash `597c76d8fe1745289203e9c6e4a3e90e20729fb8c756a87153a941b3f8d275de`. Las huellas de líneas, versiones, snapshots, informes y eventos de conciliación permanecen idénticas. No hay eventos de asignación creados por cuenta de Víctor, escrituras de fuentes financieras, usuarios, sesiones ni conexiones Production.

La simulación de doce meses conserva el total facturado y la idempotencia. Noviembre mantiene 63.208,97 € base. Datos 101 asigna los 1.663,58 € una sola vez, con estructura cero: Castillo 4744, 712,07 €; Ilermediación 4503, 643,67 €; Borges 5776, 177,12 €; Baquero 4968 y Picber 2540, 35,06 € cada uno; Lodeal 5901, 35,05 €; Airhoster 4424, 25,55 €. La proyección anual existente conserva Dacast 1.834,58 € en octubre, sin segundo cargo ni mensualización. No se fuerzan los márgenes esperados cuando dependen del ingreso por cantidad o de periodicidad pendiente.

La publicación será sólo staging. Vuelta atrás de código identificada en `d3ee5d7b7f95dee3bcf0e8f79965208eae63c38e`, despliegue READY `dpl_Dyk25cLxXkkUHJ6rHPgjcdqqfidn`; rollback SQL preparado y ensayado, sin borrar eventos que Víctor pueda crear posteriormente. El ingreso por cantidad sólo se aplica al recibir y validar el censo financiero completo; hasta entonces las referencias actuales y la advertencia de cobertura permanecen. El lector GET por lotes se ejecutará después de verificar el nuevo READY. SHA, resultado ISP, capturas locales y asientos nuevos de historial se incluirán en el recibo final, sin repetir cierres anteriores.

## Continuación del inspector y checkpoint · 10/12, 22:49 CET

El primer READY de esta integración, a8ab6386, recibió veinte documentos en página 15. La página 16 se rechazó por BILLED_DESCRIPTION_TOO_LARGE del inspector local, no por un 502 de ISP acreditado. Se conserva el checkpoint de 320 facturas y el recibo anterior sin sobrescribir. La corrección mantiene la descripción larga íntegra sólo como hash, sin exponer texto ni cortar líneas o campos económicos; el transporte sigue acotando el RAW. La reanudación admite explícitamente la página coherente con el checkpoint, conserva la puerta inicial de 300 por defecto y verifica terminal vacío después de una página corta.

Las 110 pruebas dirigidas pasan. La nueva batería contiene 1147 pruebas: 1146 PASS, cero FAIL y una SKIP; inventario y build PASS. TypeScript 176 diagnósticos globales heredados y cero propios. Fuentes estables y huella 40619977e2b547c3ed743eb41f3bae2ffa24b734a08a54f083c7e02f00f72a8f. No se repite DDL ni contexto, y no cambian costes, ingresos, grupos o motores financieros. La lectura continuará desde página 16 tras el nuevo READY.

## Subtotal de procedencia y cierre de lectura · 10/12, 23:02 CET

La revisión visual detectó que el subtotal de Ilermediación excluía el ingreso de los contratos de procedencia sin matriz, aunque su coste ya estaba asignado al principal 4503. El subtotal de presentación incorpora ahora ese ingreso sólo con evidencia de conciliación REAL del principal y coste real y estimado cero en la procedencia. No altera los contratos canónicos, sus estados pendientes, costes ni la matriz. Sin esa evidencia, el margen conserva su carácter parcial. Ilermediación reúne 630,32 € de ingreso y 643,67 € de coste: −13,35 €, −2,12 %. Baquero backup conserva 34,47 € de ingreso y 35,06 € de coste: −1,71 %. No se fuerza el margen global del proveedor.

El cliente preserva metadata segura también para HTTP 400, 413 y 500 cuando el diagnóstico solicita evidencia. No expone el cuerpo ni añade reintentos. Las 31 regresiones dirigidas pasan. Batería final: 1.154 pruebas, 1.153 PASS, cero FAIL y una SKIP; inventario y `pnpm build` correctos. TypeScript: 176 diagnósticos globales heredados y cero propios. Las tres validaciones comparten fuentes estables y huella de código `e6f14fe980a8d309429561274db78c56874158fd8367f23aa84063dc51d253ed`.

Sobre el segundo READY, 5ad4314e, la reanudación de veinte documentos falló con ISP_ADVANCED_HTTP_ERROR sin estado de origen conservado. El lanzador local anterior se corrigió antes de efectuar esa llamada; su fallo de comprobación no fue de ISP. La alternativa GET de diez documentos avanzó desde 320 a 340; recibió además seis documentos en página 34, pero la página 35 devolvió ISP HTTP 200 rechazado por el parser, diagnóstico HTTP 502 ISP_ADVANCED_RESPONSE_INVALID. Se conservaron después esos seis documentos en una lectura finita de página 34, sin repetir el terminal rechazado: 346 cabeceras y 1.467 líneas conservadas. Todas las cabeceras coinciden por factura, fecha y base con el libro conocido, 63.208,97 €, diferencia cero. Esto cierra la comparación del censo conocido, no acredita el terminal ni una instantánea atómica de paginación.

La sustitución global de ingresos sigue sin aplicarse: falta vínculo de contrato por línea y semántica del descuento/neto. Los controles confirmados por Víctor dan 3981 = 364,50 € y 5758 = 63,72 €; el panel conserva 8,10 € y 10,62 € mientras la fuente completa no valide la proyección. La cabecera de descuento cero de esos documentos no se convierte automáticamente en descuento NONE por línea. Las sumas exactas de cantidades por precio difieren de sus bases documentales en 0,0046 € y 0,0009 € por redondeo; no se inventa un ajuste ni tolerancia. INST26/139 ya cuadra con cantidad por precio pese al descuento de cabecera, por lo que restarlo otra vez sería incorrecto.

La entrega distingue la comparativa de costes antes/después por producto, dos controles de cantidad no aplicados y diferencias por cliente provisionales entre el libro de todas las series y el ingreso conocido de contratos. La lista definitiva por contrato depende de la fuente de líneas. Se regeneran las cinco capturas de componentes reales con el SHA final, etiquetadas LOCAL no autenticado. No se repiten DDL, contexto v1, diarios, importaciones ni recálculos. Production y fuentes financieras permanecen intactas; el historial del fix final será un asiento nuevo deduplicado.

## Ingreso por cantidad autorizado · 11/12, 00:23:40 CET

Víctor autoriza exclusivamente STAGING y lectura GET ISP para cerrar el ingreso por cantidad. Se retoma desde el documento 301, en lotes pequeños con pausa y reintentos con espera ante HTTP 502 o BILLED_FIELD_INVALID. Un campo inválido de una factura se aísla, reintenta y registra como salto; no invalida los demás documentos. Cada avance conserva un checkpoint reutilizable. Los recibos y corpus previos permanecen intactos.

La autorización sustituye el bloqueo atómico de asignación de ingreso de la sección anterior: el emparejamiento se hace por código empresarial de cliente y artículo/tarifa, con precio unitario como desambiguación. Se clasifican SEGURO, PROBABLE o DUDOSO y se aplican sólo SEGUROS a contratos existentes. Lo ambiguo se entrega para revisión, sin convertir un ID interno en código de cliente ni sumar una segunda venta.

Cuando el descuento de línea no tenga semántica acreditada, prevalece el neto documental de la línea. La fuente mínima observada tiene cantidad, precio, IVA monetario e importe de cobro; cualquier derivación requiere coherencia decimal explícita y mantiene las diferencias de redondeo fuera de los contratos y del libro. No se infiere descuento NONE ni se vuelve a restar descuento de cabecera. Controles de noviembre obligatorios: 3981 = 364,50 € y 5758 = 63,72 €; total facturado permanece 63.208,97 €.

Se añade la comprobación independiente de Google en julio, octubre y noviembre para Vall Companys 5829/5828 y Santber 5277, con cantidad, precio e importe real por línea, sin inventar periodicidad ni cuota facturada. La integración conserva costes, asignaciones, grupos, licencias y fuentes financieras. Nuevos commits convencionales, pruebas y pnpm build antes de cada push, READY e historial staging deduplicado. No hay autorización Production, escritura ISP, usuarios, sesiones, diario, scheduler, correo o Azure.
