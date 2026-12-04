# Rentabilidad · cinco bloques y devengo · STAGING · 04/12/2026

> **Adenda de Víctor, 04/12 a las 22:14 CET:** el criterio MAYORISTA que exigía compra vinculada queda sustituido por el selector de Facturación (`idCliente` 1969, 1851 y 1967), con revisión manual por factura. Los apartados de implementación y validación anteriores a esta adenda se conservan como registro histórico, no como regla vigente. Véase `20261204-mayorista-recurso-adenda-staging.md`.

## Autorización y alcance

Víctor revisó el plan del 03/12 y dio «Adelante en STAGING» el 04/12/2026 a las 08:48 CET. Este desarrollo no autoriza Production: cualquier publicación futura exige nuevo «adelante», backup verificado y rollback. No se altera la publicación aceptada de Rentabilidad y Actuaciones del 03/12.

Se trabaja en `staging`, con pruebas, `pnpm build` antes del push y comprobación del SHA exacto en Vercel READY. No se cambian versiones del stack, variables, usuarios, sesiones, perfiles ni programación. `scheduler.env` no se lee ni se modifica. No hay correos, Azure, Brevo ni escrituras en ISP. Las capturas y revisión autenticadas corresponden a Víctor/Claude con la sesión existente; no se crea usuario de pruebas.

## Cinco bloques y residuo

1. IO telecom.
2. Draxton recurrente, incluido su Internet y la comisión comercial una sola vez.
3. Instalaciones y proyectos; subgrupo «Proyectos Draxton», incluido Atxondo/DRAX26/96 sin duplicar el ingreso publicado aparte.
4. IT fuera de Draxton; Hotel Binefar con coste pendiente.
5. MAYORISTA, regla vigente tras la adenda: mismo selector que Facturación por ID de cliente ISP —V-Valley 1969, Arrow 1851 e IPS Norte 1967— en cualquier serie. Una decisión manual explícita ON/OFF prevalece; AUTO restablece el selector. No se exige compra vinculada. El coste estimado es el 92 % de la **base sin impuestos**, sustituible por coste real manual confirmado y versionado; nunca se suman ambos. El nombre del cliente no sustituye el ID.

«Sin clasificar» es un residuo de reconciliación, no un sexto bloque económico. Los documentos/porciones no acreditados no se asignan por suposición. Las referencias pendientes no se convierten en costes reales. El libro por emisión y las líneas 299 sin identidad fiscal se contrastan sin sumar una segunda representación del mismo ingreso. Si su intersección no está acreditada, el total consolidado y sus pesos finales quedan pendientes; el volumen documental observado se muestra por separado.

## Periodicidad aprobada

- Zoom: licencias anuales; ingreso y coste de Westelco por el período real de doce meses. La anualidad declarada no acredita por sí sola una fecha de inicio. Si falta la ventana o el enlace compra-licencia, queda pendiente. Tesorería conserva fecha de factura, transferencia y cobro sin modificación; una transferencia previa sólo se muestra si existe enlace/documento, no se infiere.
- Acens: cobro y pago mensual. Se elimina la inferencia «Panda ⇒ anual»; las dos facturas mensuales TSOLAUTO/1986924 y TSOLAUTO/2017484 conservan su ventana documental mensual. Documentos históricos con cobertura anual explícita no se reetiquetan silenciosamente como cuotas mensuales; se mantienen como evidencia a conciliar.
- Cloud 101 y Google Workspace: períodos/licencias acreditados; no dividir todo entre doce, no repartir por ingresos como prueba de identidad de coste.
- Ubunet y Microsoft: pendientes por instrucción de Víctor.
- Hotel Binefar: iguala de 425,48 €/mes; coste pendiente hasta que Víctor aporte visitas, horas y desplazamientos. No se accede a correos para obtenerlos.

## Controles y entrega

Identidades nativas, signos/abonos, redondeo exacto y conservación de importes a través de los períodos, incluidos los meses fuera de 2026. Fuentes/política versionadas, fotos anteriores conservadas. Sólo costes agregados de personal; ninguna tarifa, nómina ni coste individual en el DTO o exportación. Personal directo reclasificado más bolsa residual debe conservar la bolsa original, nunca una segunda deducción.

Superficies existentes: `/admin/rentabilidad`, `/api/admin/rentabilidad` y recálculo nativo. La nueva vista interna de bloques no abre rutas, roles ni permisos de Área 4. Los lectores comprueban Preview/staging, conexión y BD aislada antes de consultar. La UI mantiene el desglose anterior como contraste explícito, no como segundo titular contradictorio.

La entrega final debe indicar pruebas realizadas, build, SHA, despliegue READY y comparativa 2026, con los vínculos y costes pendientes visibles. Este registro documenta la orden y controles; por sí solo no acredita implementación, pruebas ni despliegue terminado.

## Implementación y validación completadas el 04/12

Motor puro de cinco bloques y lector nativo de sólo lectura en RepeatableRead, con guardia exacta Preview/staging y BD/usuario aislados. MAYORISTA exige compras nativas validadas y vínculo a la venta; se controla el reparto global de una compra, incluidos destinos fuera de 2026. No se abre ninguna ruta o permiso. GET adjunta la vista sin guardar nada y avisa si la foto aún es legacy.

Política opt-in `STAGING_SERVICES_20261204`: céntimos exactos, ventanas y validación explícitas, signos y fechas financieras independientes. Sin política, los cálculos legacy se conservan. Zoom usa una única representación canónica del libro; las líneas analíticas duplicables quedan candidatas excluidas. Acens mensual no se arrastra por doce meses. Cloud/Google sin período acreditado permanecen pendientes. `UNALLOCATED` nunca se reparte por ingresos como prueba de identidad.

Resumen/UI: mes, acumulado, evolución 2026 con diciembre en blanco, documentos por bloque/cliente/factura/subgrupo y Excel de columnas públicas. Se muestran conocidos, estimados y observados separados, con el detalle previo como contraste. El panel de servicios conserva fechas reales y expone ventanas pendientes sin conceptos/OCR/personas/nóminas.

Validaciones: 178 casos de motor/informe/imputaciones/bloques integrados, 32 de devengo puro con evidencias reales offline y SHA verificado, 98 de UI/exportación/contraste; `pnpm test:area4` completo y su inventario pasan. `pnpm build` limpio pasa con dependencias propias, mismo lockfile, `.npmrc`, `pnpm-workspace.yaml`, versiones y configuración. Quince archivos de código coinciden byte a byte con el build. TypeScript no da errores en los archivos modificados; los 51 diagnósticos globales ajenos preexistentes no se declaran resueltos.

El control general `pnpm test:areas` NO se declara verde ni habilita Production: falta evidencia propia de publicación/restauración de Production (fuera del encargo) y su control lexical rechaza una migración anterior ya presente en HEAD, `20261202_area3_easy_auto_ventana_20261125`. Las 17 suites puras de ese control pasan. No se modifica esa migración, el baseline ni la guarda; este desarrollo no incluye SQL/migraciones.

Ensayo nativo con fuentes actuales y repetición determinista previo a guardar. Se guardan sólo proyecciones derivadas append-only: octubre v15 `e5e0366c-5867-44d6-b9be-52e33d92dd77` y noviembre v13 `70d436cf-bad9-4a47-abd6-6353e9347457`. Se conserva la bolsa agregada de 8.587,60 € en ambos meses. Su reparto nuevo queda pendiente cuando el eje ingreso no está acreditado; no se reutilizan pesos de una base anterior como si fueran actuales. No se hace cierre ni sincronización ni se alteran reglas/fuentes/excepciones.

Las once tablas fuente conservan exactamente recuentos y huellas anteriores. La lectura observa 142 documentos: INST y proyectos nativos; noviembre INST son dos documentos por 508,88 €, no los cuatro/importe de Production. MAYORISTA observado 0 significa cero vínculos acreditados, no ausencia de negocio. Ingreso Draxton recurrente 31.525,53 € y Binefar 425,48 € en octubre/noviembre; costes completos pendientes. Los subtotales de ingreso conocido son 60.153,87 € y 57.406,36 €, respectivamente: no sustituyen un total pendiente ni deben compararse como pérdidas frente al total legacy.

El recibo final externo a este commit indicará SHA, ID READY/alias de staging, humo anónimo y registros de historial. La revisión/capturas autenticadas siguen a cargo de Víctor/Claude; Production no se toca.
