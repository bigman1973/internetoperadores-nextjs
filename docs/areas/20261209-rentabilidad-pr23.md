# Rentabilidad y Subida · PR23 · 09/12/2026

## Alcance autorizado

Víctor verificó PR22 en Production y encargó PR23 a las 00:30 CET. Esta entrega se implementa y publica **solo en staging**. Production permanece en PR22, SHA `b1112a329c5f93a8dab53045a2698c63efd98aa1`. Una publicación Production exige un nuevo «adelante», copia nueva restaurada/verificada, candidato selectivo, PR normal con checks verdes y rollback preparado.

PR22 está consumido y verificado. No se repiten su migración, matriz, guardado, replay, cachés, merge ni historial. No se cambia el motor financiero, los DTO publicados de Rentabilidad, sus lectores, los cinco bloques, Draxton, Dominios, resúmenes, acumulados, dependencias ni configuración. No hay usuarios o sesiones nuevos, escrituras ISP, correos, Brevo, Azure, bancos, scheduler ni automatizaciones.

## Subida: ámbito real del escenario

El selector de categoría conserva las categorías de catálogo e incorpora Red propia. Su selector de grupo usa la configuración efectiva de la matriz: Acceso radio residencial, Acceso dedicado empresa, Direccionamiento IP, Servidores y hosting, Hotspot y Telefonía IP. Otros grupos efectivamente guardados se conservan con su nombre; no se inventa una clasificación de TV, Otros o Interconexión.

La clasificación compartida es pura y requiere una fila acreditada de matriz. Los alias históricos estrechos de Acceso a Internet distinguen Perdiu/Volibri de Trencalòs/Pingüí. Servicios IP y Telefonía IP conservan sus equivalencias documentadas. La categoría especial Red propia selecciona únicamente su producto canónico; los contratos externos que soportan el puente T/R no entran por compartir un componente. DECT excluido por la matriz tampoco entra.

El estado incorpora `scope` opcional, versión 1, con categoría, producto y grupo de red. La API valida su forma estrictamente, rechaza campos extra, versión incorrecta, grupo sin ámbito Red y combinaciones incompatibles. No cambia la autenticación, autorización ni protección de origen. Los escenarios anteriores sin `scope` conservan su cálculo.

El motor compartido navegador/servidor mantiene el dataset y sus índices originales. Precio, variación de coste y bajas se aplican únicamente a los contratos del ámbito. Los excluidos conservan precio y coste, con incremento cero. Sus ajustes permanecen guardados para recuperarlos al restablecer el ámbito. Resumen, producto, cliente y exportación usan esa misma selección. Buscar, filtrar por tipo o margen y paginar solo modifica la vista.

Los costes se asignan antes del filtro con el censo y divisor originales. Los componentes públicos muestran real/estimado y reconcilian a céntimos con el coste ya asignado. No se redistribuye un pool por filtrar ni se expone matriz, pesos privados, tokens o costes individuales de personal.

## Rentabilidad: tabla de contratos

Por producto y Por cliente comparten siete columnas: Cliente/contrato, Tarifa, Mb, Ingreso, Coste, Margen €, Margen %. Las filas de cliente muestran euros sin céntimos y separador de miles; los contratos mantienen céntimos. El porcentaje es rojo por debajo de cero, ámbar entre 0 y 25 inclusive y verde por encima de 25.

La ordenación accesible de margen €/% ordena clientes y sus contratos con las métricas existentes. Los valores nulos quedan últimos en ambos sentidos. Componentes y fuentes se consultan desde información compacta accesible; códigos AUTO y cuota mensual quedan en el detalle, no ensanchan las columnas.

La selección por proveedor conserva coste parcial y margen «—», con «Margen pendiente · coste parcial». Un coste pendiente no se presenta como cero. Los costes estimados canónicos mantienen la etiqueta provisional. La categoría Red propia se incorpora también a la navegación Por cliente sin sustituir INTERNET ni las categorías oficiales.

## Cifras y bases de comparación

La prueba sobre DTO realmente publicados PR22 conserva ingreso enero–noviembre 1.095.847,75 € (1.095.848 € en pantalla), consolidado antes 319.702,57 € y después 225.238,97 €. IO después conserva 69.239,28 €; junio 7.499,00 €; diciembre abierto queda fuera.

Noviembre Red propia publicado conserva 195 contratos, ingreso 7.659,89 €, coste 2.987,53 € y margen 4.672,36 €. Sus contratos tabulados suman coste 2.896,47 € más puente 91,06 €; no se reasigna el puente para aparentar un subtotal diferente. El anual conserva margen **57.788,10 € por suma mensual**, no 57.788,11 € por resta directa de agregados. El céntimo de abril y la base de margen publicada no cambian.

El contraste real de staging comparó `construirDataset` anterior, HEAD `fbad7fb577dc9ef62a2943f0f03af534992a54d3`, con el nuevo dentro de una única transacción RepeatableRead/READ ONLY. PostgreSQL mantuvo `default_transaction_read_only=on` y el adaptador de componentes se activó únicamente en el proceso local del arnés, sin cambiar guardas ni variables Vercel. Pasó la identidad exacta de staging y una fachada exclusiva SELECT. Los campos financieros previos de 1.067 contratos y 307 clientes resultaron idénticos; solo se añadieron etiquetas y componentes públicos. Hubo 18 consultas y cero escrituras.

Staging conserva su diferencia anterior: consolidado antes 319.344,58 € y después 224.880,98 €, ambos 357,99 € por debajo de Production. No es un delta PR23. El informe real de staging conserva revisión 33 y su huella anterior. No se refrescan fuentes ni se incorporan los cambios aplazados de Draxton/Dominios para forzar paridad entre entornos.

El primer contraste local se ejecutó con `IO_PRODUCTION_READ_ONLY=1`, que desactiva el adaptador staging; su recibo se conserva como diagnóstico y no acredita componentes. El contraste válido tiene sufijo `staging-ro-components`, flag de proceso 0, PostgreSQL READ ONLY y comprobación explícita del adaptador activo.

## Pruebas y capturas

Clasificación y paridad de DTO publicados: 3/3 correctas. API scope, exportación y guardado sintético: 3/3 correctas, sin escrituras reales. Tabla compacta PR23: 10/10 correctas. Regresión integrada de selección PR22: 12/12 correctas tras adaptar categoría adicional y posiciones SSR al estado guardable; mantiene negativas, selección, proveedores, nulos y privacidad.

El cierre añadirá los resultados efectivos de la batería completa, build obligatorio, diagnósticos de tipos de archivos cambiados, checks, SHA y READY. No se declara TypeScript global verde: el proyecto conserva diagnósticos heredados ajenos al alcance.

Las capturas se generan con componentes reales en un render local offline. Rentabilidad utiliza el DTO público PR22 aceptado; Subida utiliza el DTO real de staging obtenido en solo lectura. Cada imagen identifica fuente y ausencia de sesión autenticada. La revisión autenticada en staging corresponde a Víctor/Claude con la sesión existente, después de READY.

## Parada y publicación

Errores del lanzador o comprobadores locales se corrigen y se continúa. No hay autorización Production en PR23. Los criterios de parada de aplicación/huellas/reversión sobre copia restaurada y de aplicación o cifras Production siguen vigentes para una eventual autorización posterior, no se ejecutan ahora.

Antes del push staging se exige `pnpm build`, fuentes estables, pruebas y checks locales pertinentes. Solo se publica la rama staging y se verifica el SHA exacto de su despliegue nativo. El historial `desarrollo_historial` se actualiza exclusivamente en staging y no duplica los asientos PR22 ya consumidos.

## Validación integrada · 09/12, 00:55 CET

La batería final descubrió 556 pruebas: **555 correctas, cero fallos, una integración omitida**, con fuentes estables. El inventario administrativo pasó. El primer intento tuvo un único fallo del arnés de proyección PR22: su lista blanca de módulos puros no incluía el nuevo helper de clasificación. Se añadió exclusivamente ese módulo sin admitir IO ni relajar la comprobación del corpus. Se corrigieron además el literal BigInt del doble API y el tipo de filas HTML del arnés UI, sin cambiar target, dependencias o runtime. Se conservaron los recibos de ambos intentos.

El chequeo TypeScript final contiene 176 diagnósticos globales heredados y **ninguno en los archivos PR23 cambiados o nuevos**. No se declara `tsc` global verde. Pruebas, tipos y áreas comparten huella de código `03811bc5d668e9ce31e2304f268932d529cab225edb43fa09219f0423a02fa32`.

Áreas pasa sus 17/17 suites puras, pero la puerta local de publicación sigue roja por `20261202_area3_easy_auto_ventana_20261125`: una migración anterior que contiene `DROP CONSTRAINT` y no figura en su baseline. Su SQL, baseline y comprobador son idénticos al HEAD anterior `fbad7fb5`; PR23 no añade ni modifica migraciones. Se conserva ese bloqueo, sin excepción nueva ni modificación de guardas. Esta revisión no autoriza Production ni un merge general de staging. Una futura candidata selectiva deberá pasar la puerta completa correspondiente.

Diez capturas finales de componentes reales fueron revisadas. Red y Por cliente conservan sus siete cabeceras visibles y tabla sin overflow a 1360/1024; XOC mantiene margen pendiente. Las páginas no desbordan el cuerpo a 400 px. Subida selecciona 101 de 1.067 contratos para Acceso radio residencial y los 101 incluyen componentes. El motor mantiene intactos los excluidos con precio, coste y bajas configurados. No hubo peticiones HTTP ni errores de página. Las tablas nativas de Subida mantienen scroll interno a 1024/400; no se cambió su diseño completo.

El arnés offline Subida utiliza `migracionLista:false` y aprobación deshabilitada. Su aviso de migración pertenece al arnés y no acredita el estado real de la base. Solo dos GET fueron respondidos en memoria desde el DTO; no se solicitó guardado ni se abrió una sesión.

El commit de staging y su build obligatorio se realizan a continuación. READY, historial y humo solo se comunicarán tras sus resultados efectivos.

## Revisión de Víctor y matriz v4 · 09/12, 09:12 CET

La decisión de Víctor del 09/12 a las 08:44:46 CET amplía el alcance anterior exclusivamente en staging. Autoriza modificar cuatro filas de la matriz vigente desde enero de 2026 y refrescar las cachés nativas, junto con las correcciones de presentación. Sustituye la prohibición previa de asignar esas cuatro tarifas. Production continúa en PR22 y no está autorizada. Subida, sus filtros aprobados y sus fórmulas no se modifican.

SERVICIOS VARIOS de STE, contrato 5057, recibe Cogent por 1.000 Mb y Templus con peso 1; no consume XOC ni RIPE. AP HOTSPOT consume solo Templus con peso 0,2. WIFI4EU tiene consumo de red cero acreditado y nota «solo coste de personal». MANTENIMIENTO SERVIDOR/DATA queda fuera de la matriz, con «pendiente revisar» y margen parcial del cliente sobre sus demás contratos. INTERCONEXIÓN DE OPERADOR XOC conserva IPs cero y su consumo cero validado.

La configuración conserva las 33 filas y cambia exactamente esas cuatro. El guardado nativo único terminó correctamente: versión 4, actor existente 3 (Víctor), procedencia `ASSISTED_USER_INSTRUCTION`, ejecutor Manus y fecha de instrucción 08:44:46 CET. Hash de configuración `5c6bb16576a5ddd6e081c8b9302b1050c9f54ec67cc1d742ccc64a08550781bb`. Revisión staging después del guardado: 37. No hay nueva migración, usuarios, sesiones, fuentes ISP, envíos, variables Vercel ni ejecución diaria.

## Alcance del reparto y conservación de cifras

La primera simulación detectó que SERVICIOS VARIOS también nombra 43 contratos de otros productos. Se descartó antes de guardar. El core compartido limita las nuevas filas SERVICIOS VARIOS y AP HOTSPOT al producto canónico Red propia. Conserva los puentes históricos Templus/RIPE de las demás tarifas. Las regresiones verifican que los homónimos externos no reciben el nuevo reparto, que STE sí recibe sus 1.000 Mb y que PBX externo conserva su puente anterior.

Noviembre mantiene ingreso Red propia 7.659,89 €, coste 2.987,53 € y margen provisional antes de personal 4.672,36 €. Los pools conservan Templus 1.254,60 € ESTIMADO, XOC 737,78 € ESTIMADO, Cogent 845,00 € REAL y RIPE 150,15 € ESTIMADO. Saldo sin repartir cero en la simulación de cada uno de los doce meses. El ingreso y los cinco bloques permanecen intactos, con Draxton y Dominios preservados.

La comparación corregida de noviembre asigna a STE 5057 Templus 7,28 € y Cogent 436,24 €; XOC y RIPE cero. Los contratos Red suman coste 2.898,27 € y el puente fuera del producto 89,26 €, frente a 2.896,47 € y 91,06 € anteriores. El puente no es coste sin repartir. Se conserva el ajuste histórico de ingreso −0,08 € entre contratos y producto.

Acceso radio residencial conserva ingreso 2.005,17 €; su coste pasa de 2.010,50 € a 1.685,64 €. El margen pasa de −5,33 € a 319,53 €, y los clientes residenciales negativos de 44 a 14. El libro final incluirá todos los negativos antes o después, las tarifas, los grupos, las cuatro fuentes y los ejemplos solicitados; se vinculará a los datos nativos efectivamente publicados, no a la simulación descartada.

## Presentación y metadatos públicos

Ingreso visible cero muestra porcentaje «—», neutral, con «sin ingreso en el mes», aunque el raw conserve un residuo de céntimos. Un cero acreditado vence las marcas legacy de pendiente; un coste raw explícitamente nulo nunca acredita cero. Sin matriz aparece en gris, y el cliente conserva margen parcial y su base conocida. El subtotal de Por cliente usa el mismo margen parcial que su porcentaje. Mb se muestra «—» en servicios no acceso. Notas compactas de WIFI4EU y mantenimiento se presentan bajo el coste, escapadas y sin datos individuales de personal.

El lector nuevo de metadatos opera solamente en staging y en modo real, después del ACL vigente. Usa transacción RepeatableRead/READ ONLY, identidad exacta y solo versiones guardadas. La semántica está vinculada a la huella de la matriz que produjo el informe; una matriz futura o distinta no reinterpreta una caché vieja. No recalcula costes ni escribe cachés. El anual conserva sus fórmulas y la suma mensual nativa.

La auditoría actual preparó doce resúmenes y veinticuatro detalles v3 en solo lectura. Comparada con la caché previa de noviembre, todas las cifras y estados financieros son idénticos. Solo difieren los metadatos de snapshot noviembre 19→20 y diciembre 14→15, ya creados por la ejecución diaria consumida de esta madrugada. El certificado separado comprueba exactamente esos dos campos y la huella del recibo original; no se borra ni se modifica la evidencia de auditoría. Las cachés antiguas no daban HIT con revisión 36: la nueva preparación/publicación v4 tendrá que acreditar el HIT en ambos modos y los doce resúmenes.

## Validación de revisión y cierre pendiente

Batería integrada final `v4-review-3`: 580 pruebas, **579 correctas, cero fallos y una omitida**; inventario administrativo correcto y fuentes estables. Huella de código `7a83d27ac54775d25b4ccc64837cf02e7092129b2d49e100ce30e69e503986e9`. TypeScript conserva 176 diagnósticos globales heredados, ninguno en los archivos modificados o nuevos. Las dos correcciones adicionales de nulos raw y subtotal parcial pasaron una revisión independiente y sus regresiones.

Las áreas pasan 17/17 pruebas puras. La puerta completa sigue bloqueada exclusivamente por la migración previa `20261202_area3_easy_auto_ventana_20261125`; no se modifica SQL, baseline ni comprobador para ocultarlo. No autoriza Production ni el merge general de staging.

A continuación se prepara y verifica el resultado nativo v4 de los doce meses, con fuentes y otras versiones intactas, resumen/bloques/ingresos/personal exactos y protección de productos ajenos. Después se publican las nuevas cachés con CAS y se comprueba cada HIT. El commit staging exige build del SHA exacto antes del push. READY, historial nuevo, Excel y capturas se comunicarán solo tras sus resultados efectivos. Las capturas son renders locales de componentes reales con datos de staging y rótulo no autenticado; la revisión autenticada corresponde a Víctor/Claude con su sesión existente.

## Censo de Subida autorizado · 09/12, 11:18 CET

Víctor cierra la diferencia del 181 y autoriza publicar PR23 más la matriz v4 con backup estable, rollback PR22 ensayado y paridad. El censo se aplica únicamente en Subida de precios después del reparto de costes. Rentabilidad conserva sus contratos, los cuatro componentes y el saldo sin repartir cero; no se traslada allí el coste de las bajas.

La decisión versionada excluye las bajas acreditadas 971, 5672 y 5699 al corte correspondiente. Los siete pendientes de identidad permanecen dentro desde noviembre con «por verificar en ISP». Los contratos sin ingreso positivo permanecen dentro con «sin ingreso en el mes»; se conserva cualquier abono con su importe y signo. El coste asignado a las bajas se traslada al saldo de Subida sin redistribuirlo a los supervivientes. Saldo no es contrato ni recibe subida.

El censo esperado de noviembre es 191 contratos: 184 acreditados y siete por verificar. Los doce sin ingreso positivo son un subconjunto: once ceros exactos y el abono 1319 de −22,16 €. No son doce ingresos transformados artificialmente a cero. La vista inicial mantiene enero–octubre y su propio corte; el cierre de noviembre se comprueba seleccionando un período que termina en noviembre.

El padre limitó expresamente el cambio al dataset de Subida: retiró la llamada censal que se había extendido al overlay y al lector de Rentabilidad. Los tests de integración deben comprobar esta separación, además de importes, ámbitos y etiquetas. SHA, build, PR normal, READY y registro de historial se comunicarán únicamente cuando estén verificados.
