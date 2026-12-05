# Piloto de materiales de Instalaciones · 04/12/2026 · Sólo staging

## Orden y alcance

Víctor revisó la adenda MAYORISTA y pidió el siguiente desarrollo a las 23:11 CET: cruzar líneas de ventas INST con facturas recibidas de material, propuesta explicable con confianza, revisión manual y reparto parcial con historial. Se empieza por las **15 instalaciones de mayor base positiva de 2026**, excluyendo MAYORISTA y conflictos de identidad. El resto no se amplía ni confirma automáticamente antes de su revisión.

Esta orden **no autoriza tocar Production**. Se trabaja y publica sólo en `staging`, con build previo. No se crean usuarios ni sesiones; la revisión autenticada y las capturas corresponden a Víctor/Claude con su sesión existente. Sin correos, Azure, Brevo, escrituras ISP, importaciones reales, nuevas variables, migraciones ni cambios de programación.

## Evidencia y propuestas

La auditoría real de staging encontró 129 INST positivas no Mayorista y seleccionó las 15 mayores por **45.794,36 € base**. Las 15, y también las otras 114, tienen `facturas_emitidas.lineas=NULL` y concepto «Factura Ventas». Las capturas `finance_sync_items_p2.source_data` tampoco contienen artículos: son cabeceras. Por tanto, en este dataset **ninguna propuesta automática acredita un vínculo**; costes totales, coberturas y márgenes permanecen pendientes salvo una futura decisión manual explícita.

En las 935 facturas recibidas observadas hay 300 detalles nativos y 540 con líneas sólo en OCR. La revisión conservadora identifica 12 documentos de proveedores de material válidos y sin reservas previas (9 Instant Byte, 2 Amazon y 1 V-Valley), no correspondencias con ventas. Saltoki tiene 19 pendientes y una copia contabilizada, ninguna aceptable aún. Se excluyen además ubicaciones actuales o históricas de confirming y se respetan las 23 imputaciones nativas confirmadas. Los recuentos son diagnóstico de cobertura, no una lista cerrada de proveedores ni permiso para asignar automáticamente esas compras.

Las fuentes son las líneas reales registradas de ventas y de facturas recibidas. Una cabecera «Factura Ventas», un proveedor habitual, un importe parecido o una fecha cercana no sustituyen el detalle de material ni prueban un vínculo. Las descripciones/referencias, cantidades, fechas e importes se muestran como evidencia; el grado de confianza es una regla explicable, no una probabilidad estadística.

Una propuesta sólo puede darse por inequívoca con referencia específica coincidente, cantidad acreditada, compra previa próxima, documento válido, líneas reconciliadas y ausencia de rivales/reservas globales. Propuestas automáticas son una vista derivada: no crean ni modifican facturas o vínculos nativos. Otras propuestas quedan pendientes de selección explícita.

Las facturas de proveedores de servicios, documentos de confirming/soporte, duplicados, conflictos de identidad y OCR pendiente no se convierten en coste real por coincidencia textual. Las compras no validadas pueden mostrarse para revisión, pero no se acreditan como coste mientras no cumplan el estado/calidad requeridos.

## Revisión y reparto

La pantalla permite buscar compras, seleccionar o quitar asignaciones y repartir parcialmente una compra entre instalaciones mediante importes base sin IVA y, cuando constan, cantidades y líneas concretas. Se conserva el plan completo por venta; un plan vacío desmarca sin borrar el historial.

La capacidad de una compra se controla globalmente: se tienen en cuenta las otras ventas, decisiones fuera del piloto y reservas de las vías nativas existentes. No se puede superar el importe o las cantidades de la compra ni reutilizar una asignación de otra fuente sin evidencia. El 100 % de una compra no equivale al 100 % del material de una instalación.

Antes de guardar se exige SIMULAR, resumen y confirmación. El servidor comprueba cuenta propietaria SUPER_ADMIN activa, sin «Actuar como», mismo origen, JSON limitado, versión/hash de la decisión y huella actual de las fuentes. Las decisiones se guardan como versiones append-only `reference` en el ledger existente, con esquema y clave propios, actor y fecha del servidor. No se reescriben facturas recibidas, ventas, vínculos nativos ni fotos anteriores. Conflictos devuelven 409, sin reintento automático.

Si cambia el detalle/estado/identidad/reserva de una fuente después de confirmar, el coste no se reaplica silenciosamente: queda pendiente de reconfirmación. Se mantienen versiones previas y el motivo del cambio.

## Lectura económica

Por instalación se muestran ingreso, **coste de material vinculado**, cobertura y **margen tras material**, con su base de evidencia. El margen tras material no es el margen final: no incorpora por suposición mano de obra, desplazamientos, subcontratas ni personal.

Sin detalle suficiente o sin cobertura completa, el coste total y el margen quedan **pendientes**, aunque se muestre el subtotal de material ya conocido. La cobertura usa cantidades/valor de las líneas que pueden acreditarse, no la relación coste/venta. Cuando Víctor declara explícitamente que el material está completo se identifica como declaración manual, sin fingir detalle documental inexistente.

El total del bloque conserva todos sus ingresos y su conciliación pendiente. El piloto no convierte las instalaciones fuera del alcance ni los proyectos Draxton en coste cero, ni duplica MAYORISTA, costes nativos o bolsa de personal.

## Entrega y límites

El recibo de entrega detallará las 15 instalaciones efectivamente disponibles, cobertura temporal de staging, compras candidatas, resultados automáticos/manuales, limitaciones de líneas, pruebas, build limpio, SHA, Vercel READY e historial. Los ensayos sintéticos no certifican persistencia o concurrencia real ni sustituyen el humo autenticado. Se enseñará ese resultado a Víctor antes de continuar con el resto.
