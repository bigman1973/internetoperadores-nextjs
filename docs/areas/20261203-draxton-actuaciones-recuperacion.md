# Draxton · recuperación de Actuaciones facturables — 03/12/2026

Orden de Víctor, punto 1: exclusivamente staging. Se conserva Rentabilidad del SHA `4df36f66835bcb78ef2217df2bff21e1b04eb382`. Nada Production, env nuevos, ISP de escritura, correos, Azure, perfiles, usuarios o sesiones. Las capturas autenticadas corresponden a Claude/Víctor con su sesión existente.

## Diagnóstico del 404

La entrega `3dd62a24` no se perdió: página, APIs, menú, esquema y componente están incluidos en 4df36f66, y el manifest de su build registra la ruta dinámica. `page.tsx` llama `notFound()` cuando falla `actuacionesAvailable()`. La guarda exigía `FINANCE_EXTERNAL_ACTIONS_DISABLED=1`, indicador que puede no estar definido en Preview. Se reproduce exactamente ese 404 con sandbox aislado y ausencia del indicador.

La corrección es local al almacén de Actuaciones, que no importa proveedores ni realiza salidas externas: admite indicador ausente o `1`; rechaza `0`, vacío y valores ambiguos. Siguen obligatorios VERCEL_ENV=preview, rama staging, FINANCE_STAGING_SANDBOX=1 y usuario/base io_staging_finanzas, más identidad SQL dentro de la transacción. Readonly sigue bloqueando escrituras. No se cambian variables, proxy, ACL, perfiles ni guardas globales. Production y ramas distintas permanecen cerradas.

## Nómina sólo SUPER_ADMIN

La autorización privada se vuelve a leer de usuario activo y rol principal SUPER_ADMIN dentro de la misma transacción, sin confiar en claims del navegador ni en roles adicionales. DTO allowlist para GET, POST y replay histórico, incluidas líneas congeladas de albarán: fuera de SA no se envían pagadoNomina, mesNomina, observaciones, notas de tarifas ni metadatos de origen. PDF/Excel continúan con su allowlist sin nómina/observaciones.

La interfaz depende de canManagePrivateData=true y falla cerrada si falta esa bandera. Los formularios no SA omiten campos privados; su envío manual recibe 403. Editar campos públicos conserva exactamente los privados anteriores. No se inventan valores false/null al editar. No cambia el cálculo facturable, las tarifas, estados, recibos, Actualizaciones ni datos del Área 5.

## Datos y pruebas

No hay migraciones ni seed nuevos. No se reaplica `20261202_143000_area3_draxton_actuaciones`. Lectura nativa 03/12 00:16 UTC con `default_transaction_read_only=on`, indicador externo ausente y cero sesiones/usuarios: módulo disponible; cero actuaciones, cero albaranes, una tarifa v1 existente, selectores disponibles. Esa verificación no es humo HTTP autenticado.

Pruebas: Actuaciones núcleo 19 grupos, almacén 42 grupos (incluida regresión del 404), HTTP/API 8, exportación 8 y nueva privacidad 14 grupos; pasan sin conexión real a proveedores ni datos de prueba persistidos. La prueba de privacidad queda en `pnpm test:draxton:actuaciones`. Área 4 completa EXIT0 y 184 regresiones económicas/suplemento/comisión/UI de Rentabilidad PASS. Hashes de las 50 fuentes de `lib/rentabilidad` y `app/admin/rentabilidad` idénticos a 4df36f66. TSC conserva 48 diagnósticos ajenos preexistentes y cero en este alcance; no se declara TSC global verde. El check global de áreas conserva su rechazo previo de `20261202_area3_easy_auto_ventana_20261125`, sin excepción ni modificaciones.

El build limpio del SHA exacto, push staging, READY y humo anónimo se acreditan en recibos independientes de entrega. No se sustituye la aceptación autenticada de Claude por pruebas sintéticas.

## Carga inicial aún pendiente

No se ha recibido un archivo legible de «IO-DRAXTON RRHH Extras y actuaciones.xlsx» ni hay conector SharePoint disponible. La solicitud diferida de adjuntarlo sigue pendiente; no se da por importado. Sólo se leerán Facturar Draxton desde 01/05/2025 y Extras HRLOG con FACTURAR DRAXTON=TRUE. Todas las actuaciones quedarán pendientes; Gonzalo 22/11/2026 conserva horas PENDIENTES. Antes de aplicar se ensayará deduplicación frente a Actualizaciones de Alejandro y se acreditarán las tarifas históricas; no se extrapola la tarifa de diciembre a 2025. El resto de hojas y nóminas no se leen ni se cargan.
