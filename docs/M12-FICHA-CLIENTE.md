# M12 · Una sola ficha por cliente

La ficha se abre desde **Clientes → Ver ficha** y desde una empresa del CRM. La cuenta enlazada de forma única llega a `/admin/clientes/{id}/ficha`. Cuando una empresa agrupa varias cuentas, conserva su ámbito CRM con `crm-{id}`. El editor anterior se mantiene al pedir `editar=1`.

## Publicación

El recorte selectivo autorizado del 28/12 parte de main `79a0781a`, en `rel/m12-production-selective-20261228`. Añade una puerta Production separada: exige Vercel real, entorno Production, `NODE_ENV=production`, rama `main` y URL PostgreSQL existente con rol y base no-staging. No introduce variables nuevas ni modifica Azure, usuarios, permisos o variables de producción. Un Preview de la rama candidata permanece cerrado.

La puerta legacy staging y sus negativas se conservan: Preview `staging`, Preview `feat/m12-ficha-cliente` sólo con su perfil aislado, y desarrollo local. Las superficies aditivas no conceden permisos; página, API, autorización y lector comprueban la puerta servidor antes de consultar. El registro compartido mantiene sus metadatos main y sólo recibe import y spread M12.

Dependencia Git real: M11 PR83, `rel/m11-production-selective-20261228` / `a85a78eab6a94829ac63d07e598629873bee5364`, con API de informes idéntica a staging y Provider en main. El build M12 se valida en un worktree aislado con M11 real y sólo el commit propio M12; no se copian sus archivos a esta PR ni se declara build standalone main sin M11. `vercel.json` inhibe únicamente el autodeploy de nuestra rama; sus crons siguen intactos. A4 ensambla un único candidato y conserva copia restaurable, rollback, publicación e historial Production. Candidato no equivale a READY ni QA autenticada.

## Qué comprobar en escritorio y a 390 px

1. Entrar desde Clientes y desde la misma empresa CRM. Debe mostrarse la misma ficha de lectura, con el nombre y NIF correctos. La edición conserva la pantalla anterior.
2. Ver la cabecera sin esperar a todos los bloques. Al desplazarse, cada bloque autorizado se carga por separado. Un error ofrece reintento en ese bloque sin recargar la página.
3. Comprobar contratos, venta, fechas y origen. ISP Gestión manda a través de su copia local persistida. La ficha no importa, sincroniza ni modifica contratos.
4. Comprobar facturas y saldo pendiente. Un vencimiento aparece sólo si existe la relación FK con FacturaEmitida. El estado y el saldo siguen siendo los de Factura ISP local.
5. Comprobar el margen con una identidad autorizada. Otra identidad sin Rentabilidad no debe ver el bloque, sus cifras ni sus informes internos.
6. Revisar las permanencias y los meses señalados **REVISAR**. La fuente distingue expresamente permanencia de renovación contractual.
7. Ver actuaciones, notas y cronología. La cronología mezcla eventos CRM permitidos con fechas de contratos y facturas ya cargados. Muestra los últimos 20 con contador; no hace consultas adicionales.
8. Con escritura CRM autorizada y sin actuación, guardar una nota interna. Se utiliza la operación CRM existente, con identificador idempotente. Sólo se refresca actividad y no se envía correo.
9. Sin Outlook propio conectado para lectura, el bloque de correos no aparece. Con conexión propia y permiso CRM + Contactos, puede leer mensajes recientes mediante el proveedor existente. Durante actuación se deniega.
10. Pulsar **Informe**, esperar a los bloques autorizados y después **Abrir informe**. En la barra M11 elegir interna o cliente y descargar PDF o Excel. La versión cliente debe excluir notas, costes, margen, personas de contacto, Outlook y cronología interna.
11. Si un bloque está recortado por el límite local, la ficha lo avisa y no registra un informe completo exportable. La deuda se agrega sobre todas las facturas vinculadas, no sólo sobre la lista visible.
12. Cambiar A → B → A usando el mecanismo existente de identidad efectiva. Deben retirarse cabecera, respuestas e informe anteriores y verificarse de nuevo. Una previsualización local sin identidad válida no puede consultar la ficha.
13. A 390 px, comprobar que las tablas se desplazan dentro del bloque y no ensanchan toda la página. Los botones deben resultar cómodos y el índice debe permitir saltar a cada bloque.

## Permisos y privacidad

La nueva área es `admin.clientes.ficha`. No concede acceso a otras áreas. La identidad efectiva y el principal se revalidan con el mecanismo de sesión existente. La API devuelve 403 antes de leer las tablas de un bloque denegado.

Clientes autoriza datos de ClienteWeb, vínculos de cuentas y copia local ISP. CRM autoriza empresa, vínculo empresarial, actuaciones y notas. Contactos mantiene su permiso independiente. Facturas exige Clientes y Finanzas; margen exige Clientes y Rentabilidad. Outlook exige CRM, Contactos, conexión de lectura propia y ausencia de actuación. Exportar exige permiso de ficha, del origen y de todas las áreas visibles que forman el informe.

CRM sin Clientes no consulta ni proyecta cuentas web, códigos ni datos ISP. Una ficha numérica sin CRM no consulta su vínculo empresarial ni utiliza contactos de esa empresa. No se atribuyen facturas por coincidencias de nombre, NIF o correo. Los códigos ambiguos de margen se rechazan en lugar de escoger una cuenta por orden.

La API M12 sólo ofrece GET. Responde con `Cache-Control: private, no-store, max-age=0` y `Vary: Cookie`. No guarda contenido de Outlook, envía mensajes ni escribe en ISP. Los helpers comunes pueden actualizar metadatos de seguridad de sesión o de conexión Outlook; no son edición de clientes ni sincronización ISP.

## Datos que la fuente no ofrece

Cantidad y precio unitario no están persistidos en la copia de contratos disponible. Se muestran **Sin dato**, nunca se inventa cantidad 1 ni se calcula un precio unitario dividiendo. La venta conserva el importe y la periodicidad originales.

La deuda es saldo pendiente local de Factura ISP. La antigüedad se mide desde la fecha de factura, no desde el vencimiento ni desde movimientos bancarios. FacturaEmitida sólo aporta vencimiento cuando su FK está verificada; las emitidas manuales sin FK no se asignan al cliente.

La fuente disponible registra fin de permanencia, no una fecha de renovación contractual verificada. Los meses mensuales sin factura local son señales de revisión. La importación puede no cubrir todas las facturas y un cliente puede facturar por otro contrato.

No existe un vínculo fiable genérico entre las incidencias del sistema y esta identidad de cliente. Se muestran actuaciones CRM y un aviso, sin atribuir incidencias de terceros. Outlook ofrece lectura parcial de los mensajes recibidos recientes mediante el proveedor común, no un archivo certificado de todo el buzón.

## Pruebas y evidencias

Las pruebas propias usan mocks estrictos y no acceden a DB externa, ISP ni Graph. Cubren autorización, ausencia de consultas al denegar, ID estable, permisos por fuente, completitud estructurada, FK de vencimiento, deuda, Outlook propio, proyección cliente y dos superficies aditivas. Se añaden destinos Production positivos y negativos sin cambiar los contratos legacy. El inventario main conserva su script íntegro; la prueba propia de reversibilidad sólo retira los dos literales M12.

La evidencia previa staging fue de 62 pruebas propias más 12 de su inventario, tipos dirigidos y build aprobados. La QA local previa usa React y M11 reales con API y roles simulados a 1440 y 390 px; no acredita QA autenticada ni el objetivo de menos de dos segundos. Las nuevas pruebas y el build del recorte se comunican por separado. Se conservan cinco fallos globales previos; no hay verde global. QA autenticada corresponde exclusivamente a Víctor/Claude.

El build completo se ejecuta con `pnpm build` y PostgreSQL local vacío por socket privado. No se utiliza una base externa ni se escriben ficheros de configuración de producción. El resultado final y el SHA publicado se comunican con el recibo de la integradora.

## Historial de desarrollos

Staging está cerrado: PR57 / `289e54f0`, historial real IDs1379–1382 con COMMIT y lectura nueva exacta 4/4, sin duplicados. No se repite. El historial nuevo Production sólo se escribe después de READY real por A4, único writer, con SHA final y deduplicación comprobada. Ni un workflow SUCCESS ni una Action omitida acreditan INSERT; esta tarea no ejecuta SQL Production ni hace copias o fusiones main.
