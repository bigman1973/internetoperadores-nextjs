# M5 · Renovaciones y facturación no mensual

Fecha: 24/12/2026. Rama de trabajo: `staging`.

## Pantalla y API

La pantalla `/admin/renovaciones` reúne el inventario por cliente, los próximos vencimientos y los periodos pendientes de facturación. Permite buscar cliente, contrato o producto, filtrar por proveedor y consultar avisos a 30 o 60 días. La opción «También más adelante» permite ver la renovación de Dacast en octubre de 2027.

`GET /api/admin/renovaciones` devuelve el contrato `M5_V1`. La respuesta es privada y no se almacena en caché. Un fallo de lectura devuelve 503 sin cifras parciales. No se implementan métodos de escritura. Referencia técnica: [Route Handlers de Next.js](https://nextjs.org/docs/app/getting-started/route-handlers).

## Fuentes y límites

M5 consulta los contratos ISP guardados en el panel, el último inventario ISP importado y la última proyección disponible. Lee las líneas y cabeceras de Facturación y las facturas emitidas del panel. Para Zoom / West Telco reutiliza el casado PR18 de compras y ventas nativas.

El lector verifica la base y el usuario `io_staging_finanzas`, además de una transacción `READ ONLY`. Usa aislamiento `RepeatableRead`, consultas con `LIMIT` y páginas de 500 registros. Al alcanzar el límite de 50.000 registros aborta; no devuelve un inventario truncado.

Las rutas exigen el propietario real y activo mediante `requireArea4Owner`. No aceptan una identidad de actuación. La ejecución requiere rama `staging`, `FINANCE_STAGING_SANDBOX=1` y la conexión aislada; queda deshabilitada en Production.

No se consulta la API de ISP, no se sincroniza y no se escriben contratos ni facturas. Tampoco se cambian usuarios, permisos, Azure/Entra o variables de Vercel. La pantalla no emite facturas ni envía correos.

## Planificación de enero

Google de Borges, contrato 2553, aparece con próxima factura el 01/01/2027. La planificación distingue 56 usuarios de Google y 6 de Fira de l’Oli. A 8,10 €/usuario/mes, la previsión de enero–marzo es 1.506,60 € sin IVA. Esta previsión se muestra separada del precio ISP; la cuota y ambas líneas deben comprobarse antes de emitir.

Fira solo se vincula al contrato 4271 con identidad de cliente compatible. Cuando no se localiza, se conserva la cantidad planificada y se deja su código sin dato. No se oculta un contrato de otro cliente.

Vall Companys y Santber pasan a mensual desde enero según el encargo. La periodicidad de origen se conserva y la cuota trimestral no se divide automáticamente. Si falta un contrato identificado, se muestra una planificación separada con importes y proveedor sin dato. Sus avisos quedan en revisión.

Dacast de Borges conserva la renovación de proveedor del 26/10/2027. La referencia de licencia anual es 2.000,00 € y el coste confirmado en el panel es 1.834,58 €, comisión incluida. Se conserva cualquier precio distinto procedente de ISP. La próxima factura de cliente se conoce por mes, octubre de 2027; no se inventa el día ni una cantidad de licencias. El soporte mensual 4923 no se suma de nuevo.

## Estados de facturación

Un periodo figura como «Facturado» cuando hay líneas con contrato e identidad de cliente compatibles, fechas explícitas del periodo completo e importes positivos. Si existe una previsión, debe coincidir con ella. Para Google se comprueban los dos componentes por separado.

Una cabecera no certifica el servicio ni el periodo. Un mes derivado de la fecha de factura tampoco acredita cobertura. Los importes distintos, periodos parciales y lecturas incompletas quedan en «Revisar facturación».

Los espejos de una misma factura no suman otra venta. Solo completan un periodo cuando factura, cliente, fecha e importe coinciden. Los conflictos permanecen en revisión.

«Periodo sin facturar» significa que no aparece una línea del contrato y periodo en las fuentes importadas consultadas. Se aplica a periodos vencidos de los últimos doce meses; no crea facturas. Los periodos futuros sin evidencia se muestran pendientes.

Las fechas usan el calendario de Madrid y mantienen el día original del contrato al sumar meses. Las cantidades o importes desconocidos se muestran como «sin dato», no como cero.

## Pruebas y entrega

Suite propia: `pnpm exec tsx --test tests/renovaciones-*.test.ts`. Cubre calendario, ventanas, identidades, importes, espejos, paginación, fallos SQL, autorización real y validación del DTO.

Las consultas se han ejecutado también sobre PostgreSQL local vacío. Esa comprobación valida SQL, no datos reales de staging. La reproducción visual usa el componente real con datos sintéticos y está etiquetada en la propia captura. Se prueba en Chromium de escritorio y WebKit a 390 px, incluidos filtros, inventario, campos sin dato y ausencia de desbordamiento.

La compilación previa `pnpm exec next build` terminó con exit 0 sobre la base local vacía. El repositorio tiene `ignoreBuildErrors=true` de origen; no se modifica. La comprobación global de tipos contiene errores preexistentes ajenos a M5.

La integración central añade únicamente el import y spread de `RENOVACIONES_SECTIONS`. El menú histórico depende de `container:finanzas`. El test causal exige una ocurrencia de cada literal y el módulo exacto; retirar M5 debe conservar todos los bytes de la base vigente, incluidas las adiciones anteriores de otros módulos.

WEB abrió la preparación final local de M5 el 24/12 a las 17:22, como primer módulo por la urgencia de Google. La base actualizada es `20ec8c09d97877f6327f75a09c16adddf1ebc28e`; M3 y M4 aún no están integrados. Los dos cambios centrales y la fixture exacta tienen revisión definitiva de Área 4. La apertura de preparación no autoriza el push.

Para publicar: ejecutar pruebas afectadas y `pnpm build` sobre el candidato exacto, entregar lista y hunks a WEB y esperar su apertura explícita de push con la base vigente. Preservar todos los cambios ajenos ya presentes, hacer un único push normal a `staging` y verificar READY y alias del mismo SHA. Después comprobar la página y API con la sesión existente de Víctor.

El historial se registra una sola vez por desarrollo. Si la Action omite el registro, el soporte de Área 4 designado por WEB inserta únicamente los faltantes con el SHA final, tras READY y CI. No se transfieren credenciales ni se usa Production como alternativa.

## Qué comprobar con Víctor

1. En Renovaciones, Google de Borges muestra el 01/01/2027 y las cantidades 56 + 6, con la cuota prevista separada del origen.
2. Vall Companys y Santber muestran mensual desde enero y cuota sin dato cuando falta evidencia.
3. En Inventario o «También más adelante», Dacast muestra renovación de proveedor el 26/10/2027 y no una factura de cliente fijada en ese día.
4. Los periodos vencidos sin línea aparecen para revisión; las cabeceras y lecturas incompletas no cierran avisos.
5. Los filtros y enlaces a Facturación funcionan en escritorio y móvil. La captura sintética de 390 px no sustituye la aceptación móvil autenticada.
