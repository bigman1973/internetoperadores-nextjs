# Importar nóminas · Diagnóstico del 18/12/2026, revisión 01:00

## Respuesta a Víctor

El incidente concreto de sincronización en Production no está confirmado como resuelto. Los arreglos del parser y la comprobación previa están en staging, no en Production. No se ha ejecutado sincronización ni Graph durante el diagnóstico y no se han cambiado guardas o variables.

## Código y registros comprobados

Vercel informa que el deployment Production READY vigente es `dpl_DaFyVe687HZAyqQy8D7AtSU3d8Kx`, rama main y SHA `d55a92ab7c0cb23d63e844b33b74786e472f6e41`. La referencia origin/main recién consultada coincide. Staging incorpora los arreglos de `e801e2fb` y la autorización viva de `7768615e`; la base actual del trabajo es `8a3c4a6f`, que conserva ambas entregas.

Se consultaron logs de Production con el término `nominas` en los últimos 30 minutos y errores/fatales del deployment exacto en los últimos 50 minutos. Ambas consultas terminaron sin entradas coincidentes. La solicitud inicial de 24 horas fue rechazada por retención y no se cuenta como una búsqueda sin resultados. La integradora confirma que tampoco conserva respuesta original, año/mes o log correlacionado de ese incidente. Esta ventana reciente no permite reconstruir un error anterior.

La documentación de publicación de main establece `FINANCE_EXTERNAL_ACTIONS_DISABLED=1` como bloqueo deliberado de sincronizaciones. El código de proxy incluye `/api/admin/nominas/sync` en esa barrera cuando el flag está activo. No se han leído ni cambiado valores efectivos de variables de Production. Una respuesta con ese código identificaría el bloqueo, pero no disponemos de la respuesta original del incidente y no se le atribuye esa causa.

## Defectos reproducidos y arreglo preparado

| Defecto de código presente en main | Arreglo ya preparado en staging |
|---|---|
| «PERIODO DE LIQUIDACION» puede clasificar una nómina mensual como finiquito | Distinguir la cabecera mensual de los títulos explícitos de finiquito/liquidación |
| Comprobar puede aprobar un documento sustituido o enlazado a otra nómina antes de que la importación lo rechace | Validar conflictos antes de retornar la comprobación y repetir la comprobación dentro de la transacción |
| El mismo PDF se extrae dos veces | Reutilizar el texto extraído sin cambiar el contrato de entrada PDF |

Se volvió a ejecutar el mismo recibo mensual sintético con «PERIODO DE LIQUIDACION» contra el parser extraído del SHA Production `d55a92ab` y contra staging. Production lo clasificó como LIQUIDACION y staging como NOMINA; ambos verificaron los importes sintéticos. La extracción PDF se sustituyó por texto fijo, sin red ni servicios. Es una reproducción comparativa del defecto presente en el código productivo, no una reproducción del incidente desconocido de una persona.

La batería `scripts/test-area5-nominas-sync.ts` volvió a pasar: 23 casos sintéticos, cero fallos, sin BD, Azure, Graph ni PDFs reales. Incluye período, identidad, tolerancia monetaria, David separado, finiquito, PDF duplicado, conflicto concurrente, rollback, fallback XRef y reintento de lectura. Esto prueba esos defectos y sus arreglos; no identifica el incidente concreto de Production.

## Nueva mejora de diagnóstico preparada en esta tanda

La pantalla de importación ya usa `lib/area5/nominas-respuesta.ts` para conservar una respuesta útil cuando el servidor devuelve una guarda o la protección de staging devuelve HTML. La lectura JSON incondicional podía convertir ese caso en un mensaje técnico que ocultaba el motivo original. El nuevo lector defensivo muestra mensajes breves por bloqueo, sesión/permisos, conexión o documento; sin mostrar HTML, credenciales, PDF ni importes de error. No reintenta automáticamente ni convierte un 422 en éxito.

Los motivos conocidos de PDF se traducen mediante una lista cerrada y se muestran plegados. Una comprobación fallida invalida la comprobación anterior; importar exige éxito del mismo año/mes y, desde septiembre de 2026, la comprobación del recibo separado de David. El bloqueo de doble clic evita solicitudes repetidas. Treinta y una pruebas del helper y el componente real con dobles pasan; no son una sincronización real.

Esta mejora no abre guardas, no añade excepciones de proxy y no pretende reparar un fallo de proveedor o un PDF desconocido. El objetivo es que el siguiente error real quede identificable sin confundirlo con un fallo del parser.

## Comprobación de la mañana, sin ejecutar ahora

Con una sesión existente renovada por la persona, recoger la respuesta que ya falla en la pantalla: hora Madrid, año/mes, estado HTTP, código de error y referencia de petición si existe. No copiar contenido del PDF, salarios, cookies ni credenciales. Si solo está caducada la protección de staging, renovar ese acceso habitual; no crear usuarios ni sesiones administrativas artificiales.

- Bloqueo global: conservarlo y coordinar con la integradora/Área 4 cualquier excepción precisa; no renombrar rutas para eludirlo.
- Sesión/permisos: contrastar con la identidad viva y ACL de Área 4; no conceder salarios por email del JWT.
- PDF o conciliación (422): reproducir con una copia autorizada y anonimizada, sin relajar identidad, período, importes o recibo separado.
- Proveedor o tiempo de espera: correlacionar la petición con logs antes de proponer reintentos o cambios de Graph.

Las capturas con sesión quedan para la mañana y no bloquean las pruebas sintéticas, build o preparación del candidato. Production sigue requiriendo el OK de Víctor.
