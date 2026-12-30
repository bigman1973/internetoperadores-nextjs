# M8 · Transferencias directas · 30/12/2026

## Alcance

Corrección exclusiva para staging. No confirma cobros, no edita facturas ni ISP, no añade usuarios/permisos ni variables de producción. La publicación en producción necesita un nuevo adelante de Víctor.

## Corrección

El lector `readPropuestasFacturaM8` introducía comentarios `--` en dos plantillas SQL. El tokenizador de la guarda ISP rechaza deliberadamente esas plantillas y devolvía `ISP_ORIGEN_NO_EDITABLE` antes de ejecutar la consulta. Los comentarios se trasladan fuera de SQL; `prisma.ts`, el catálogo y la guarda ISP quedan intactos. No se elimina ni se intercepta la excepción para simular una búsqueda sin resultados.

M8 compara referencias sin espacios, conserva límites alfanuméricos y los signos de los demás formatos. Admite el formato compacto DRAX seguido de año de dos cifras y número: `Drax26108` corresponde a `DRAX26/108` exclusivamente cuando el cliente normalizado y el importe pendiente coinciden exactamente, sin deducciones. No se generaliza la eliminación de barras a otros números de factura.

La comparación de cliente M8 ignora espacios y puntuación bancaria `.,&`, además de los pliegues Unicode/caso/acentos ya existentes. Conserva todas las letras, números y la forma jurídica; no usa similitud, aliases ni omite palabras. La referencia compacta no permite una confianza alta por importe aislado. El prefiltro SQL es un superset; vuelve a leer co-citas y duplicados de cualquier cliente/estado, incluidas facturas anuladas, y el motor decide. Se mantienen límites/sentinelas, capacidad B4, fecha, legacy, duplicados, vínculos y confirmación humana.

Un residual de cinco céntimos, como el de DRAX26/96, permanece como propuesta de confianza baja, sin cierre ni línea de ajuste inventada. No se incluye como coincidencia exacta ni confirmación en bloque.

Crear un documento conciliable y un vínculo B4 mediante sus claves escalares es una operación del panel, no una edición de la factura de origen ISP. La guarda sigue rechazando cambios fiscales y escrituras nested sobre el origen.

## Comprobación

`pnpm test:m8:direct`: normalización, negativas, lector completo con middleware ISP real en memoria, SQL real en PostgreSQL local vacío y regresiones C11. `pnpm test:m8`: batería M8 completa. Se conservan además los oráculos existentes `test-tanda3-isp-origen-prisma.ts` y `test-impersonation-sql-classifier.ts` sin cambiar sus expectativas.

Los tests locales no sustituyen la lectura de datos reales ni la aceptación de Víctor. El recuento real se obtiene por un caller finito del lector nativo corregido con transacciones de solo lectura, sin ejecutar confirmaciones ni refrescar la proyección persistida de Conciliar. La lectura autenticada/descargas reales corresponden a Víctor/Claude; no se simula aceptación global.

## Confirming: acción humana

Pantalla `/admin/finanzas/conciliar`, pestaña **Bandeja**. Filtrar por el movimiento o banco/importe y seleccionar el abono. Una proyección C11 vigente y lista aparece verde, con el documento agrupado y el botón **Confirmar** en el lateral. Las candidatas del 03/12 Santander y 14/12 BBVA deben revisarse allí por una persona. El botón exige la cuenta cuadrada (paso 2), permisos y revalidación de fuente/cierre/capacidad en servidor.

Una lectura nativa C11 no garantiza que la proyección persistida de esa pantalla esté actualizada. Si la fila no aparece verde o no está disponible, no se debe forzar ni sustituir por «Confirmar soporte documental»: ese botón sólo acredita un soporte y no confirma el cobro. Este arreglo no refresca proyecciones ni pulsa ningún botón de confirmación.
