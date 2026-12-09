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
