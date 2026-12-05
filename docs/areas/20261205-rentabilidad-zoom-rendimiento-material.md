# Rentabilidad · Zoom, rendimiento y material ISP

## Autoridad y punto de partida · 05/12/2026 14:45 CET

Víctor ha revisado y aceptado Production con su sesión: cinco bloques y subgrupos de Instalaciones correctos. Noviembre: ingreso **63.208,97 €**, margen antes de personal **17.753,80 €**, después de personal **9.166,20 €**, acumulado enero–noviembre **332.228,32 €**. La publicación aceptada corresponde a main `d22a4b4988475767c088d284a90c53acad95d8e2`, PR normal #13 y despliegue `dpl_7Butc2HoFahnpkwpnrFVcCmCXPqN`. El recibo de esa publicación permanece separado e inalterado.

El nuevo encargo es **STAGING primero**. **No autoriza otra publicación, carga ni cambio de datos en Production**: hace falta un nuevo «adelante» de Víctor y el protocolo de copia verificada y rollback. Las consultas necesarias a las fuentes existentes son de solo lectura. No se repiten la carga nativa de 324 documentos, las doce DRAX ni los cambios de contratos o balance ya aceptados.

## 1. Zoom / Westelco

Auditar el coste de Zoom incluido en IO telecom de noviembre, con identificación de las facturas, base sin IVA, período documentado y tratamiento efectivo. Contrastar la sospecha de licencia anual íntegra sin darla por demostrada. Repartir ingreso y coste anuales por los doce meses reales de licencia y conservar las fechas reales de factura, transferencia y cobro para tesorería. No extender el reparto anual a Acens, Cloud 101, Google u otros productos sin su evidencia propia. La comparación de IO telecom debe utilizar una misma base de datos y versión; separar cambios de coste/devengo de diferencias históricas staging–Production.

## 2. Rendimiento

Medir la ruta real que tarda aproximadamente 45 segundos y acelerar la lectura a pocos segundos mediante agregado precalculado/caché o bloques bajo demanda. La optimización por sí misma no cambia ningún importe, signo, exclusión de costes pendientes, regla de reparto, acumulado ni etiqueta de estimación. La clave/validez de una caché debe separar ambiente, versión de fuente/publicación, año/mes y alcance público, sin introducir datos de personal individuales ni omitir permisos o guardas. Registrar por separado lecturas frías y calientes y cualquier limitación pendiente; una prueba local no se presenta como un tiempo medido en Vercel.

## 3. Quince instalaciones · líneas y precio_costo

El límite de 512 claves pertenece al inspector y **no acredita una limitación ni ausencia de datos de ISP**. La orden nueva autoriza lecturas acotadas por partes, paginación `mostrar`/`pagina`, filtros por factura o ID y selección de menos campos, hasta obtener las líneas de las quince INST mayores de 2026. Sustituye las restricciones instrumentales de los pilotos anteriores que fijaban nueve parejas página/mes; no amplía el censo de quince instalaciones.

Se utiliza el puente ya configurado, solo GET, sin sesiones web y sin escrituras ISP. Los nuevos filtros se validan y limitan en servidor, sin aceptar consultas arbitrarias ni destinos libres. La ruta `facturas_avanzadas` ya está autorizada en el puente; si hiciera falta cambiar la lista cerrada de nginx se informa antes. No se cambia el VPS ni se reconstruyen secretos.

Los campos materiales previstos son `product_name`, `id_articulo`, `cantidad`, `precio_producto`, `total_linea`, `precio_costo` e `iva`; la forma y semántica realmente recibidas gobiernan el parser. Coste ausente o ambiguo permanece pendiente, no cero. El material con coste ISP no vuelve a sumarse como compra vinculada: las compras verifican o cubren las líneas sin coste. Un coste material no cierra automáticamente mano de obra ni todos los costes del proyecto.

## Límites y verificación de entrega

- Trabajo en `staging`, commits convencionales, pruebas y `pnpm build` obligatorio antes de cada push; build con dependencias propias ya autorizadas, sin mutar el `node_modules` compartido del repo ni cambiar versiones.
- Sin usuarios ni sesiones nuevos. Claude/Víctor realizarán las capturas autenticadas con su sesión existente después de READY.
- Sin correos, Brevo, Azure, escrituras ISP, cambios de variables, scheduler ni nuevas automatizaciones.
- Historial de desarrollos al cierre, sin convertir la aceptación de Production en una nueva autorización de publicación.
- Los resultados, tiempos reales, evidencia y estado READY se añadirán una vez verificados; este registro de alcance no anticipa que estén completados.

## Primera integración verificada · 05/12/2026 15:18 CET

Staging `5e8eb57eae07fc622b14bb4c3d5d8348c48fb4b1`, deployment `dpl_G8HtdhsBfU3Sms7qKNB26ucGiFnW`, READY Preview, región `sfo1`, alias `staging.internetoperadores.com` comprobado por Vercel. Build limpio con dependencias propias y fuente exacta: PASS. Regresión ampliada: **1.109/1.109**, cero fallos y cero omisiones, con los dos corpora privados reales activados. Se conservaron los recibos del primer intento: el build ya había pasado, pero el runner forzaba READ_ONLY también sobre tests sintéticos y dos loaders de pruebas estaban desactualizados; se corrigieron sólo el entorno del runner y esos mocks, no las guardas de aplicación.

Humo anónimo del alias: Rentabilidad redirige a acceso (HTTP final 200), API del reporte devuelve 401 y proveedores de autenticación 200; ningún 5xx. No equivale al humo de una sesión autenticada ni mide el tiempo del reporte. Sin usuarios ni sesiones nuevos.

La Action del historial terminó en éxito, pero omitió el insert al faltar `STAGING_DATABASE_URL` exclusivo. Se suplió manualmente sólo en BD `io_staging_finanzas`, con host/puerto/usuario corroborados y transacción deduplicada: registros **1092–1095**, uno por los cuatro commits. No se cambió ningún secreto ni configuración, ni se acudió a Production como alternativa.

### Quince INST: el límite de 512 ya no interviene

El primer objetivo se contrastó expresamente con número/cabecera mínima página 0, número/cabecera original página 0 y número/mínimo página 1: las tres variantes fallaron la validación cerrada con `ISP_ADVANCED_RESPONSE_INVALID`. No se reintentaron automáticamente ni se aceptaron identidades por conjetura.

El preset de página original, mismos siete campos de detalle, dio **15/15 HTTP 200, identidad exacta y escaneo completo**: cada objetivo tiene **598 propiedades escalares, una sola estructura raíz y cero estructuras ARRAY/OBJECT hijas**. En esa forma recibida, seis campos materiales están ABSENT y `iva` es STRING de cabecera. Los ocho contenedores conocidos están ausentes. Se ejecutó un GET por objetivo, con concurrencia máxima dos y cero retries; no escrituras ni importaciones. Los recibos son exclusivamente tipos/contadores, no filas de cliente ni valores de material.

Esto demuestra que ya se inspecciona más allá de las 512 claves. **No demuestra que ISP carezca de detalle**: queda resolver si existen columnas serializadas o si el formato de selección/filtro enviado no es el que espera el proveedor. Se continúa la investigación de la forma efectiva y de los parámetros; no se anuncia extracción de líneas/precio_costo ni incorporación al panel todavía.

### Zoom y rendimiento: pendientes explícitos

La auditoría identifica la factura Westelco `2026/741`, base 5.309,67 €, cargada íntegra por legacy, y `2026/739`, base 134,91 €, tratada como 11,25 € de noviembre. Las ventanas guardadas son candidatas documentales; seis recibidas y las diez ventas carecen de período acreditado en el panel. La comprobación RO adicional de conceptos, líneas y todo el OCR guardado no encontró otras ventanas; los once originales sólo tienen referencia OneDrive, sin URL de archivo descargable. No se accedió a correos ni SharePoint. **15.200,11 € de IO es sólo el escenario quirúrgico condicionado de dos facturas, nunca un coste Zoom/IO completo aprobado.**

El cursor conserva filas/columnas y cifras; el resumen precalculado y la carga diferida siguen en desarrollo separado. El objetivo de pocos segundos aún no se declara cumplido. Production y sus cifras aceptadas siguen intactas.

## Segunda integración y descubrimiento real · 05/12/2026 15:40 CET

Staging `16aa1470ea5e88ea0b24688aaf3b918b2c66add2`, deployment `dpl_Ad3GSJK2off2t9hUpMmeyFZmiQk9`, READY Preview `sfo1`, alias `staging.internetoperadores.com` verificado por MCP. Build limpio propio PASS, fuente exacta estable, regresión **1.179/1.179**, cero fallos y cero omisiones. El primer intento de esta tanda pasó compilación pero falló un guard anual perdido en el wrapper; se corrigió conservando el comportamiento fuera de 2026. No se publicó el intento fallido.

Migración única aditiva `20261205_143000_area3_rentabilidad_fast_summary`, SHA-256 `f803823f45064d54fc6451a29925729ed050622cf68f89623778e66ccc89e6bd`, aplicada exclusivamente en `io_staging_finanzas` a las 15:29:48 CET, transacción e identidad exactas, 19 triggers ALWAYS/tgtype62, registrada en `_prisma_migrations`. Ninguna fila fuente alterada ni `migrate deploy`. El primer seed preparó los 12 meses pero abortó antes de insertar por un `LOCK TABLE` redundante rechazado por ISP; se retiró ese lock, no la protección ISP. El lock común de revisión BEFORE STATEMENT y CAS permanecen. Seed corregido: 12 meses 2026, revisión 1, preparación 102,744 s y publicación total 106,702 s, sólo cache pública, máximo 11.839 bytes/mes. No se repitió ningún rebuild.

Medición real nativa RO de noviembre (no HTTP/ACL/SSR): 30 muestras, p50 **680,08 ms**, p95 **744,91 ms**, DTO **11.739 bytes**. Contraste independiente con `getRentabilidadReport('2026-11','real')` nativo de Stage: legacy **38.229,93 ms**; los selected de los 12 meses son exactamente iguales a la matriz legacy, y noviembre conserva exactamente YTD, material y todo el resumen sellado, con revisión 1 estable antes/después. No se anuncia aún un tiempo autenticado de Vercel. Humo anónimo: acceso final 200, API401, providers200; sin5xx ni usuarios/sesiones nuevos.

### Forma efectiva de líneas encontrada, sin inventar precio_costo

Un nuevo GET `material-descubrimiento` ordinal1 `pagina-original` (mismo objetivo, cero retries) dio identidad exacta y 999.784 bytes HTTP. Único string JSON útil `cfg_cfdi` contiene configuración fiscal, no material. Una sola variante `pagina-minima` con `campos_cabecera=factura,fecha,base_imponible,base_imponible_operacion` y los siete campos de detalle devolvió identidad exacta, **60.395 bytes** y **`lineas_facturas` ARRAY de 13 objetos**. Es decir, reducir cabecera revela detalle; la cabecera completa anterior lo ocultaba. Campos realmente presentes en esas líneas: `descripcion`, `codigo`, `categoria`, `es_servicio`, `importe_remesar`, `cantidad`, `precio`, `impuesto`, `iva`; once líneas añaden `descripcion_ampliacion`. `precio_costo` está AUSENT en esta respuesta; no inferir coste cero ni que `precio` sea coste.

Un único ensayo `pagina-json` devolvió HTTP upstream200 y 61 filas, una coincidencia de número pero fallo **IDENTITY_MATCH**; no se aceptó la fila ni se reintentó. No se utiliza ese encoding. Se continúa con el extractor de la forma mínima acreditada y su integración RO bajo demanda en el piloto del panel. No se repite el lote antiguo de cabeceras ni se da la extracción/precio_costo por completada antes de probarla. No se ha cambiado nginx, VPS, secretos ni Production.

Fuente de estos hechos: recibos privados `20261205-fast-summary-stage-migration.json`, `20261205-fast-summary-stage-seed-v2.log`, `20261205-fast-summary-stage-measure.log`, `20261205-fast-summary-legacy-parity.json`, `20261205-tres-ajustes-stage-build-v4.json`, `20261205-material-discovery-stage-ready.json` y los tres recibos `material-discovery-16aa1470-o1-*`. Action `47531681586` éxito, pero historial automático omitido por falta de `STAGING_DATABASE_URL`; se completará manualmente sólo en Stage, sin cambiar configuración.

## Tercera integración preparada · lector y panel de líneas

El extractor puro acepta exclusivamente la forma real `lineas_facturas` y proyecta cabecera número/fecha/base y líneas descripción/referencia/cantidad/precio/importe_remesar/precio_costo. Conserva lexemas, ausencias y detalle vacío; no interpreta IVA, base de línea ni coste unitario/total. Coste siempre pendiente mientras esa semántica no esté acreditada. Diagnóstico de servicio `material-lineas` cerrado a ordinal1–15 y `pagina-minima`; `pagina-solo-costo` se permite sólo en descubrimiento técnico, no en el lector del panel.

Vista nueva diferida GET `?view=instalaciones-material-isp&year=2026`: Stage aislado, ACL viva, owner nativo SUPER_ADMIN3 activo, sin Actuar como, censo nativo de quince comprobado y TX RO cerrada antes de importar red. Cambio de número/fecha/base/censo aborta con409 antes de HTTP. Quince lecturas cerradas, concurrencia2 y cero retries/fallback, identidades contrastadas también al volver. Resultado permite fallos parciales sin convertirlos en detalle vacío/coste cero. Ninguna escritura de fuentes/cache, ninguna importación, ni HTTP desde SSR/resumen/global source. Simular/Guardar y compras candidatas existentes intactos.

El botón «Leer líneas de ISP (15)» ejecuta un GET sólo al pulsar; sin polling, retries ni carga automática. Estado separado, protección de doble click y salida contractual allowlist. Los precios se muestran como valores literales de origen, no BASE ni coste. Las pruebas focalizadas del extractor/descubrimiento del padre pasan271/271. Integración del agente:25/25 UI/lector,9/9 grupos API y49/49 core/store/bloques. TS global tiene diagnósticos previos fuera de estos archivos; no se presenta como verde. El padre verificará build exacto y regresión completa antes del push. La extracción real nueva y precio_costo no se anticipan como verificados.
