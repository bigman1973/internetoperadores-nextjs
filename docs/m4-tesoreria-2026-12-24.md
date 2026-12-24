# M4 · Tesorería de solo consulta

## Acceso y publicación

La pantalla es `/admin/finanzas/tesoreria`. Su única API es `GET /api/admin/finanzas/tesoreria`. Ambas comprueban la sesión y vuelven a consultar el usuario administrativo vivo. Solo entra el propietario configurado de Área 4, activo y con rol principal `SUPER_ADMIN`, fuera de «Actuar como».

Se propone `admin.finanzas.tesoreria` con acción V para una futura delegación de lectura a Contabilidad. Esta entrega no crea permisos, usuarios, roles ni asignaciones. Un permiso financiero heredado tampoco elimina la guarda local. La metadata nueva no tiene identidad baseline ni delegaciones, y está limitada a staging con Finanzas habilitadas.

El registro central incorpora exclusivamente el import y spread `TESORERIA_SECTIONS`. La prueba literal retira esas dos líneas, exige una sola aparición de cada una y conserva las comprobaciones anteriores de PDF propio y retirada del menú FinanceUI. La revisión A4 del paquete literal `64b67aa8675c889e2a475a1cdb6fd13d8c844ffbe3f9889c0d90cbd0eda7ac07` no autoriza por sí sola publicación ni nuevos permisos.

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

El lector verifica la identidad financiera de staging y abre un snapshot PostgreSQL `REPEATABLE READ` con `SET TRANSACTION READ ONLY`. No importa sincronizadores ni ejecuta escritores de negocio. Las consultas tienen un límite centinela de 25.001 filas para rechazar poblaciones incompletas. Una respuesta JSON mayor de 4 MiB se rechaza completa antes de enviarse; no se recortan detalles ni totales silenciosamente.

Las respuestas son privadas y `no-store`. Los errores no incluyen SQL, credenciales ni un snapshot vacío que pudiera confundirse con saldos cero. El cliente solo realiza GET, cancela al desmontarse y ofrece reintento.

## Comprobaciones reproducibles

Pruebas ordinarias, sin base de datos:

```sh
pnpm exec tsx --test tests/tesoreria-core.test.ts tests/tesoreria-access.test.ts tests/tesoreria-registry.test.ts tests/tesoreria-returns.test.ts
pnpm test:area4:inventory
pnpm build
```

La integración `tests/tesoreria-db.local.test.ts` está desactivada por defecto. Requiere opt-in `TESORERIA_LOCAL_DB_TEST=1`, PostgreSQL 16 local en `127.0.0.1:5432`, base y rol de prueba exactos `io_staging_finanzas`, el esquema vacío y el helper B4 original. Sus guardas rechazan bases externas, conexiones alternativas y datos preexistentes. No utilizarla contra staging remoto.

La prueba crea fixtures locales sintéticos y los limpia en `finally`. Comprueba saldos, proveedores, plazos fiscales, netos de nómina, impuestos, cuotas y evidencia B4 parcial/revertida/incoherente. Observa las opciones reales de la transacción y compara conteos y huellas de todas las tablas antes y después de dos lecturas idénticas.

Las comprobaciones visuales locales abarcan Chromium de escritorio y WebKit a 390 px, navegación de las tres vistas, tablas con desplazamiento interno y controles de al menos 44 px. Las capturas sintéticas se rotulan expresamente como prueba local; no acreditan sesión ni datos de staging.

## Aceptación en staging

Tras publicar el SHA final y comprobar Vercel READY, revisar con la sesión normal de Víctor: entrada Tesorería en Finanzas/Dinero, fechas de saldos, comparación de pendientes con Cobros canónicos, devoluciones recuperadas/partiales, confirming por vencer y límites exactos de las semanas. Revisar que los casos desconocidos conservan «sin dato» y que ninguna consulta modifica negocio.

Verificar el historial de desarrollos para ese SHA. El workflow automático usa exclusivamente el secreto de staging; si omite el registro, debe completarse una sola entrada por el canal nativo autorizado, después de comprobar que falta. No hay operación de producción prevista en M4.
