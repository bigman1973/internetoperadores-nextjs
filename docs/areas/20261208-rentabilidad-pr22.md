# Rentabilidad · PR22 · Red propia por componentes · 08/12/2026

Estado actual: v2 guardada en staging con IPs = 0 para Interconexión de operador XOC. La autorización de Production de las 18:40 CET está condicionada a todas las comprobaciones indicadas al final. No se publica: el margen acumulado no coincide y enero–septiembre conservan pools sin repartir. Production permanece en PR21. Las secciones v0/v1 siguientes conservan el alcance histórico de cada entrega.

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
