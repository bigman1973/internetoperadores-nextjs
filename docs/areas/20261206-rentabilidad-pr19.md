# Rentabilidad · PR19 · Alertas y resumen compacto · 06/12/2026

## Autorización vigente

PR18 fue verificado y aceptado por Víctor en Production. Base: main `4d0d02b9afd119592fa984ecc7567453cf075795`, despliegue `dpl_9aRxNgQpS59RmCHuKPrZaVPJHACC` (READY). No repetir su publicación, historial ni cachés.

El encargo inicial PR19 pedía preparar staging y parar. La ampliación escrita del 06/12/2026 a las 23:28:51 Europe/Madrid autoriza publicar **esta noche** alertas + diseño + nota si y solo si las pruebas y el build están en verde, las cifras de Resumen coinciden exactamente con PR18, existe copia nueva verificada/restaurada y está preparado el rollback. Esta orden sustituye la parada inicial; si falta cualquier condición, Production permanece en PR18.

## Alcance

- Tarjeta «Ventas y costes sin casar» dentro de Alertas, desplegable «Ver alertas», con cliente, documento, mes, base, tipo de pendiente y acción sugerida. Se alimenta exclusivamente de los DTO nativos PR18 anuales Zoom y del ingreso excluido de IT en el acumulado cerrado. No depende de que la alerta se emita en el mes seleccionado y no recalcula márgenes.
- Foto esperada: BME ZOOM26/9 octubre 2.655,97 €; Semiconductores ZOOM26/5 abril 431,71 €; Sitges West Telco 2026/297 mayo 404,73 €; PSC West Telco 2026/569 septiembre 278,27 €; IT fuera de Draxton enero–noviembre 8.740,51 € de **ingreso excluido del margen**, no importe de coste. Las bases heterogéneas no se suman.
- La resolución procede del mismo casador West Telco ↔ venta ZOOM por cliente final exacto. Las excepciones históricas /297 y /569 pueden resolverse con una nueva venta única no reservada a las renovaciones PR18; la renovación PSC ZOOM26/4 permanece reservada incluso si falta o es inválida /324. Ambigüedades e identidades inválidas siguen pendientes. No se amplía el alcance temporal del casador.
- Resumen rápido y legacy: seis columnas por defecto (Bloque, Facturación, Coste, Margen, Margen %, Después de personal), filas normales, indicadores superiores y pestañas estilizadas. Peso, coste conocido/estimado, ingreso excluido y estado tras «Ver detalle». Metadatos de publicación y partición dentro de «Detalles»; subgrupos de Instalaciones plegados inicialmente. No hay nuevas consultas ni fórmulas financieras.
- Nota visible exacta: «Personal imputado: David (91 %) y Esteve. Técnicos de Draxton incluidos en el coste de Draxton. Estructura (Lorena y dirección) no incluida.» Es una aclaración de presentación, no una modificación de las reglas de reparto.

## Invariantes y validaciones

Se conserva el motor `2026-12-06.business-blocks-v9-pr18-invoice-classification`, los DTO, las claves de caché y los lectores nativos. No se regeneran cachés por rutina: primero se prueba paridad completa y se comprueba HIT de la foto vigente.

Cifras obligatorias de PR18 en EUR: IO después de personal enero–noviembre **69.239,28**; consolidado antes **319.702,57** y después **225.238,97**; IO junio después **7.499,00**. Además, abril sin clasificar cero y diciembre ABIERTO, con margen/después null y excluido del acumulado cerrado. La bolsa y las reglas de personal quedan intactas.

Copia nueva `20261206pr19pre`: 06/12/2026 22:30:38Z–22:34:11Z; 117.418.233 bytes; SHA-256 `d9494bbbe4ac2e4026b3c5330abca67c35569e76fa8ebf02115640c610cfdb3c`. Restauración ejecutada exclusivamente en PostgreSQL local socket 5432, 257 tablas y 321.190 filas, huellas de todas las tablas idénticas, cero diferencias y cero escrituras en origen.

El recibo final debe identificar los builds efectivos de staging y candidata, pruebas y omisiones, paridad nativa de doce resúmenes/acumulados y 24 detalles, checks normales del PR, READY/alias y humo anónimo. El check global de staging puede arrastrar una migración ajena ya documentada en PR18; no se modifica ni se relaja. La candidata selectiva desde main debe pasar el check de áreas normal.

Capturas: render local de los componentes reales y DTO reales aceptados, CSS/fuentes del proyecto. No equivalen a una sesión autenticada de Production. El humo autenticado lo realiza Claude/Víctor con su sesión existente. No crear usuarios ni sesiones.

## Rollback y exclusiones

Rollback preparado: reponer tráfico al despliegue PR18 `dpl_9aRxNgQpS59RmCHuKPrZaVPJHACC` si falla el despliegue, el humo o la paridad. No restaurar automáticamente la BD ni considerar una diferencia informativa ajena como fallo del despliegue. Sin migraciones ni cambios de variables; fuentes financieras y cachés PR18 intactas. Registrar por separado los desarrollos de alertas y presentación en `desarrollo_historial`, sin repetir PR18.

Fuera: pilotos/editores exclusivos de staging, escrituras ISP, ejecución ISP manda por scripts, Brevo, correos, Azure, bancos, cobros, scheduler y nuevos reintentos/automatizaciones. Los tres encargos posteriores a la reunión siguen aparcados.
