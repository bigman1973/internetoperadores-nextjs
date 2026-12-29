# M8 · Lector confirming en producción · 29/12/2026

Víctor/Claude dio el adelante el 29/12 a las 18:15 para promover únicamente el lector de PR108. Esta rama parte de main `0f31de405972d1b3b2eb4aa43d27a07f775cd2d8` y añade el predicado documental que ya está publicado y probado en staging. No promueve staging entero ni altera C11, B4, importadores, importes, permisos o esquema.

## Recorte

La factura descubre un ingreso genérico por su línea de liquidación confirming vigente, la cuenta depositaria exacta, el neto exacto y la ventana documental de cero a cuatro días. El prefiltro no oculta fuentes documentales inválidas. C11 mantiene su autoridad sobre documentos, hashes, versiones, capacidad y unicidad.

Las guardas existentes siguen excluyendo duplicados bancarios, bancos utilizados por vínculos legacy o B4, fechas anteriores a la emisión y fuentes inexactas. El lector no genera movimientos ni confirma cobros. Las quince liquidaciones del análisis anterior se confirmarán a mano, con documentos completos y validación viva; el escenario de 68 facturas no se aplica.

## Extractos nuevos

Cada llamada a `readPropuestasFacturaM8` vuelve a consultar los movimientos y las fuentes C11 actuales en una transacción RepeatableRead de sólo lectura. No conserva una generación ni una caché propia. La regresión añadida comprueba la secuencia sin abono → incorporación sintética de un abono posterior al 20/11 → propuesta documental → segundo abono exacto y bloqueo por ambigüedad. También comprueba que la búsqueda no crea cobros ni vínculos.

El importe cobrado real se obtiene del lector B7 después de las confirmaciones humanas, no del número de candidatos ni de importar extractos. Los extractos anunciados para el 30/12 todavía no se han importado durante esta promoción; el nuevo recuento queda pendiente de esa operación y de las decisiones documentales.

## Publicación

La rama inhibe exclusivamente su Preview automático. Se realizan pruebas focalizadas y `pnpm build` aislado antes del push; A4 integra mediante PR revisado y CI verde, comprueba la copia restaurable autorizada y anota el despliegue anterior. El historial nuevo se registra sólo tras el READY final de producción, sin repetir 803 ni 1425.

No se hace QA autenticada por agentes, no se modifican variables de producción, Azure o usuarios y no se escriben datos en ISP. El build conserva la configuración previa de omitir el typecheck global; no acredita una aceptación global.
