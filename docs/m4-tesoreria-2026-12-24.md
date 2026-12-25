# M4 · Tesorería de solo consulta

## Acceso y publicación

La pantalla es `/admin/finanzas/tesoreria`. Su única API es `GET /api/admin/finanzas/tesoreria`. Ambas comprueban la sesión y vuelven a consultar el usuario administrativo vivo. Solo entra el propietario configurado de Área 4, activo y con rol principal `SUPER_ADMIN`, fuera de «Actuar como».

Se propone `admin.finanzas.tesoreria` con acción V para una futura delegación de lectura a Contabilidad. Esta entrega no crea permisos, usuarios, roles ni asignaciones. Un permiso financiero heredado tampoco elimina la guarda local. La metadata nueva no tiene identidad baseline ni delegaciones y exige el runtime financiero existente. El traslado selectivo a producción retira únicamente la marca `stagingOnly` de las dos superficies propias; no abre otras superficies financieras.

El registro central incorpora exclusivamente el import y spread `TESORERIA_SECTIONS`. El proxy añade únicamente el alias de la raíz API exacta. Las pruebas propias retiran esos tres literales y comparan las huellas del MAIN inmediatamente anterior a M4; no usan un proxy ni un registro histórico de staging como oráculo de producción. Se preservan la autenticación nativa de producción y las entregas M5/M3 anteriores. Una revisión estática no acredita pruebas ejecutadas, nuevos permisos ni publicación.

La envoltura de presentación propia no monta el cliente que realiza GET durante una previsualización, «Actuar como» o sin las señales existentes de propietario y Superadmin. No sustituye ni relaja la guarda de servidor, y no modifica el contexto de rol compartido.

## Qué muestra

La vista Resumen contiene los últimos saldos acreditados por extractos, el pendiente conocido de clientes, devoluciones pendientes y confirming Draxton con vencimiento registrado. Los saldos incluyen su fecha y la fecha de corte del extracto; no se presentan como saldo bancario actual. Una ordenación intradía ambigua deja el saldo «sin dato».

Cobros permite buscar clientes y consultar deuda vencida en tramos 0–30, 31–60, 61–90 y más de 90 días. Las cantidades todavía en plazo y sin vencimiento se separan. La lista «Clientes que han dejado de pagar» selecciona devoluciones/impagados pendientes y vencimientos posteriores al último pago conocido. El motivo queda visible y no se infiere insolvencia.

La previsión cubre el día de consulta en Madrid y los 89 días siguientes: 13 periodos semanales, con el último parcial. Incluye gráfico, tabla y desglose de documentos. Los cobros se separan en remesas, confirming, administraciones, transferencias y otros; las salidas, en proveedores, nóminas e impuestos conocidos.

## Criterios de datos

- El cobro y pendiente de facturas emitidas reutilizan los lectores y el informe canónicos B4/B7/C11. No se calcula deuda restando un campo editable a un nominal.
- La identidad ISP–factura emitida utiliza exclusivamente su FK persistida. Nombres, números y coincidencias de importe no unen documentos.
- Un recibo devuelto conserva su fila con importe «sin dato» si falta evidencia suficiente. No se descuenta `importeCobrado` legacy. Un residual B7 cero no vuelve a aparecer como nominal devuelto pendiente; varias devoluciones no se reparten una deuda por suposición.
- B6 exige procedencia vigente, confirmación humana, operación aplicada no revertida, documento activo, movimiento justificado no duplicado y cierre físico exacto. El nominal histórico de B6 no sustituye al residual B7.
- El último pago usa evidencia de cobro. En pagos directos se exige la suma documental exacta y fechas comprendidas entre la emisión y el día de consulta; no se usa la creación de un registro ni una fecha editable de cobro como sustituto.
- Una subremesa se programa una sola vez cuando su pendiente concuerda exactamente con las facturas miembros canónicas. En ese caso sus facturas no se vuelven a añadir a la previsión.
- El vencimiento procede de la factura o de un plazo registrado para una entidad fiscal identificada de forma única por NIF. No se asignan 30/60 días por defecto.
- No se extrapolan transferencias habituales, nóminas o facturas recurrentes futuras. Se muestran los documentos existentes. La nómina aporta únicamente el neto pendiente; sin día de pago registrado queda sin programar.
- Los pagos fraccionados sustituyen al documento principal para no duplicar el impuesto. Los documentos y cuotas pagados se excluyen por sus fuentes existentes.
- Las cantidades desconocidas permanecen `null`. Los saldos conocidos parciales se rotulan como tales. En el resto de sumas, una cantidad desconocida impide presentar la suma como completa; ausencia de documentos no se convierte en cero euros.
- Los vencidos sin nueva fecha se mantienen fuera de las semanas. La cobertura y los avisos muestran exclusiones y datos pendientes de revisar.

## Solo lectura y límites

El lector verifica la identidad del runtime financiero ya aprobado, tanto antes como dentro de un snapshot PostgreSQL `REPEATABLE READ` con `SET TRANSACTION READ ONLY`. El helper nativo distingue staging aislado de producción y no configura variables ni bases. No importa sincronizadores ni ejecuta escritores de negocio. Las consultas tienen un límite centinela de 25.001 filas para rechazar poblaciones incompletas. Una respuesta JSON mayor de 4 MiB se rechaza completa antes de enviarse; no se recortan detalles ni totales silenciosamente.

Las respuestas son privadas y `no-store`. Los errores no incluyen SQL, credenciales ni un snapshot vacío que pudiera confundirse con saldos cero. El cliente solo realiza GET, cancela al desmontarse y ofrece reintento.

## Comprobaciones reproducibles

Pruebas ordinarias, sin base de datos:

```sh
pnpm exec tsx --test tests/tesoreria-core.test.ts tests/tesoreria-access.test.ts tests/tesoreria-registry.test.ts tests/tesoreria-returns.test.ts tests/tesoreria-finance-boundary.test.ts tests/tesoreria-production.test.tsx
pnpm test:area4:inventory
pnpm build
```

La suite ordinaria de devoluciones ejecuta además una consulta traducida en SQLite en memoria con datos sintéticos; no se conecta a PostgreSQL ni a bases financieras externas. La integración `tests/tesoreria-db.local.test.ts` está desactivada por defecto. Requiere opt-in `TESORERIA_LOCAL_DB_TEST=1`, PostgreSQL 16 local en `127.0.0.1:5432`, base y rol de prueba exactos `io_staging_finanzas`, el esquema vacío y el helper B4 original. Sus guardas rechazan bases externas, conexiones alternativas y datos preexistentes. No utilizarla contra staging remoto ni producción.

La prueba crea fixtures locales sintéticos y los limpia en `finally`. Comprueba saldos, proveedores, plazos fiscales, netos de nómina, impuestos, cuotas y evidencia B4 parcial/revertida/incoherente. Observa las opciones reales de la transacción y compara conteos y huellas de todas las tablas antes y después de dos lecturas idénticas.

Las comprobaciones visuales locales abarcan Chromium de escritorio y WebKit a 390 px, navegación de las tres vistas, tablas con desplazamiento interno y controles de al menos 44 px. Las capturas sintéticas se rotulan expresamente como prueba local; no acreditan sesión ni datos de staging.

## Aceptación en staging

Tras publicar el SHA final y comprobar Vercel READY, revisar con la sesión normal de Víctor: entrada Tesorería en Finanzas/Dinero, fechas de saldos, comparación de pendientes con Cobros canónicos, devoluciones recuperadas/partiales, confirming por vencer y límites exactos de las semanas. Revisar que los casos desconocidos conservan «sin dato» y que ninguna consulta modifica negocio.

La aceptación real de staging se cerró el 24/12/2026 a las 18:25 sobre el árbol de `01ab58a6c41548f791d4f7446ca91b798fd18036`. El historial incluyó siete desarrollos verificados. Hubo revisión de las tres vistas y del JSON completo; las alertas reales estaban vacías, por lo que no se acredita una lista real poblada, ni negativas de otras identidades, cabeceras HTTP observadas o QA móvil real. La captura de 390 px es sintética local y está rotulada como tal.

## Plan de traslado selectivo a producción

La autorización de Víctor establece la cola M5 → M3 → M4 → M6 → M1 → M2 primera entrega. M4 se prepara desde el contenido aprobado del árbol `01ab58a6`, no mediante su delta aislado ni un merge general de staging. No se incorporan el motor o puente de actuación de staging ni R2 de rendimiento, maps o streaming. No hay migraciones, cambios de esquema, dependencias, permisos, variables, usuarios ni datos financieros.

Las normas v2 de Víctor, del 25/12 a las 01:30, sustituyen las copias por turno y las autorizaciones por fases. Para esta tanda se reutiliza la copia reciente M5/M3 cuya restauración aislada completa con PostgreSQL 17.12 terminó con exit 0 el 25/12 a las 02:02:01. El recibo conserva aparte el fallo posterior de una consulta auxiliar; no se presenta como verde global ni exige otra restauración. M4 continúa con el adelante vigente y publicación serial tras FIN de M3, pruebas propias y build, revisión rápida y PR normal con CI verde. No se repiten copias, pins ni revisiones por archivo.

El padre MAIN real de M4 es `efa0ceb5f5c8eaa304bf489ab6bab75142efee5d`, con M5 y M3 preservados. El despliegue anterior anotado para volver atrás es M3 `dpl_mv2a96hncpLyp1xHMbCQtZv2PGji`, READY comunicado por WEB a las 02:06:16. El rollback de código no debe suprimir M5 o M3, restaurar datos ni cambiar configuración. La preparación local o un build no equivalen a publicación ni a aceptación real.

Tras READY en `www.internetoperadores.com`, verificar SHA, referencia, proyecto, alias y checks del nuevo despliegue y realizar la aceptación de solo lectura con la sesión existente. Revisar saldos históricos parciales, desconocidos, 90 días/13 semanas y última parcial, cuotas sin duplicar principal y estado real de las alertas. Las cifras de staging no son expectativas de las cifras de producción. No se promete una latencia antes de medirla realmente.

El historial final necesita el payload completo ratificado por WEB y a A4 como único escritor de los faltantes, con deduplicación SHA+título, cero actualizaciones y relectura separada de solo lectura. Solo después de estos gates se emiten FIN, liberación y «publicado M4 HH:MM». Este documento describe el plan y los criterios; no acredita por sí mismo que se haya publicado.
