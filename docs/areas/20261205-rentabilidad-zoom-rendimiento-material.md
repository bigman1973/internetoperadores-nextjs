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
