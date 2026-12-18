# Área 5 · Candidato para el 30/12/2026

MODO RÁPIDO hasta el 31/12 (orden de Víctor).

MÓVIL PRIMERO: subir un gasto con foto del ticket en 3 toques.

## Estado

Área 5 ya estaba integrada en staging; la rama de noviembre era un ancestro, no un desarrollo pendiente de merge. Esta entrega actualiza el flujo, su interfaz móvil y la privacidad de Personal. Production no se ha desplegado ni se han modificado variables de Vercel. El candidato requiere aceptación de Víctor y las guardas de Área 4 antes de publicarlo.

La revisión de Claude de las 01:00 del 18/12 mantiene Área 5 abierta. La seguridad publicada no cierra los objetivos: identificar el error real de importación, completar foto móvil directa y aprobación en un toque, y ensayar el candidato del 30/12. Las capturas con sesión se harán por la mañana; no bloquean el desarrollo de esta tanda.

El flujo es: trabajador sube ticket o kilometraje y confirma los datos → David/Víctor revisan → cierre mensual con Excel y PDF → una persona envía a gestoría → nómina individual y cuadre. El panel no envía correos. Una nómina sin conceptos de gasto queda registrada; si había gastos aprobados y no hay desglose, pide revisión en vez de inventar importes.

## Tercera tanda · Revisión 01:00

La acción principal móvil está dedicada a foto, con cámara trasera sugerida al navegador y botones separados de galería/PDF. La subida crea un borrador; la persona revisa la propuesta OCR y confirma antes de enviar. Se mantienen los campos obligatorios. Son tres pasos de interfaz: foto, revisión y confirmación; los controles de cámara del dispositivo o completar datos pueden exigir más toques y se comprobarán por la mañana.

La aprobación es directa, sin diálogo adicional, y muestra «Aprobando…». Bloquea dobles pulsaciones y gastos propios; un error deja disponible el reintento sin mostrar un falso éxito. Dieciocho pruebas con componentes reales, hooks/fetch doblados y red cerrada cubren esas interacciones. No son una sesión, cámara ni OCR reales.

La importación usa un lector defensivo de respuestas, sin mostrar HTML o errores brutos. Distingue bloqueo, sesión/permisos, conexión y validación del PDF. Los motivos conocidos se muestran en detalle plegado; una comprobación fallida revoca el permiso previo de importar. Treinta y una pruebas cubren el helper y la pantalla con dobles. El arreglo real del parser sigue preparado en staging; el incidente concreto de Production no está identificado.

Como dependencia separada para Área 4, la lista y ficha de Personal reconocen la respuesta RRHH de ocho campos. No acceden a relaciones ausentes ni montan tarjetas, documentos o acciones salariales para RRHH. La rama de revisor conserva la vista previa; fallos y respuestas antiguas no recuperan datos de una vista anterior. Treinta y tres pruebas de componentes cubren el contrato y las carreras. El parche de dos pantallas y su test se ha entregado a Área 4 para su candidato selectivo; no cambia permisos ni APIs.

Sobre la base `ef5dbe56` ya pasan las baterías completas de Área 5 y Área 4 y el typecheck focalizado de 22 raíces con cero diagnósticos. El build del SHA exacto y la publicación se consignarán en el acta de esta tercera tanda. No se publicará a la vez que la integradora.

## Segunda tanda · Identidad salarial SQL viva

El hallazgo de email/rol obsoletos en el JWT se corrige sin modificar auth: `lib/area5/personal-acceso.ts` consulta usuarios_admin por el id nativo de sesión, seleccionando únicamente id, activo, rol y email. La decisión salarial usa el helper real `area4CanManagePayroll` de Área 4. Lista, ficha, PATCH de coste y project-select no conceden salarios ni coste a partir del email/rol del token. Actor inválido, inactivo o inexistente: 403 sin proyección RRHH; sesión ausente/no administrativa: 401; actor activo no revisor: ficha plana tras ACL. Sin actuación para salario/coste.

Sync GET exige lectura y POST escritura; upload exige escritura mediante `requireArea4PayrollAccess` y el path registrado exacto. Download exige identidad viva y, sin actuación, propiedad documental SQL independiente o privilegio salarial intersectado con ACL y un documento vinculado. Debug permanece retirado con 404. No se abre la guarda global ni se ejecuta Graph o sync real.

Regresiones sobre el fix STRING de Área 4 `6364ae2b`: 49 casos RRHH ejecutando resolver real, 23 del resolver real y 221 de APIs antiguas. La batería completa de Área 5 pasa y el typecheck de 18 raíces y dependencias termina con cero diagnósticos. Download utiliza tres proyecciones Prisma explícitas con los mismos filtros y campos del helper; no hay casts ni conversiones de los IDs de empleado o documento.

La base final incorpora A1 `091c7a43036f6a211e624661d80249e4494d74fb`, publicado y READY con el alias de staging. Tras el fast-forward, las baterías completas `pnpm test:area5` y `pnpm test:area4`, el typecheck focalizado y `git diff --check` pasan. El SHA exacto de esta segunda tanda, su build de solo lectura y el resultado de publicación se registran en el acta del paquete técnico. El push requiere confirmación de turno de la integradora.

Los módulos de identidad/base/propiedad/registry/policy son reales; SQL/auth/Graph están cerrados con dobles. `requireLiveArea4Admin` y `requireArea4Capability` se sustituyen solo para probar wiring y capacidad/path exactos: estos arneses no acreditan consentimientos, adopción ni ACL/BD reales.

Área 4 comunica aplicación y auditoría SQL real de las seis plantillas base en staging, el 18/12 a las 00:03–00:05 Madrid. Lorena tiene adopción activa, acceso administrativo a Personal y ningún permiso de nóminas/salarios; su predicado salarial vivo devuelve false. David devuelve true y Jordi false. Es evidencia de configuración SQL proporcionada por Área 4; el acceso HTTP con las sesiones de esas personas sigue pendiente de aceptación. No hay cambios de Production.

## Evidencia de la primera entrega

Base staging `f9fbf0a9`. Batería: núcleo 10, handlers reales con dobles 22, parser/sync sintético 23, Personal RRHH 37 y discovery Graph simulado. Diseño: 24 comprobaciones SSR/estáticas y tres capturas sintéticas de componentes reales, móvil a 400 px sin desbordamiento. SQL staging: siete comprobaciones transaccionales con rollback, sin usuarios ni sesiones fabricados ni fixtures persistentes. Historial staging: nueve registros idempotentes; migración nueva aplicada explícitamente solo en staging.

`pnpm build` se ejecuta con identidad de staging verificada y `default_transaction_read_only=on`; el SHA final y su estado Vercel se adjuntan en la entrega. El typecheck focalizado es necesario porque Next no sustituye esa validación. No se han probado OCR, envío, autorización ni latencia de extremo a extremo con una sesión real. Las capturas no acreditan el objetivo de dos segundos ni que siempre basten tres toques para completar campos obligatorios.

## Sincronización de nóminas

Se han reproducido dos defectos de código: una cabecera «PERIODO DE LIQUIDACION» podía clasificar una nómina mensual como finiquito; la comprobación previa no detectaba un documento ya sustituido o enlazado a otra nómina. La sincronización también puede estar cerrada por la guarda global de comunicaciones. Esta guarda no se abre en esta entrega. No existe evidencia del error concreto de Production; hace falta su respuesta, mes/año y log correlacionado. No se ha ejecutado Graph ni una sincronización real.

Revisión 01:00: Production sigue en `d55a92ab`, sin estos arreglos. El mismo recibo mensual sintético falla en su parser y se clasifica correctamente en staging. Las consultas recientes de logs no contienen el incidente; la búsqueda histórica de 24 horas fue rechazada por retención. El diagnóstico actualizado está en `docs/area5-diagnostico-sync-20261218.md`. No se declara resuelto el fallo de Production y no se atribuye al bloqueo global sin su respuesta real.

## Publicación selectiva

1. Partir del main vigente cuando Víctor acepte, después de la publicación de Área 4; **no juntar staging completo**. Incluir solo los ficheros propios de Área 5, las correcciones del lector/sincronizador de nóminas y la separación RRHH de los handlers de empleados. Menú y permisos los entrega Área 4.
2. Migraciones explícitas: `20261127_area5_gastos_nominas` únicamente si faltan sus tablas, y `20261217_area5_nomina_importaciones`. No ejecutar `prisma migrate deploy` global. No modificar otras tablas.
3. Dependencias: `pdf-lib` y `sharp`. Configuración a revisar (no se cambia automáticamente): `AREA5_GESTORIA_EMAIL`, `OPENAI_API_KEY`, `AREA5_OCR_MODEL`; la ampliación de revisores de gastos no concede acceso salarial en Personal.
4. Pruebas dirigidas y `pnpm build` del SHA exacto. Comprobación autenticada en staging con las sesiones existentes, sin fabricar usuarios o cookies. Capturas sintéticas solo acreditan diseño; no tiempos ni permisos reales.

El manifiesto `docs/area5-release-files.txt` delimita los ficheros propios de ambas tandas, incluidos los de noviembre si todavía faltan en main. No copiar el `package.json` global de staging: añadir únicamente las dependencias y la batería `test:area5` necesarias sobre main, regenerando el lock con la versión de pnpm acordada. No contiene menú, registry, proxy, Rentabilidad ni CRM. Los helpers de autorización viva y tipos STRING de Área 4 deben estar publicados y probados antes de incorporar esta segunda tanda; no copiar implementaciones provisionales ni casts temporales.

## Copia y vuelta atrás (solo tras OK para Production)

Antes de tocar Production, guardar el SHA y el deployment activo de ese momento, hacer copia fresca de su BD y verificar restauración en una base aislada. Hoy la referencia observada es main `d55a92ab`, deployment `dpl_DaFyVe687HZAyqQy8D7AtSU3d8Kx`; no es una copia ni garantiza que siga vigente el 30/12.

Si falla, volver al deployment anterior y revertir solo la entrega selectiva. Las tablas aditivas se conservan: **no ejecutar los down.sql ni borrar gastos, tickets, avisos o importaciones que ya hayan introducido personas**. Restaurar la copia de Production solo con orden explícita, porque borraría actividad posterior. No hay copia ni restauración de Production ejecutada en esta tarea.

## Las 5 cosas que Víctor debe mirar

1. **Móvil del técnico:** «Subir foto del gasto» abre directamente la cámara/selector; revisa fecha, concepto, importe e IVA y confirma. Nunca se envía sin revisión. Los tres pasos no eliminan campos obligatorios.
2. **Privacidad:** un trabajador solo ve sus gastos y nóminas; Lorena puede usar RRHH sin salarios, costes individuales ni documentos de nómina, incluso entrando por URL. David/Víctor sí revisan; Jordi y otros no.
3. **Revisión de David:** ticket visible, aprobar con un toque y ver confirmación, rechazar con motivo o pedir aclaración. No puede aprobar su propio gasto ni duplicar la acción; el trabajador recibe el aviso dentro del panel.
4. **Gestoría:** cierre del mes con Excel y PDF por trabajador; correo como borrador, envío humano. Un cierre enviado no se deshace y sus importes ya no se editan.
5. **Nómina y diferencias:** subir un PDF mensual, comprobar trabajador/mes/importes y ver qué cuadra, qué falta y qué difiere. Probar con un recibo real de la gestoría; la batería sintética no sustituye esa aceptación.

## Pendientes que bloquean la aceptación final

Los contratos vivos de Área 4 y la autorización de las APIs propias ya están incorporados en staging. El menú, permisos y consentimientos siguen bajo su responsabilidad; su candidato selectivo se prepara aparte sobre main. La identidad David/Víctor no sustituye sus guardas de sesión y permisos. El ensayo autenticado del flujo completo requiere sesiones existentes y queda para la mañana. La causa del incidente concreto de Production sigue pendiente de su respuesta real. La publicación del 30/12 necesita el OK de Víctor.
