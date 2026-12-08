# Rentabilidad · PR22 · Red propia por componentes · 08/12/2026

Estado actual: PR22 publicado en Production, SHA `b1112a329c5f93a8dab53045a2698c63efd98aa1`, con READY en ambos dominios, humo anónimo correcto y verificación financiera posterior de solo lectura. La aplicación de base de datos se realizó una sola vez; no se repitió al resolver el merge. El cierre efectivo más reciente está al final; las secciones anteriores conservan los estados históricos de cada entrega.

## Alcance autorizado

Solo staging. Matriz privada en Analítica → Red propia · costes por componente, reparto por componente, contratos limitados al producto desplegado, filtro de proveedor de coste y filtros de categoría/producto en Rentabilidad y Subida. Production no está autorizada en este encargo. La publicación anterior de PR21 está terminada y su autorización consumida.

La pantalla y la API de edición están cerradas fuera del staging exacto. No hay migración ni variable nueva, usuarios o sesiones de pruebas, escrituras a ISP, correos, Brevo, Azure, bancos, cobros ni automatizaciones. No se lee ni modifica `scheduler.env`.

## Fuente y reglas de reparto

EUR sin IVA, meses de 2026. La matriz modifica la atribución de los pools de coste de Red propia ya aceptados. No reconstruye ventas, Zoom, personal ni Draxton. Ingreso de producto, costes de proveedor y cifras de los cinco bloques se conservan por el cambio de matriz.

Los 30 valores iniciales son los validados por Víctor. Templus se reparte por contratos activos × peso; Xarxa Oberta por circuitos analíticos por contrato; Cogent por Mb; RIPE por IP. El valor inicial XOC de un circuito por contrato es una unidad analítica, no capacidad física observada. Una identidad documental inequívoca de contrato/circuito prevalece sobre el pool. Una coincidencia ambigua no se reparte. Cero es consumo explícito; null es desconocido y bloquea el denominador del pool afectado. Los céntimos se conservan por fuente, componente y estado REAL/ESTIMADO.

La identidad de una fuente incluye proveedor/componente: los identificadores genéricos compartidos de referencias externas no fusionan Templus, XOC, RIPE ni DE-CIX. Los proveedores ajenos a la matriz conservan su coste y asignaciones.

En noviembre la foto aceptada contiene Cogent facturado de 845,00 €; Templus 1.254,60 €, XOC 737,78 € y RIPE 150,15 € son referencias ESTIMADAS, no facturas acreditadas. RIPE queda sin repartir por las IP desconocidas de Interconexión de operador XOC. El ensayo puro reparte 2.837,38 € y deja 150,15 € visibles en saldo; no reduce el coste del producto.

Enero–septiembre incluyen tarifas históricas fuera de las 30 validadas: PACK HOSTING BASICO -CLIENTES-, POOL IP /29 y VOLIBRI 20. No se inventan sus Mb, IP ni pesos. Los pools afectados permanecen sin repartir hasta configuración explícita.

DECT está fuera de los componentes de red en la matriz. Sigue pendiente la decisión de Víctor sobre el traslado de sus 49,87 € de noviembre a Comunicaciones unificadas: no se cambia la clasificación/ingreso histórico mientras se exige paridad de facturación.

## Versionado, simulación y acceso

Solo SUPER_ADMIN activo y sin «Actuar como». La página comprueba además el área de Analítica. Cada operación verifica staging y la identidad real de la base antes de leer datos financieros. La API rechaza cabeceras de actor fabricadas, entradas no estrictas, origen distinto y cargas superiores a 64 KiB.

Las versiones se añaden en `rentabilidad_versiones`, kind reference, clave `network-components:config:v1`. La versión vigente es la de mayor fecha efectiva no posterior al mes; a igual fecha gana la versión más reciente. Una corrección retroactiva no sustituye una vigencia posterior. No se borran ni modifican versiones antiguas.

SIMULAR usa una transacción RepeatableRead/READ ONLY. Su token HMAC fija actor, configuración, mes, foto, revisión de fuentes y cabezas de historial. GUARDAR exige el token y confirmación explícita; usa Serializable y el bloqueo nativo de escritor. El replay de la misma solicitud es idempotente y un cambio concurrente exige volver a simular. Tras guardar, la API intenta una vez la preparación nativa de cachés; si falla informa del recálculo pendiente, sin reintentos ni reversión de una versión válida.

El DTO público solo contiene metadatos de regla, componente, fuente y métricas. No transporta matriz privada, tokens, nóminas individuales, OCR ni secretos. Las guardas de privacidad y las allowlists de caché permanecen cerradas.

## Vistas de Rentabilidad y Subida

Producto → cliente usa la intersección exacta de ese producto con los contratos del cliente. No recorta a quince filas ni une homónimos sin código. Muestra tarifa, Mb, cuota, fuentes/componentes y margen. El filtro proveedor consulta las fuentes del coste, no el operador del contrato; un coste parcial por proveedor se rotula como tal y no presenta margen total engañoso.

El saldo de proveedor resta las asignaciones de todos los contratos del informe, también las clasificadas en otro producto canónico. Por cliente aplica la misma selección a filas, subtotales y contratos desplegados. Las categorías son las oficiales del catálogo; lo no acreditado queda sin categoría de catálogo.

Subida conserva índices originales, overrides y el conjunto completo para calcular. El filtro es de visualización: guardado, ajuste y exportación continúan siendo del escenario completo, con aviso visible. La ventana temporal y su divisor se mantienen.

El anual suma evidencia contractual por mes sin modificar las métricas de PR21 ni incluir diciembre abierto. Su transporte debe conservar las referencias por contrato, mes y proveedor dentro del límite de tamaño existente; no se admite resolverlo elevando el límite de prueba.

## Foto de paridad y discrepancia previa de staging

El baseline se obtuvo en transacciones de solo lectura. Las doce cachés de resumen y los veinticuatro detalles estaban en revisión 25; el grafo vivo de staging ya estaba en revisión 30 antes de PR22. La selección de revisión usa orden numérico por la columna de tabla, no un alias textual.

La comparación inicial contra cachés antiguas detectó una diferencia previa de staging. En noviembre, el margen antes de personal de la caché era 23.290,29 € y el lector vivo anterior a PR22 daba 22.975,15 €. El lector con PR22 daba exactamente el mismo resultado que el lector anterior: diferencia preexistente de 315,14 €. No se atribuye una causa contable no demostrada ni se fuerzan fórmulas para ocultarla.

La prueba ON/OFF sobre los doce meses pasó con el mismo snapshot RepeatableRead/READ ONLY y eliminando únicamente la llamada a la proyección PR22 en el lector de contraste. Los cinco bloques y acumulados son exactamente iguales antes/después del cambio; la facturación coincide con la foto aceptada. No se repinean cachés de revisión 25 como si procedieran de revisión 30.

Octubre también tenía una diferencia previa: antes de personal, 24.800,57 € en caché 25 frente a 24.757,72 € en el lector 30; después, 16.212,97 € frente a 16.170,12 €. Noviembre pasa de 14.702,69 € a 14.387,55 € después de personal. Enero–septiembre conservan el margen; diciembre continúa abierto. Estas diferencias pertenecen al contraste caché antigua/lector vigente, no al reparto PR22.

Las huellas originales de facturas, emitidas, recibidas, contratos Draxton, contratos de proveedor Draxton y líneas Rentabilidad se preservan. Los extractos privados no forman parte de los entregables.

## Verificación y entrega

Regresión final PR22: 86/86 pruebas, sin saltos, incluidas matriz/UI, API/almacén, núcleo, selección exacta, anual y Subida. La revisión visual detectó y corrigió un falso saldo de 34,44 € de Templus: ya estaban asignados a contratos de otra clasificación canónica. El contador de simulación ahora suma todas las asignaciones del pool, igual que el detalle; una nueva regresión cubre ese caso sin reclasificar ingresos.

También pasaron la regresión financiera estable del motor, informes, presentación, cachés, bloques, acumulados y PR18–PR21, las 23 pruebas históricas de Subida y las 60 de PR21/anual compacto. El inventario de áreas pasó. `pnpm build` volvió a pasar el 08/12/2026 a las 16:26 UTC, después de la última corrección de código. No se cambiaron versiones de dependencias ni configuración de TypeScript. El chequeo global mantiene 174 diagnósticos en fuentes previas y uno generado en `.next/types/validator.ts` relativo a una ruta antigua de tickets: 175 en total, ninguno en el núcleo, UI, API o pruebas nuevas de PR22. La configuración previa `ignoreBuildErrors` no se modificó.

Preparación nativa de solo lectura: doce resúmenes y veinticuatro detalles, exactamente iguales al lector vigente y con paridad de ingreso/coste Red propia. Publicación nativa de staging finalizada el 08/12/2026 a las 16:26 UTC: revisión 30, doce resúmenes HIT, veinticuatro detalles HIT y once meses cerrados en el lector anual. Modelo anual: 2.868.062 bytes, por debajo del límite de 4.000.000; catálogos y tuplas conservan las asignaciones mensuales individuales. Las seis huellas fuente son idénticas antes/después; cero escrituras de fuentes o configuración y cero conexiones a Production.

La matriz inicial sigue siendo v0 de aplicación. No se ha guardado una versión ni inventado historial; el primer SIMULAR/GUARDAR lo realiza Víctor desde el panel con su sesión. Las cachés publicadas incorporan el reparto inicial de aplicación.

Queda comprobar tras el push exclusivamente a staging: READY del SHA exacto, check de áreas, humo anónimo e historial de desarrollos. El recibo de entrega recogerá sus resultados efectivos, sin anticiparlos aquí.

Se revisaron siete capturas locales de componentes reales con rótulo «No es una sesión autenticada»: matriz, simulación, producto/contratos, proveedor XOC, filtro por cliente y dos móviles. La simulación usa la foto pública previa para conservar el coste anterior por tarifa; la vista mensual usa la proyección nativa de revisión 30. Conciliación, filtros e interacciones pasaron, sin peticiones HTTP ni errores de página; matriz y vista mensual sin desbordamiento del cuerpo a 400 px. Claude/Víctor hará el humo autenticado con su sesión existente después de READY.

Rollback de staging: volver al commit anterior `301d30fa4482d419a111160d635751c85da8299d` y preparar las cachés nativas compatibles con su revisión. No borrar el historial ni restaurar automáticamente la base. Una futura publicación Production requerirá nuevo «adelante», copia nueva verificada y rollback específico; no está incluida aquí.

## Ampliación aprobada tras la revisión · 08/12, 18:05 CET

Víctor eligió la opción B: reclasificar el ingreso de la tarifa exacta TERMINAL IP DECT. de Red propia a Comunicaciones unificadas. Es un ajuste analítico entre productos; no modifica las facturas ni la facturación global, los cinco bloques, sus márgenes o el personal. La traza pública muestra origen, destino e importe. El ajuste es idempotente, conserva el ingreso facturado separado de la cuota contratada y no deduce ventas de cuotas. El anual suma los ajustes publicados de cada mes cerrado; no incluye diciembre abierto.

El importe agregado de noviembre de DECT es 49,8617 €, redondeado a 49,86 €. Los 49,87 € citados en la primera entrega eran la suma de las cinco filas de contrato ya redondeadas. Se conserva la precisión fuente y el ingreso global: el traslado de producto usa 49,86 €, no fuerza el céntimo de redondeo por contrato. Red propia pasa de 7.709,75 € a 7.659,89 € de ingreso mostrado. El producto destino conserva pendiente el coste no acreditado: no se inventa un coste cero ni un margen cerrado.

La nueva instrucción pide registrar v1 desde enero de 2026 a nombre del titular y aclara peso Templus 5 para SERVIDOR VIRTUAL, RDS y APP BBDD, los tres. Los demás parámetros siguen la lista validada. El guardado asistido usa SIMULAR/GUARDAR nativos, HMAC, transacción Serializable, ACL de SUPER_ADMIN activo y bloqueo/CAS existentes. El historial identifica al titular y registra expresamente ejecución asistida por Manus por la instrucción de las 18:05:51 CET; no implica una sesión creada ni un clic de Víctor.

La inspección nativa anterior al guardado confirmó los valores de acceso ya presentes en v0 y el reparto de XOC y Cogent. El exceso de «Pendiente» visual procedía de columnas de componentes no usados. La UI distingue ahora «No aplica» (componente desactivado) de «Pendiente» (componente activo y consumo desconocido), sin rellenar null con cero. RIPE sigue teniendo 150,15 € de saldo en noviembre por las IP no especificadas de Interconexión XOC. Las tres tarifas históricas no configuradas siguen pendientes.

Cogent tiene facturas de 845 € en enero–noviembre; diciembre conserva su estimación por mes abierto. Templus, XOC y RIPE permanecen ESTIMADOS. Se regenerarán mediante los preparadores/publicadores nativos los doce resúmenes y veinticuatro detalles de staging, con paridad exacta de bloques y acumulados frente a la revisión 30 y seis huellas fuente invariantes. Los resultados efectivos, la v1 registrada, el SHA y el READY quedarán en el recibo de esta ampliación.

Production continúa fuera de alcance. No hay migraciones, cambio de variables, usuarios, sesiones, ISP escritura, envíos ni nueva automatización. El bloqueo previo de convención de migraciones y los diagnósticos TypeScript históricos siguen documentados, sin relajarlos.

### Resultados acreditados de la ampliación

V1 guardada una sola vez el 08/12 a las 17:15 UTC, efectiva desde enero de 2026, actor 3 Victor Giró Marqués, SUPER_ADMIN activo. El historial conserva la procedencia asistida por Manus y la fecha de la instrucción; no se creó sesión ni usuario. Las seis huellas de fuentes permanecen idénticas. La configuración eleva la revisión derivada a 31; no reescribe ventas ni costes de proveedor.

Preparación nativa completada a las 17:22 UTC: doce resúmenes y veinticuatro detalles. Paridad exacta de resumen, cinco bloques y acumulados frente a la revisión 30 en los doce meses. Los pools conservan todos sus céntimos. El detalle preparado de noviembre coincide con la simulación v1: ingreso Red propia 7.659,89 €, coste 2.987,53 €, margen provisional 4.672,36 € (61,0 %), antes de personal. De 2.837,38 € repartidos, 90,57 € Templus corresponden a contratos de otra clasificación canónica y 2.746,81 € a las tarifas de Red propia; RIPE sin repartir 150,15 €. Los 0,08 € entre suma de ingresos redondeados por contrato y agregado de producto se concilian expresamente, no se corrigen en las fuentes.

Regresión de la ampliación: 105/105 pruebas, cero fallos y cero omitidas. Regresión financiera estable y anual PR21 correctas; las 23 históricas de Subida también pasan. Build obligatorio correcto el 08/12 a las 17:16 UTC, mismas dependencias y configuración. TypeScript mantiene exactamente los 175 diagnósticos previos al normalizar línea/columna: ningún diagnóstico nuevo ni eliminado y ninguno en los archivos de esta ampliación. No se afirma que el chequeo global esté verde.

Verificación visual local con los componentes reales y el historial real de v1: matriz, simulación, ajuste DECT, contrato de producto, filtro XOC y filtro cliente/categoría. Sin HTTP ni errores de página, sin desbordamiento del cuerpo a 400 px. La fila Comunicaciones unificadas mantiene coste y margen desconocidos como «—», no cero. Son renders locales explícitamente rotulados; Claude/Víctor conserva la revisión autenticada con su sesión existente tras READY.

Publicación nativa terminada el 08/12 a las 17:28 UTC en revisión 31: doce resúmenes HIT, veinticuatro detalles HIT y once meses cerrados en anual, 2.871.146 bytes (límite 4.000.000). Diciembre abierto queda fuera. Las seis huellas fuente se conservan. El único cambio de configuración es la versión append-only v1 ya registrada; no se repite el guardado. Las cachés se publicaron una sola vez tras la preparación verificada.

Rollback de esta ampliación, solo si fuera necesario: código anterior `0dc64146cc66b24452c4a29076139ff27c1cf2e6` y regeneración nativa de cachés compatible. La configuración v1 y su historial no se borran; cualquier corrección funcional requiere una nueva versión explícita, no una actualización destructiva. El recibo externo de ampliación incluirá el SHA, READY, humo anónimo e identificadores reales de desarrollo una vez comprobados.

## Corrección v2 y autorización condicional · 08/12, 18:40 CET

Víctor valida IPs = 0 para INTERCONEXIÓN DE OPERADOR XOC y autoriza registrar v2 a su nombre desde enero de 2026. Autoriza publicar PR22 sin otra confirmación únicamente si pasan build y pruebas, paridad de facturación global y bloques, acumulado antes de personal de 319.702,57 €, reparto completo de costes de Red propia, copia nueva verificada y rollback preparado. Si falla una condición, ordena no publicar y dejar Production en PR21. Esta instrucción sustituye la restricción previa de no publicar sin nuevo «adelante», pero no elimina las condiciones.

V2 se guardó una sola vez el 08/12 a las 17:42 UTC mediante el flujo nativo asistido, actor 3 Victor Giró Marqués, efectiva desde 2026-01. Única diferencia de configuración frente a v1: `INTERCONEXIONDEOPERADORXOC.ips`, de null a 0. Se conserva la procedencia explícita de ejecución asistida por Manus. No se creó usuario ni sesión y no se repite el guardado.

Noviembre cumple el reparto: Templus 1.254,60 € ESTIMADO, XOC 737,78 € ESTIMADO, Cogent 845,00 € REAL y RIPE 150,15 € ESTIMADO. Total de proveedores 2.987,53 €, completamente asignado y saldo cero en los cuatro componentes. Red propia conserva ingreso 7.659,89 € y margen asignado provisional 4.672,36 € (61,0 %). Continúan las etiquetas REVISAR y el ajuste DECT de 49,86 € entre productos, sin modificar bloques. La conciliación conserva 90,57 € de Templus y 0,49 € de RIPE asignados fuera de la tabla de tarifas de Red propia, además de −0,08 € entre ingresos de contratos redondeados y agregado de producto. No son saldo sin repartir ni compras adicionales.

### Condiciones que impiden Production

El contraste puro aplica v2 a los doce informes nativos preparados de revisión 31. Cada resumen y los cinco bloques son exactamente iguales antes/después, y la aplicación es idempotente. El acumulado enero–noviembre de esta foto de staging es 1.095.847,75 € de ingreso, que se presenta como 1.095.848 € al redondear a euros. El margen antes de personal es 319.344,58 €, frente a los 319.702,57 € exigidos: diferencia −357,99 €. Esta diferencia ya existía antes de v2; octubre explica −42,85 € y noviembre −315,14 €. No se alteran reglas ni fuentes para forzar la paridad con Production.

Enero–septiembre tienen 2.987,53 € por mes sin repartir en la simulación v2. Las tarifas históricas sin parámetros validados son PACK HOSTING BASICO -CLIENTES-, POOL IP /29 y VOLIBRI 20, según el mes. El cero de Interconexión resuelve noviembre, pero no autoriza inventar Mb, IPs o pesos para esas tarifas. Octubre y noviembre sí quedan sin saldo; diciembre también en la simulación, pero permanece abierto y fuera del acumulado cerrado.

El control local de migraciones falla por la migración antigua `20261202_area3_easy_auto_ventana_20261125`, que contiene SQL no aditivo. No se aplica ni se relaja el comprobador. El HEAD de staging tampoco se debe fusionar entero: las rutas PR22 conservan el cierre de staging y el lector Production sigue siendo el adaptador de PR21. No se prepara una activación parcial que aparente estar publicada.

Production se comprobó en Vercel a las 17:41 UTC: PR21, SHA `b865fa80ba0bb83f9326cfb49d93c6fd03035d91`, despliegue `dpl_A4WbE2zj33NDuq9yRHJcCkRrrLvY`, READY. El contraste acotado de lectura con su adaptador no obtuvo una caché válida y se detuvo; no se sustituye por una cifra recordada ni se regenera en Production. Cero escrituras o despliegues Production. No se crea una copia nueva ni se afirma tener preparado el rollback de PR22 porque la publicación se ha detenido en las condiciones previas.

### Continuación mínima

Para retomar la publicación hay que resolver en staging la diferencia previa de 357,99 € con evidencia de su causa y validar los parámetros de las tres tarifas históricas. Después corresponderá preparar un candidato selectivo desde PR21 que conserve sus rutas de lectura, superar los checks de áreas sin relajar guardas y comprobar todas las condiciones antes de la copia nueva y del PR normal. La tabla de noviembre de esta entrega es de v2 en STAGING, no de Production.

### Verificaciones de v2

Regresión PR22: 108/108 pruebas correctas, cero fallos y cero omitidas, incluidas tres nuevas sobre el cero explícito de Interconexión, vigencia desde enero y conservación de desconocidos históricos. La captura real local también comprueba reparto completo de RIPE, idempotencia y paridad de producto, resumen y bloques al pasar a v2. `pnpm build` terminó correctamente el 08/12 a las 17:46 UTC con las mismas dependencias y configuración. El build conserva la configuración previa de TypeScript; no sustituye un chequeo global de tipos ni convierte sus diagnósticos históricos en verde.

Preparación nativa completada el 08/12 a las 17:49 UTC: revisión 32, doce resúmenes y veinticuatro detalles. Paridad exacta de seleccionados, acumulados y cinco bloques frente a revisión 31 en los doce meses. Las seis huellas fuente permanecen iguales. El detalle preparado de noviembre confirma los cuatro componentes íntegramente asignados y los totales de esta tabla. El recibo externo de cierre incorporará el resultado efectivo de publicación de las cachés de staging, SHA, READY e historial; no se anticipa su resultado.

## V3 y candidato selectivo autorizado · 08/12, 19:27:47 CET

Víctor autoriza añadir VOLIBRI 20, POOL IP /29 y PACK HOSTING BASICO -CLIENTES- con sus parámetros expresos, conservando las treinta filas de v2 y el cero de IPs de Interconexión XOC. V3 se guardó una sola vez a las 18:32 UTC, actor 3 Victor Giró Marqués, efectiva desde 2026-01 y con 33 filas. La procedencia identifica la instrucción y la ejecución asistida por Manus, no una sesión o un clic del titular. Las seis huellas de las fuentes de staging se conservaron.

El alcance Production queda limitado a Red propia, sus filtros y el traslado analítico DECT. Draxton y Dominios deben conservar exactamente la base Production PR21. Los aumentos de coste de Draxton de octubre, 42,85 €, y noviembre, 321,42 €, quedan pendientes de revisión separada; no se atribuyen a una guardia o persona sin evidencia. El cambio de Dominios tampoco se incorpora. No se fusiona staging completo ni se adopta su matriz anual más reciente.

La publicación no requiere otra confirmación si se cumplen todas las condiciones: build y pruebas verdes; facturación y cinco bloques idénticos; ingreso enero–noviembre de 1.095.847,75 € (1.095.848 € en pantalla), margen antes de personal de 319.702,57 € y después de 225.238,97 €; saldo sin repartir cero en cada mes enero–noviembre; copia nueva restaurada y verificada; PR normal con checks verdes y rollback preparado. Si alguna falla, no se publica y Production permanece en PR21.

### Base Production preparada en solo lectura

La inspección confirmó que las cachés conservaban revisión 6 mientras la revisión viva era 18. Las guardas rechazaban esas cachés antiguas correctamente. El preparador nativo PR21, con el carrier público fijado de Production y sin adoptar reglas recientes de staging, obtuvo doce resúmenes en revisión 18. Enero–noviembre coinciden exactamente con los seleccionados y acumulados certificados de PR21. Diciembre sigue abierto y fuera del acumulado; su selección cambia por la evolución ordinaria de fuentes.

La preparación nativa de veinticuatro detalles terminó a las 18:42 UTC. Los once cierres conservan Draxton, Dominios, resumen y cinco bloques. Aplicar v3 en memoria deja saldo cero en todos los componentes de cada mes cerrado y es idempotente. Son resultados preparados: todavía no se han escrito cachés, configuración ni migraciones en Production.

La copia nueva `20261208pr22pre` se obtuvo de una única instantánea de solo lectura. Terminó a las 18:42:43 UTC, con 117.728.928 bytes. La restauración aislada por socket local verificó las 257 tablas y sus huellas, con cero diferencias. El dump y los recibos se conservan en el espacio privado; aún debe completarse el ensayo de aplicación, huella y reversión del ejecutor nuevo.

### Registro propio y protección financiera

El ledger histórico `rentabilidad_versiones` rechaza escrituras Production por su trigger de staging. No se modifica ni se desactiva esa protección. El candidato prepara un registro aditivo exclusivo `rentabilidad_red_componentes_versiones`, con propietario Víctor, historial append-only y cabeza propia. Su primera revisión local de Production será 1 y conservará la procedencia de la v3 de staging; no fabrica revisiones previas ni copia tokens HMAC entre entornos.

La lectura proyectará la matriz sobre detalles PR21 sellados y vigentes, dentro de la misma transacción de solo lectura que verifica cabezas y fuentes. El cambio no altera el pin financiero, la revisión de los cinco bloques ni sus costes. Un MISS o una huella incoherente no permite recurrir al motor ni leer una revisión antigua. La implementación, las pruebas completas, el build, el ensayo restaurado y el rollback efectivo siguen pendientes en este punto del registro.

### Cachés v3 e integración del candidato

La publicación nativa de staging terminó a las 18:50 UTC en revisión 33. Se verificaron doce resúmenes HIT y veinticuatro detalles HIT. El anual contiene once meses cerrados y ocupa 2.948.418 bytes, por debajo de 4.000.000. Las seis huellas fuente permanecen iguales; no se repitió el guardado v3 ni se escribió en Production.

La revisión focalizada del nuevo registro pasó 59 pruebas de almacén, API, matriz y permisos. El inventario de áreas pasó 10 pruebas. La proyección se ensayó además sobre los 24 informes reales/contratados certificados; conserva las bases firmadas PR21 y aplica únicamente el delta Red/DECT. Reconstruir entero el modo contratado desde REAL alteraba importes puntuales históricos: esa ruta se descartó antes del ensayo SQL. El modelo anual puro quedó en 2.950.780 bytes, con los acumulados exigidos y diciembre excluido.

La integración conserva PR21 como base financiera. Los hunks PR22 se aplican por archivo; no se incorporan las diferencias previas del motor, de Draxton o de Dominios. Staging recibió copias byte a byte de los adaptadores aceptados `fast-summary-production.ts` y `production-blocks-publication.ts` para resolver su dependencia estática. No cambian el comportamiento de staging ni se sustituyen los adaptadores del candidato. El import literal Production se mantiene para el trazado de Next.js.

### Publicación detenida · 08/12, 20:02 CET

El único ensayo real sobre la copia restaurada empezó a las 18:59:43 UTC. Verificó las 257 huellas iniciales, publicó las doce cachés de resumen y veinticuatro de detalle nativas PR21 en la copia local y comprobó sus HIT. La migración aditiva se aplicó solo a esa copia. El guardado nativo posterior fue rechazado por el trigger con SQLSTATE `23514`, `RED_COMPONENTES_PAYLOAD_INVALID`. La transacción de guardado se revirtió; la tabla local permanece vacía. El ensayo no alcanzó el replay, las comprobaciones posteriores ni el rollback SQL, por lo que estos no se declaran verificados. Se conservan la copia original, los registros y el estado local para diagnóstico. No se repite el ensayo ni se modifica/reaplica la migración en esta ejecución.

La condición de ensayo restaurado no se cumple. Se detiene la publicación conforme a la regla de Víctor; no se han escrito cachés, matriz ni migración PR22 en Production. Tampoco se han creado usuarios o sesiones, modificado variables o ejecutado ISP. Vercel volvió a confirmar a las 19:02 UTC que `www.internetoperadores.com` sigue READY en PR21, SHA `b865fa80ba0bb83f9326cfb49d93c6fd03035d91`, despliegue `dpl_A4WbE2zj33NDuq9yRHJcCkRrrLvY`.

Las primeras regresiones completas tampoco fueron verdes: staging 512 PASS, 3 FAIL y 1 SKIP; candidato 572 PASS, 13 FAIL y 1 SKIP. Los registros muestran arneses anteriores a las nuevas consultas/imports y errores de Prisma del candidato, cuya generación se completó después del inicio de la batería. Las correcciones de arnés ya en curso se terminan sin tocar el runtime ni la migración. No se declaran pruebas completas o build verdes. No hay commit/push ni despliegue nuevo de esta integración. La tabla de noviembre y el margen anual Red calculados en preparación no se presentan como cifras publicadas.

La corrección focalizada del arnés de `test-rentabilidad-bloques-reader.ts` terminó con 13/13 pruebas correctas y red aislada. Distingue la lectura parametrizada de configuración Red de los overrides Mayorista: el mock anterior contaba los 28 caracteres de la clave Red como documentos. Conserva censo e importes originales y añade negativos de privacidad, límites y escrituras. No altera runtime ni migración y no resuelve el rechazo del ensayo SQL.

Los arneses heredados del candidato `test-rentabilidad-production-readonly.ts` y `test-rentabilidad-pr21-period-ui.tsx` terminaron con 32/32 pruebas focalizadas correctas. Se actualizaron imports sintéticos cerrados y fixture del modelo anual, sin cambiar importes, runtime o migración. El test de solo lectura añade rechazo de MISS sin fallback, reautenticación y permisos vivos. Esta corrección no sustituye la batería completa ni resuelve el bloqueo SQL. Historial staging actualizado: registros 1129 (v3/cachés) y 1130 (diagnóstico y parada); cero conexiones Production en ese registro.

## Reanudación autorizada · 08/12, 20:49:36 CET

Víctor autoriza diagnosticar y corregir la divergencia `RED_COMPONENTES_PAYLOAD_INVALID`, resolver los arneses y la generación de Prisma, y repetir el ensayo completo sobre una copia restaurada nueva. Se conservan el intento fallido y sus recibos. No se repite el guardado v3 ni la publicación de cachés de staging. El circuito exige migración, guardado nativo, replay, proyecciones y rollback SQL correctos antes de cualquier aplicación Production.

Se mantiene la publicación condicional de alcance selectivo: solo Red propia y traslado DECT, Draxton y Dominios exactamente PR21; paridad cerrada enero–noviembre 1.095.847,75 € / 319.702,57 € / 225.238,97 €, coste Red íntegramente repartido cada mes, build y pruebas verdes, copia nueva verificada y PR normal con checks verdes. Si falla una condición financiera o el nuevo ensayo real, se detiene y se avisa; los errores de lanzador o arnés local se corrigen sin pedir nueva confirmación.

### Diagnóstico de la validación SQL

El rechazo se debía a la precedencia de operadores en dos allowlists anidadas. Las expresiones `s->'totals' - ARRAY[...]` y `r->'components' - ARRAY[...]` intentaban convertir los textos `totals` y `components` a JSON antes de extraer el objeto. PostgreSQL produce `22P02`; el bloque de excepción devuelve false y el trigger lo comunica como `23514 RED_COMPONENTES_PAYLOAD_INVALID`. La corrección añade únicamente los paréntesis de extracción en esas dos expresiones. No modifica claves admitidas, tipos, límites, null, ceros, owner, HMAC/CAS, basis, watermark ni append-only. La regresión focalizada del almacén pasa 17/17.

La configuración nativa reconstruida conserva las 33 filas y la huella v3 `3bde9aaec8243909a65e93e54d73ef6f48c23708464110790def29cc8501f990`. El orden de tarifas ya coincide con `COLLATE C`; el grafo literal coincide con `PRODUCTION_GET_GRAPH`. La lectura forense previa que aparentaba revisión 9 ordenaba el alias textual: no se cambia el grafo ni la revisión.

Nueva copia `20261208pr22fpre`, terminada a las 19:55:48 UTC: 117.728.928 bytes, 257 tablas, 323.369 filas, SHA-256 `2cf33e059b709560333f7cc2376dc532ba453fe2fddc9a787c00e4cb5bd066c9`. Restauración nueva por socket local verificada con cero diferencias. Los doce resúmenes preparados nuevamente en solo lectura conservan las cifras certificadas de enero–noviembre en revisión 18. Son preparación, no publicación Production.

### Regresiones completas tras corregir los arneses

Candidato estable: 635 pruebas, 634 correctas, cero fallos y una integración omitida sin conexión de pruebas. Los checks locales de áreas también pasan, incluida la convención de migración; son comprobación CI local, no sustituyen el ensayo SQL restaurado. Staging estable: 526 pruebas, 525 correctas, cero fallos y 1 omitida; inventario de áreas correcto. Ambos recibos verifican que las fuentes permanecieron estables durante la ejecución.

Las tres regresiones que esperaban integración del motor de staging se trasladaron al overlay puro/cache-only del candidato. Conservan el reparto legacy 0,77/9,23, reparto Templus 5/5, consumo documental y rechazos ambiguos; no se cambia el motor PR21. Se corrigieron además un import literal a un módulo exclusivo de staging y la traducción estrecha del pendiente de Subida a HTTP 503, sin fallback ni exposición de errores privados.

### Builds y ensayo restaurado completos · 08/12, 21:24 CET

Los builds obligatorios `pnpm build` finalizaron correctamente a las 20:12 UTC en staging y a las 20:13 UTC en el candidato selectivo. Las fuentes permanecieron estables en ambos. Se mantuvieron las versiones de dependencias y la configuración previa; no se declara verde el chequeo global de tipos. El trazado del build conserva el import literal Production y los chunks del lector con sus guardas. Motor, lector de bloques, adaptadores financieros, package/lock, Prisma y Next permanecen idénticos a PR21 en el candidato.

El nuevo ensayo sobre `20261208pr22fpre` completó la migración, guardado nativo de Production v1 con procedencia Stage v3 y replay idempotente. El primer proceso se interrumpió en una comprobación propia: intentaba calcular la huella de `businessBlocks` ausente en el DTO contratado. Se continuó desde el estado guardado sin repetir DDL, guardado, replay ni publicación de cachés. La continuación corrigió también el acceso al log privado y la comparación de −0 frente a 0 según la serialización JSON sellada; son errores del arnés, no cambios del runtime ni de cifras. Se conservan todos los registros fallidos y el recibo complementario final.

La continuación finalizó a las 20:24:46 UTC: veinticuatro proyecciones válidas, resúmenes/bloques invariantes y saldo cero por componente en cada cierre enero–noviembre. El anual conserva once meses y ocupa 2.950.780 bytes, dentro del límite existente. Las 255 tablas originales distintas de las dos cachés mantuvieron sus huellas. Pasaron los rechazos de UPDATE, DELETE, TRUNCATE, token inválido y escritura en el ledger histórico.

El rollback SQL se ejecutó realmente en la copia local, tras exportar la única fila del historial con microsegundos, fsync y SHA-256 verificado. Restauró el catálogo original de 257 tablas, sus funciones y triggers, y los veinticuatro HIT de PR21. No se ejecutó rollback ni escritura PR22 en Production. El recibo final debe leerse junto a los marcadores del intento original: no convierte su salida fallida en una salida correcta ni borra la incidencia del comprobador.

Production sigue READY en PR21, SHA `b865fa80ba0bb83f9326cfb49d93c6fd03035d91`, comprobado a las 20:21 UTC. La publicación selectiva continúa condicionada a staging READY, PR normal/checks verdes, revisión/pins vigentes, paridad exacta y aplicación controlada sin reintentos. La tabla de noviembre y el margen anual preparados todavía no son cifras publicadas.

## Aplicación Production verificada · publicación web pendiente de GitHub

Staging `06cc24a8ccaf3c57324022b2790a5436756117a9` quedó READY en `dpl_3pzK4oe93e5RCEbKeZ9xnr8zWZWi`; humo anónimo sin 5xx, sin usuarios ni sesiones nuevos. El candidato selectivo `8c6d644f2993f5e371770704a748be72f87572db`, hijo exacto de PR21, pasó de nuevo build y 634 pruebas correctas, cero fallos y una integración omitida. Staging pasó 525 pruebas correctas, cero fallos y una omitida, más build e inventario. Los recibos se vinculan a esos SHA exactos. Historial staging: 1131–1133, sin duplicar 1129–1130.

El PR normal #22 se abrió con checks de áreas y Vercel correctos, estado CLEAN y main fijado en PR21. El preflight Production de solo lectura terminó correctamente a las 20:43:47 UTC: revisión 18, pins y cabezas exactos, 257 tablas, 103 funciones y 230 triggers originales. Dos fallos anteriores eran del comparador propio de catálogo (triggers multilínea y CONSTRAINT TRIGGER); se corrigieron tras demostrar cero diferencias contra el esquema restaurado, sin cambiar SQL ni guardas.

El único intento Production empezó a las 20:44 UTC y terminó con PASS a las 20:55 UTC. Confirmó cinco transacciones de escritura separadas: doce resúmenes, doce detalles REAL, doce CONTRATADO, migración aditiva y guardado nativo de matriz. No hubo replay remoto. Production tiene ahora v1 propia con procedencia Stage v3, 33 tarifas, actor Víctor, vigencia enero 2026 y ejecución asistida explícita. El ledger histórico, la revisión 18 y los pins financieros permanecen intactos.

Pasaron las 24 proyecciones y sus huellas derivadas, la protección exacta de Draxton/Dominios y los cinco bloques, el reparto completo de cada componente en los once cierres, y el anual de 2.950.780 bytes. Las 255 tablas originales ajenas a cachés mantuvieron sus huellas. El historial nuevo se exportó completo solo al archivo privado 0600, con payload, microsegundos, fsync y SHA-256 verificado. No se ejecutó rollback en Production.

El modelo anual realmente obtenido suma 90.650,94 € de ingreso y 32.862,83 € de coste Red. Su margen mensual acumulado publicado en el modelo es 57.788,10 €, 63,75 %. La base de ingreso usada en margen suma 90.650,93 €: abril conserva un céntimo de redondeo frente al ingreso mostrado. La resta directa de los dos agregados daría 57.788,11 €; no se fuerza ese céntimo ni se atribuye al cambio PR22. Mientras el lector web siga PR21, estas cifras describen los datos/proyecciones aplicados, no una pantalla PR22 publicada.

La primera petición de merge normal devolvió 502. Las consultas posteriores mostraban PR abierto y main sin cambios; una petición REST acotada respondió 405 «Merge already in progress». Ese estado demuestra que OPEN/null no bastaba para concluir que la primera petición no había empezado internamente. Se conserva la corrección del diagnóstico y no se envían más peticiones de merge. No se fuerza main, no se saltan checks y no se repite ninguna aplicación de base de datos.

A las 21:08 UTC el PR sigue abierto, CLEAN, y main permanece `b865fa80ba0bb83f9326cfb49d93c6fd03035d91`. Vercel confirma los alias Production READY en `dpl_A4WbE2zj33NDuq9yRHJcCkRrrLvY` (PR21). Se continúa únicamente con comprobaciones de lectura; no se declara SHA ni tabla PR22 publicados, ni humo autenticado. El resultado de la última verificación y la observación finita se añadirá al cierre.

La verificación final `verify-read-only` terminó correctamente a las 21:14:19 UTC: misma configuración/historial v1 con procedencia Stage v3, 24 detalles coherentes, once cierres con saldo cero, anual a céntimos y las 255 huellas conservadas. No hubo DDL, publicación de cachés, simulación ni guardado en esta lectura.

La segunda observación finita de GitHub agotó su plazo a las 21:19 UTC, sin más solicitudes de merge. El PR #22 continúa OPEN/CLEAN y los checks permanecen verdes; main y los alias Production continúan en PR21, confirmado por Vercel a las 21:19:26 UTC. Se cierra la ejecución como aplicación de datos completada y publicación web pendiente de GitHub. No se revierte automáticamente la base ni se reaplica nada. La petición que GitHub describe como «en curso» podría finalizar posteriormente; entonces habrá que identificar el SHA, comprobar el árbol del candidato, READY, humo y lectura posterior. La tabla por tarifa y el margen anual no se presentan como una pantalla PR22 publicada.

## Publicación Production completada · 08/12, 23:31 CET

Víctor comprobó que PR21 leía correctamente las nuevas cachés y autorizó a las 23:19:30 CET consultar el PR22 y enviar una única petición de merge normal si las lecturas actuales no informaban de merge en curso. GitHub devolvió OPEN, MERGEABLE/CLEAN, con checks verdes y main PR21. La vista pública no mostraba el control de fusión por no tener sesión; las lecturas API tampoco exponen el bloqueo interno. No se interpretó CLEAN como prueba de que una petición anterior nunca hubiera empezado.

La única petición REST normal squash de esta reanudación respondió `merged:true` a las 22:21:23 UTC. SHA efectivo: `b1112a329c5f93a8dab53045a2698c63efd98aa1`. Se verificó el padre PR21 `b865fa80ba0bb83f9326cfb49d93c6fd03035d91` y el árbol exacto del candidato probado `8c6d644f2993f5e371770704a748be72f87572db`. No hubo bypass, push directo a main ni reintentos en bucle. El candidato sellado permanece limpio e intacto.

Los checks de áreas y Vercel del SHA fusionado pasaron. Vercel publicó por su integración Git nativa `dpl_AobEtrHxEphVKC1PdYEVTkr84sxf`. Las lecturas independientes de `www.internetoperadores.com` e `internetoperadores.com` confirmaron READY y ese mismo SHA a las 22:23:39 UTC. Manus no solicitó otro deployment ni cambió variables.

El humo anónimo pasó once sondeos: web y login 200; páginas administrativas redirigen al login; APIs protegidas 401; cero 5xx. Incluye la nueva ruta Red propia, Rentabilidad mensual/anual y Subida. No se crearon usuarios ni sesiones, ni se atribuyó una comprobación autenticada: la revisión con la sesión existente corresponde a Víctor/Claude.

El ejecutor sellado se invocó solo en `verify-read-only` después del READY. Terminó con PASS a las 22:30:21 UTC: misma matriz Production v1 con procedencia Stage v3, 33 tarifas, configuración e historial exactos; 24 detalles con huellas derivadas válidas; once cierres con saldo cero en los cuatro componentes; doce resúmenes y anual de 2.950.780 bytes. Draxton, Dominios y cinco bloques permanecen idénticos a PR21. Las 255 huellas originales no caché se conservaron. Los DTO de noviembre y anual coinciden byte a byte con los de la aplicación única.

La paridad sigue siendo ingreso 1.095.847,75 €, margen antes de personal 319.702,57 € y después 225.238,97 €; IO después 69.239,28 €, junio 7.499,00 €, diciembre abierto excluido. Noviembre Red propia: ingreso 7.659,89 €, coste 2.987,53 €, margen asignado provisional antes de personal 4.672,36 € (61,00 %). La tabla de 29 tarifas y 195 contratos conserva el puente de coste 91,06 € (Templus 90,57 € y RIPE 0,49 €) y ajuste de ingreso −0,08 €. DECT traslada 49,86 € a Comunicaciones unificadas; su coste no acreditado continúa pendiente.

Anual enero–noviembre Red propia publicado: ingreso mostrado 90.650,94 €, coste 32.862,83 €, margen por suma mensual 57.788,10 €, 63,75 %. La base usada en margen es 90.650,93 € por un céntimo de abril; no se fuerza el resultado 57.788,11 € de restar los agregados mostrados. Templus, RIPE y XOC de noviembre mantienen ESTIMADO; no se certifican nuevas facturas XOC históricas. Cogent conserva 845 €/mes acreditados y las tarifas REVISAR su advertencia.

El registro Production de desarrollo 710 se insertó después de la verificación de huellas. El comprobador local de enlace del recibo intentó inicialmente un campo `readOnly` inexistente; se corrigió para comprobar `readOnly=true` e aislamiento RepeatableRead en todas las transacciones del recibo real, sin repetir la verificación ni conectar a la base en ese diagnóstico. El primer lanzador del registro no llegó a conectar por faltar ese archivo; la inserción efectiva ocurrió una sola vez.

No se repitieron cachés, DDL, SIMULAR, GUARDAR ni replay; no hubo rollback remoto, fuentes, usuarios/sesiones, ISP escritura, envíos, variables o scheduler. La copia y rollback ensayados de la aplicación siguen identificados. Los incrementos pendientes de Draxton de octubre (+42,85 €) y noviembre (+321,42 €), Dominios y los otros encargos aparcados siguen fuera del alcance. Este cierre documental se publica solo en staging tras build obligatorio; no modifica el árbol Production.
