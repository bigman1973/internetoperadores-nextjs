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
