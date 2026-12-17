# Área 5 · Candidato para el 30/12/2026

MODO RÁPIDO hasta el 31/12 (orden de Víctor).

MÓVIL PRIMERO: subir un gasto con foto del ticket en 3 toques.

## Estado

Área 5 ya estaba integrada en staging; la rama de noviembre era un ancestro, no un desarrollo pendiente de merge. Esta entrega actualiza el flujo, su interfaz móvil y la privacidad de Personal. Production no se ha desplegado ni se han modificado variables de Vercel. El candidato requiere aceptación de Víctor y las guardas de Área 4 antes de publicarlo.

El flujo es: trabajador sube ticket o kilometraje y confirma los datos → David/Víctor revisan → cierre mensual con Excel y PDF → una persona envía a gestoría → nómina individual y cuadre. El panel no envía correos. Una nómina sin conceptos de gasto queda registrada; si había gastos aprobados y no hay desglose, pide revisión en vez de inventar importes.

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

1. **Móvil del técnico:** «Subir gasto» abre la cámara/archivo; revisa fecha, concepto, importe e IVA y confirma. Nunca se envía sin revisión. Los tres pasos no eliminan campos obligatorios.
2. **Privacidad:** un trabajador solo ve sus gastos y nóminas; Lorena puede usar RRHH sin salarios, costes individuales ni documentos de nómina, incluso entrando por URL. David/Víctor sí revisan; Jordi y otros no.
3. **Revisión de David:** ticket visible, aprobar, rechazar con motivo o pedir aclaración. No puede aprobar su propio gasto; el trabajador recibe el aviso dentro del panel.
4. **Gestoría:** cierre del mes con Excel y PDF por trabajador; correo como borrador, envío humano. Un cierre enviado no se deshace y sus importes ya no se editan.
5. **Nómina y diferencias:** subir un PDF mensual, comprobar trabajador/mes/importes y ver qué cuadra, qué falta y qué difiere. Probar con un recibo real de la gestoría; la batería sintética no sustituye esa aceptación.

## Pendientes que bloquean la aceptación final

Área 4 debe cubrir las rutas antiguas y nuevas, el menú, documentos y endpoints salariales. La identidad David/Víctor no sustituye sus guardas de sesión y permisos. La captura y el ensayo autenticados del flujo completo requieren sesión existente; no se han simulado como si fueran reales. La causa del incidente de sincronización de Production sigue pendiente de evidencia.
