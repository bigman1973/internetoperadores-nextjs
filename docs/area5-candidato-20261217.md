# Área 5 · Candidato para el 30/12/2026

## Estado

Área 5 ya estaba integrada en staging; la rama de noviembre era un ancestro, no un desarrollo pendiente de merge. Esta entrega actualiza el flujo, su interfaz móvil y la privacidad de Personal. Production no se ha desplegado ni se han modificado variables de Vercel. El candidato requiere aceptación de Víctor y las guardas de Área 4 antes de publicarlo.

El flujo es: trabajador sube ticket o kilometraje y confirma los datos → David/Víctor revisan → cierre mensual con Excel y PDF → una persona envía a gestoría → nómina individual y cuadre. El panel no envía correos. Una nómina sin conceptos de gasto queda registrada; si había gastos aprobados y no hay desglose, pide revisión en vez de inventar importes.

## Validación de esta entrega

Base staging `f9fbf0a9`. Batería: núcleo 10, handlers reales con dobles 22, parser/sync sintético 23, Personal RRHH 37 y discovery Graph simulado. Diseño: 24 comprobaciones SSR/estáticas y tres capturas sintéticas de componentes reales, móvil a 400 px sin desbordamiento. SQL staging: siete comprobaciones transaccionales con rollback, sin usuarios ni sesiones fabricados ni fixtures persistentes. Historial staging: nueve registros idempotentes; migración nueva aplicada explícitamente solo en staging.

`pnpm build` se ejecuta con identidad de staging verificada y `default_transaction_read_only=on`; el SHA final y su estado Vercel se adjuntan en la entrega. El typecheck focalizado es necesario porque Next no sustituye esa validación. No se han probado OCR, envío, autorización ni latencia de extremo a extremo con una sesión real. Las capturas no acreditan el objetivo de dos segundos ni que siempre basten tres toques para completar campos obligatorios.

## Sincronización de nóminas

Se han reproducido dos defectos de código: una cabecera «PERIODO DE LIQUIDACION» podía clasificar una nómina mensual como finiquito; la comprobación previa no detectaba un documento ya sustituido o enlazado a otra nómina. La sincronización también puede estar cerrada por la guarda global de comunicaciones. Esta guarda no se abre en esta entrega. No existe evidencia del error concreto de Production; hace falta su respuesta, mes/año y log correlacionado. No se ha ejecutado Graph ni una sincronización real.

## Publicación selectiva

1. Partir del main vigente cuando Víctor acepte, después de la publicación de Área 4; **no juntar staging completo**. Incluir solo los ficheros propios de Área 5, las correcciones del lector/sincronizador de nóminas y la separación RRHH de los handlers de empleados. Menú y permisos los entrega Área 4.
2. Migraciones explícitas: `20261127_area5_gastos_nominas` únicamente si faltan sus tablas, y `20261217_area5_nomina_importaciones`. No ejecutar `prisma migrate deploy` global. No modificar otras tablas.
3. Dependencias: `pdf-lib` y `sharp`. Configuración a revisar (no se cambia automáticamente): `AREA5_GESTORIA_EMAIL`, `OPENAI_API_KEY`, `AREA5_OCR_MODEL`; la ampliación de revisores de gastos no concede acceso salarial en Personal.
4. Pruebas dirigidas y `pnpm build` del SHA exacto. Comprobación autenticada en staging con las sesiones existentes, sin fabricar usuarios o cookies. Capturas sintéticas solo acreditan diseño; no tiempos ni permisos reales.

El manifiesto `docs/area5-release-files.txt` delimita los ficheros propios, incluidos los de noviembre si todavía faltan en main. No copiar el `package.json` global de staging: añadir únicamente las dependencias y la batería `test:area5` necesarias sobre main, regenerando el lock con la versión de pnpm acordada. No contiene menú, registry, proxy, Rentabilidad ni CRM. La segunda tanda de autorización de las APIs antiguas de nóminas depende del SHA de los helpers de Área 4 y no forma parte de esta primera entrega.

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
