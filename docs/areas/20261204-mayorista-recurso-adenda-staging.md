# Adenda 04/12/2026 · MAYORISTA y contratos por recurso · STAGING

## Órdenes vigentes y alcance

La corrección expresa de Víctor de las 22:13 CET anula el cambio de PC25-00600 a horas: permanece **Por Recurso**, con Jesús Parra 50 % y Alejandro 50 %, sin horas equivalentes ni multiplicadores contractuales. La oferta de 2.400 h no sustituye esta última decisión. El ensayo inicial en staging fue restaurado exactamente, incluidas asignaciones y fecha original; constan las entradas de historial 1075 y 1076 (revocación). En Production no se cambió ese contrato. Cualquier traslado del código nuevo de esta adenda a Production exige un nuevo «adelante».

La orden de las 22:14 CET sustituye el criterio MAYORISTA anterior de compra vinculada. Este desarrollo es exclusivamente staging: ninguna compra ficticia ni sincronización ISP, migración, variable, usuario, sesión, perfil, correo, Azure, Brevo o programación. `scheduler.env` no se lee ni se modifica. Capturas y humo autenticado: Víctor/Claude con su sesión existente; no se crea usuario de pruebas.

El alta de Gonzalo del 22/11 en Production es una autorización separada ya consumida, no una publicación de esta adenda ni permiso para repetir el alta o modificar contratos.

## MAYORISTA

Se reutiliza el selector puro de Facturación por `idCliente`: V-Valley 1969, Arrow 1851 e IPS Norte 1967, en cualquier serie, conservando los números y la semántica fiscal de Facturación. La prioridad de clasificación es decisión explícita ON/OFF sobre AUTO/selector. La ausencia de compra no bloquea la clasificación. Identidades documentales realmente conflictivas se mantienen en cuarentena. Un nombre parecido, número repetido o importe coincidente no sustituye una identidad nativa.

Cada documento se reclasifica una sola vez fuera de Instalaciones y proyectos. El coste MAYORISTA utiliza coste real manual confirmado, o evidencia documental completa válida, o en su ausencia el 92 % de la base sin IVA, con la etiqueta **ESTIMADO (margen 8 %)**. El margen se calcula como base menos coste redondeado por documento. Se conservan signos de abonos y redondeo firmado. Costes parciales conocidos no se promueven a coste documental completo. Estimación y coste real son alternativas, no sumandos.

La revisión manual recoge modo AUTO/ON/OFF, proveedor limitado a IPS Norte/Arrow/V-Valley, importe base firmado, fecha del coste, motivo y evidencia de confirmación. El actor y la fecha de registro proceden del servidor, no del texto enviado por el navegador. **MANUAL (Víctor)** exige la cuenta propietaria activa SUPER_ADMIN, resuelta con la política existente de Área 4; sin «Actuar como». La configuración nativa admite el único actor legado autorizado de staging, sin nuevas variables.

El coste manual queda ligado a una huella exacta de la factura: identidad nativa, número, serie, fecha, cliente y base firmada. Si esa huella falta o cambia, no se reaplica el coste antiguo: se conserva el historial y el modo ON/OFF, se vuelve a coste documental completo o estimación y se avisa «Coste manual pendiente de reconfirmar: ha cambiado la factura de origen.».

Se utilizan las rutas ya registradas: GET `/api/admin/rentabilidad` con vista acotada de catálogo/detalle/historial y POST `/api/admin/rentabilidad/rules` con comando estricto independiente. No se amplían rutas, roles ni permisos. Mismo origen, JSON acotado, objetivo Preview/staging y BD/usuario aislados antes de cualquier operación. Las decisiones son versiones `reference` en `rentabilidad_versiones`, con clave específica por identidad nativa y esquema propio. Sin UPDATE/DELETE, sin migración ni relajación de triggers. Versión/hash esperados previenen sobrescritura concurrente; una repetición del mismo estado no crea nueva versión.

Los bloques son una vista derivada de fuentes actuales adjunta a una foto analítica anterior. Se expone la política y las versiones concretas consultadas; no se presenta esa combinación como si se hubiera congelado al crear la foto original. La foto anterior no se reescribe ni se recalcula para este cambio.

El coste y margen MAYORISTA pueden visualizarse de forma explícitamente estimada/manual aun con conciliación global pendiente. Esta excepción está acotada al bloque: no habilita márgenes desconocidos de Instalaciones, después de personal, pesos ni total económico. El libro observado no se añade de nuevo a 299/devengo. Se mantienen bolsa de personal, devengo de servicios y comisiones sin nuevas deducciones.

## Contraste de datos de staging, sólo lectura

Censo anual paginado de **3.973 facturas**, hasta **05/11/2026**, consultado en RepeatableRead READ ONLY, con comprobación de BD/usuario y sin escrituras. Diez facturas corresponden a los tres IDs; todas estaban en los 142 documentos previamente observados de INST/proyectos. No hay mayoristas adicionales fuera de esa selección en este censo.

| Cobertura 2026 observada | Documentos | Base sin IVA |
|---|---:|---:|
| MAYORISTA | 10 | 196.992,98 € |
| Instalaciones y proyectos restantes | 132 | 90.617,72 € |
| Total observado conservado | 142 | 287.610,70 € |

El coste estimado firmado por factura es **181.233,54 €** y el margen estimado **15.759,44 €**. No se han inventado o guardado costes reales ni decisiones manuales. De los restantes: 129 INST suman 76.741,52 € y tres proyectos Draxton 13.876,20 €. Estos últimos son evidencia del libro, no autorización para añadir otra representación a cuotas o proyectos.

Las cinco referencias de Facturación coinciden exactamente como total **con IVA**: enero 46.701,13; abril 24.911,76; mayo 23.232,00; junio 49.971,33 y agosto 93.545,29 €. Total con IVA 238.361,51 €, distinto de la base usada para el 92 %. El IVA de enero se suma redondeado por documento, no sobre la base mensual agregada.

Los 90.617,72 € no son cierre completo del año: noviembre sólo tiene cobertura hasta el día 5; diciembre no se rellena. El coste y margen del resto de Instalaciones continúan pendientes de materiales, subcontratas y horas vinculados. La conciliación global, pesos y total económico permanecen pendientes.

## Exclusión de recursos de las vistas horarias

Lectura real en ambos entornos: saldo anual 2026 **+15,4 h**, compuesto por Gonzalo +250,0; Fonolleres +242,1 y Pol −476,7. PC25-00600 no computa. No se cambia la fórmula horaria, signo, prorrateo, constante, vigencias, dedicaciones ni importes.

Se refuerzan las guardas de Seguimiento (incluido acceso por ID), listados/preview/imputación de Actualizaciones, informes de contratos y horas y vista Personal. Un contrato por recurso no aporta horas equivalentes aunque conserve un valor residual. El lote de destinos de imputación se valida completo antes de escrituras.

Se avisó a Víctor antes del desarrollo: la exclusión también afecta a la capacidad horaria presentada en el fallback del informe de servicios y en Personal. La tabla económica conserva todas las filas y euros. La rama de KPIs manuales, overdelivery y saturación no se recalcula ni se descuenta por identidad de contrato. El TOTAL mensual de Contratos tiene fórmula/signo distintos del saldo anual de Seguimiento: no se promete que muestre +15,4 en cualquier tarjeta mensual.

## Alta de Gonzalo ya realizada en Production

Identidad de actuación `a5f85b9f-6ef1-46fc-bc81-49d1c3df4227`, 22/11/2026, presencial, «Apoyo en Tareas de Barcelona CPD (Solicitado por Sergi Tallon)». Duración e importe NULL, pendiente de horas y bloqueada para albarán PDF/Excel. La actuación de Alejandro del mismo día permanece intacta. El alta se apoya en la orden expresa de Víctor: la copia local de la hoja revisada no contenía esa fila de Gonzalo y no se le atribuye una fila inexistente del Excel.

Backup privado verificado `20261204gonzalopre`; dos eventos nativos append-only e historial Production 686, una sola actuación. Verificación posterior y replay nativo sin nuevas escrituras. Pendientes: 34, de ellos uno sin importe; subtotal conocido **10.714,58 €** sin cambio. El agregado 16.559,58 € con Fonolleres sigue siendo sólo importe conocido, no total cerrado con la nueva duración pendiente. Contratos, asignaciones, actualizaciones, proveedores, facturas de contratos, empleados y nóminas mantienen sus recuentos/huellas.

## Validación y publicación

Pruebas sintéticas del motor, guardas, API, concurrencia/idempotencia, UI/export y privacidad; contraste real de fuentes exclusivamente de lectura. El recibo de entrega documentará resultados exactos, `pnpm build` limpio con dependencias propias, SHA de staging, Vercel READY y humo anónimo. No se declara control general de Production verde: siguen fuera de alcance sus evidencias y la migración previa rechazada por el control lexical general, sin relajar el gate.

Este registro no autoriza Production. La revisión autenticada y capturas de staging siguen pendientes de Víctor/Claude tras READY.
