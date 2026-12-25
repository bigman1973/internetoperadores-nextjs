# M13 · Grupos de empresas

M13 organiza empresas en grupos dentro del panel de Finanzas. Permite consultar sus cifras juntas y por empresa, revisar posibles cambios de servicio y generar un informe interno con M11.

**No cambia nada en ISP.** No modifica clientes, facturas, contratos, usuarios, Microsoft ni Azure. El único mantenimiento propio afecta a las tablas de grupos del PostgreSQL aislado de staging.

## Entrada y permisos

La página es `/admin/finanzas/grupos` y su área es `admin.finanzas.grupos`. La consulta exige una sesión administrativa activa y el permiso de esa superficie. La configuración y la identidad efectiva de la base se verifican antes de consultar los datos.

Solo el Superadmin propietario real del Área 4 puede crear, editar o eliminar grupos. Confirmar y descartar propuestas requiere además la identidad de Víctor, actor 3. Los contextos de actuación y los despliegues de solo lectura no permiten mantenimiento. El margen se consulta únicamente con permiso de Rentabilidad o de propietario. La barra M11 exige además el permiso de exportación.

Cada empresa puede pertenecer a un solo grupo. Se seleccionan entre 2 y 50 empresas. Editar y eliminar exige la versión vigente del grupo. Una propuesta de ampliación también queda invalidada cuando cambia esa versión, aunque los miembros no cambien.

## Crear un grupo

Pulsa **Crear grupo**, escribe el nombre y busca empresas por nombre, NIF o código. Selecciona las empresas y guarda. Las notas permiten explicar cambios de razón social o el motivo de una agrupación.

Grupo Picber —Picber, Vall Companys y Santber 2020— y Bernegal → Lodeal Green Energy son ejemplos de uso, no grupos precargados. El sistema no introduce estas relaciones por su cuenta.

Al eliminar un grupo desaparece solo la agrupación. Se mantienen las empresas, sus facturas y sus contratos. La pantalla pide confirmar esa eliminación concreta.

## Propuestas pendientes de Víctor

Las propuestas se basan en coincidencias de NIF normalizado, dominio corporativo y nombre. Se excluyen dominios de correo públicos y nombres genéricos. Las coincidencias transitivas conservan todas las empresas conocidas de un grupo existente y nunca unen automáticamente dos grupos ya distintos.

Cada tarjeta muestra las empresas, las razones y la confianza. Víctor puede ajustar el nombre y las notas antes de confirmar. Confirmar vuelve a calcular la propuesta dentro de la transacción; una tarjeta antigua no sustituye información nueva. Descartar registra la decisión y oculta esa evidencia concreta. No se crea ningún grupo sin una acción expresa.

## Cifras del mes

La pantalla muestra total del grupo y resumen por empresa. Los céntimos se suman como enteros firmados. Los abonos conservan su signo. Un dato pendiente desconocido se mantiene como **Sin datos**, nunca se convierte en cero.

| Cifra | Fuente y criterio |
| --- | --- |
| Facturación neta | `facturas.base`, de facturas emitidas en el mes elegido; sin IVA. |
| Facturación total | `facturas.total`, de esas facturas; con IVA. |
| Cobrado de facturas del mes | Total menos `totalPendiente` de esas facturas; con IVA. No representa los movimientos bancarios recibidos durante el mes. |
| Deuda acumulada | Saldo pendiente actual de las facturas emitidas hasta el final del mes elegido; con IVA. No reconstruye una foto histórica de deuda. |
| Contratos activos | `contratos_servicio`, efectivos por sus fechas durante el mes elegido. Las unidades ausentes no se inventan. |
| Margen | Última foto `PROYECCION` de `rentabilidad_snapshots` para el mes. Es provisional si tiene pendientes, estimaciones distintas de cero o estimaciones desconocidas. |

La **fecha de la foto de rentabilidad** pertenece solo a esa foto. No certifica cuándo se actualizaron todas las facturas o los contratos. M13 no consulta movimientos bancarios ni inventa conciliaciones.

La identidad de facturación utiliza el ID nativo del cliente ISP. La identidad contractual utiliza su identificador contractual explícito. Las líneas y el margen que declaran `clientCode` se resuelven exclusivamente por código comercial; no se intercambian esos espacios de identificación. Una referencia local de línea a factura se contrasta con su empresa. Las ambigüedades no se atribuyen por aproximación.

Las lecturas se paginan completas. Si se alcanza un límite de seguridad o faltan identidades financieras inequívocas, se devuelve un error en lugar de mostrar una suma parcial como completa.

## Avisos de servicios

Se comparan el mes elegido y el anterior por empresa y clave de servicio. Google Workspace, G Suite y el nombre exacto Google comparten clave; Google Cloud y Google Ads se mantienen separados.

Los cambios de unidades y precio reflejan valores explícitos de las líneas importadas. Las unidades y precios desconocidos permanecen sin datos. Un posible traslado está pendiente de revisión: coincidir en un nombre de servicio no identifica el tenant.

Leer todas las filas locales no acredita que se haya importado todo el mes de ISP. Si una línea desaparece sin un censo completo acreditado, el aviso es **Revisar facturación** o **Revisar cambio de empresa**, no un diagnóstico definitivo de servicio no facturado. Sin tabla de detalle se muestra la advertencia de fuente incompleta y no se generan falsos avisos de ausencia. Si las líneas locales explícitas suman cero, se avisa de **Importe facturado cero**, incluyendo posibles abonos.

Para revisar Google Picber → Vall Companys, abre el grupo y el mes afectado. Comprueba origen, destino, contrato, importe importado y, cuando existan, unidades y precio. Verifica el detalle de importación antes de concluir que el servicio dejó de facturarse.

## Informe común M11

Seleccionar un detalle completo y autorizado registra su informe en la barra M11. **Informe** lleva a sus acciones comunes de impresión, PDF y Excel. Al cambiar de grupo o mes se retira el informe anterior hasta que llegue el nuevo detalle; al salir se limpia el registro.

El informe incluye filtros, criterios de importes, fecha de rentabilidad, notas, advertencias, cifras por empresa y total, avisos y contratos. Todos los campos son internos y `allowClientVersion` es falso. Margen, notas y cifras internas no se ofrecen en una versión cliente. Los nulos llegan a M11 como nulos para que aparezcan como **Sin datos**.

No se añade ningún endpoint de PDF ni una implementación paralela de exportación. `GroupsWithReports` adapta el payload autorizado al contrato común de `usePanelReport`.

## Persistencia y protección

`scripts/m13/20261225_m13_grupos_staging.sql` crea cuatro tablas propias: grupos, pertenencia de empresas, auditoría y propuestas descartadas. Exige que tanto la base como el rol efectivos sean `io_staging_finanzas`. No hace semillas ni DDL al abrir la pantalla.

Los comandos utilizan transacciones serializables, un bloqueo propio, revisión del administrador vivo dentro de la transacción, versiones optimistas y auditoría de antes/después. La API acepta solo el endpoint exacto, un cuerpo JSON estricto de hasta 16 KB y origen permitido. Las respuestas son privadas y no se almacenan en caché.

El registro común, el proxy y el verificador de inventario tienen únicamente las adiciones M13. No se cambian permisos base, hashes u oráculos de otros módulos.

## Comprobaciones antes de publicar

Ejecutar las pruebas propias de núcleo, contrato, interfaz y regresiones de revisión. El ensayo PostgreSQL usa únicamente una base sintética local por socket Unix, sin contraseñas ni conexión corporativa. Comprueba mantenimiento, auditoría, conflictos, propuestas y margen sin permiso.

Ejecutar el inventario común y `pnpm build` sobre el código final rebasado con las dependencias M11 publicadas. El build del repositorio ignora los errores TypeScript; por eso se comprueban también los diagnósticos de los archivos M13 por separado. Los errores ajenos no se presentan como un typecheck global aprobado.

En Chromium, a 1440 y a 390 px, comprobar detalle, avisos, selección de empresas y conservación del formulario ante un conflicto. Descargar PDF y Excel desde M11 y revisar que pertenecen al grupo y mes seleccionados, muestran datos desconocidos como **Sin datos** y no ofrecen versión cliente.

## Publicación y registro

M13 trabaja en su rama `feat/m13-grupos-empresas` y prueba en su propio Preview de Vercel. Bastan build, pruebas propias y revisión rápida. El turno se necesita solo para fusionar en `staging`: WEB INTERNET OPERADORES comprueba conflictos y CI y realiza la fusión. No hay push directo a staging ni force push. La producción queda fuera de esta tarea.

Los archivos temporales de QA suministrados por M11 no pertenecen a los commits M13. Antes del Preview se utiliza la dependencia real en Git, con el mismo contrato del puente. Una dependencia temporal validada no se presenta como M11 publicado en staging.

El arranque crea primero la referencia remota con el despliegue automático desactivado solo para la rama M13. El canal seguro asigna después su perfil financiero aislado. Se retira únicamente el bloqueo M13 y se publica con build y pruebas aprobados. Las demás claves y los crons de Vercel se conservan.

La migración y los registros de `desarrollo_historial` utilizan exclusivamente el canal aislado de staging. El historial registra los commits finales y se comprueba que los desarrollos estén realmente insertados, sin duplicados. Una Action omitida no equivale a historial registrado. Si falta `STAGING_DATABASE_URL`, nunca se utiliza un secreto alternativo de producción.

El historial incluye los tres desarrollos funcionales y los dos commits técnicos de arranque. Su ensayo local usa tablas temporales sintéticas y comprueba inserción, deduplicación y rechazo de publicaciones o SHA inválidos. Este ensayo no registra el historial real de staging.

**Registro de preparación del Preview:** dependencia M11 definitiva incorporada desde Git, referencia remota M13 publicada y perfil financiero de esa rama acreditado. La migración staging se aplicó una vez, con las cuatro tablas vacías y los índices verificados. Se ha retirado únicamente el bloqueo temporal M13 para lanzar su despliegue con build aprobado. El despliegue READY, su comprobación real, la fusión y el historial quedan pendientes en este registro. El mensaje «M13 en staging» requiere fusión real, despliegue READY y comprobación de la página publicada.
