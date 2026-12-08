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
