# PR25 · asignaciones de prueba y costes compartidos · 10/12/2026

## Autorización y límites

Víctor valida nuevas asignaciones a las 19:28:27 CET del 10/12 para usarlas como **datos de prueba en staging**. En Production las introducirá Claude desde el panel cuando exista autorización de publicación. Este trabajo no escribe decisiones ni fuentes financieras, no accede a Production y no modifica ISP, bancos, Azure, usuarios, sesiones, credenciales ni programación.

La base del trabajo es staging `354211612b591eaf025e3385c26e248e18ca2deb`. Los cierres anteriores de PR25, su migración y el diario del 10/12 están consumidos y no se repiten. Los datos de clientes e importes se conservan en un fixture privado fuera del repositorio; CI utiliza casos simbólicos y omite el fixture salvo activación local explícita.

## Reglas ensayadas

Una línea sin cliente permanece en Estructura grupo LFGD, pendiente de asignar, y no se reparte entre clientes o productos. Una línea de importe desconocido sigue siendo desconocida; una aproximación no se transforma en base exacta ni en cero.

Un coste compartido entre clientes conocidos se divide en partes iguales **por cliente distinto**, no por contratos, licencias ni facturación. Varios contratos de un mismo cliente son referencias de destino, no pesos adicionales. El residuo de céntimos se asigna por identidad estable, conservando créditos y el total del origen. El caso de seis destinatarios exige ajustar un céntimo: cinco cuotas de 25,55 y una de 25,54 suman 153,29; seis cuotas de 25,55 no lo hacen.

Las agrupaciones se declaran expresamente. Picber, Vall Companys y Santber se presentan como Grupo Picber; Bernegal y Lodeal Green Energy como el mismo grupo de análisis. Se conserva cada identidad de origen y la procedencia de sus contratos. No se fusionan fichas, NIF, facturas o clientes ISP. Dos miembros del mismo grupo no duplican el peso del grupo al repartir una línea compartida. Las claves de grupo y de cliente tienen namespaces distintos.

El diseño futuro de emparejamiento por denominación utiliza proveedor y texto exacto, con normalización de formato, mayúsculas y espacios. No elimina acentos ni sufijos legales ni utiliza coincidencia difusa o importe. Si falta denominación o hay más de un candidato, no propone un destino automático. La utilidad pura sólo ensaya una sugerencia: no se activa una regla nueva ni se modifica ISP en esta fase.

## Fixture privado y evidencias

El fixture contiene las declaraciones de Google, Datos 101, Acens y Dacast, con cantidades declaradas, pendientes y documento excluido. Se comprueba por céntimos el presupuesto de cada documento con total conocido. El origen es la validación de Víctor, no un PDF nuevo descargado ni una factura insertada por el agente.

Para Google no se deduce la fecha exacta del documento a partir del mes ni se inventan ingresos ausentes de los destinos. Para Acens, el complemento Office 365 conserva el importe aproximado separado del importe exacto desconocido. La declaración de Dacast identifica el coste en octubre y excluye la factura impagada de este ensayo; no crea una conciliación factura–banco.

Los cálculos de cantidad usan el núcleo decimal existente como prueba: no sustituyen ingresos de una fuente parcial ni acreditan el censo completo de ISP. La última lectura guardada de `billed-lines-v1` contiene 300 facturas y un error `BILLED_FIELD_INVALID`; no se repite ni se integra esa extracción incompleta. Los márgenes de referencia se contrastan con ingresos acreditados o declarados, nunca se fuerzan modificando ventas.

## Separación del panel actual

`reconciliation-test-plan.ts` es un núcleo puro de ensayo. No se importa desde el panel, API, store o lector financiero. El destino nativo `ReconciliationTarget` admite un contrato, venta Zoom, estructura o sin venta; todavía no representa un cliente sin contrato concreto, un reparto multidestino o un grupo lógico. Este trabajo no simula que esas decisiones ya estén disponibles para guardar desde el panel.

Una integración posterior deberá extender de forma aditiva el registro versionado y su validación, conservar la huella y presupuesto del origen, mostrar el reparto completo con su céntimo residual, exigir SUPER_ADMIN y registrar actor/fecha/motivo del servidor. Las agrupaciones necesitarán membresías explícitas y fechadas; nunca equivalencias por nombre. Se mantiene la prohibición de guardar por scripts las asignaciones que corresponde revisar desde el panel.

## Validación y cierre

Antes de cualquier push se ejecutan las regresiones de núcleo, fixture privado, batería integrada, inventario, diagnósticos de tipos y `pnpm build`. El resultado efectivo, SHA y estado del despliegue se registrarán al terminar, sin declarar verde global un TypeScript que conserve diagnósticos heredados. El historial del desarrollo se añade sólo en staging, deduplicado por commit y título; no se reutiliza el ejecutor de cierre anterior.

## Resultado efectivo · 10/12, 19:46 CET

El pase dirigido contiene 45 pruebas nuevas, todas correctas, incluyendo el fixture privado de Víctor. La batería integrada contiene 1.038 pruebas: 1.037 PASS, cero FAIL, cero canceladas y una SKIP. Inventario administrativo correcto. `pnpm build` termina con PASS a las 19:44:35 CET usando únicamente staging READ ONLY. TypeScript completa el proceso con los 176 diagnósticos globales heredados y cero propios en los tres archivos de código nuevos; no se declara verde global.

Pruebas, tipos y build verifican fuentes estables y la misma huella de código `ac50654a240ec094e41bdb32808a99d96ecff095ddd3a52d165636bae8856dd9`. Se corrigieron dos defectos del primer núcleo antes de validar: suma de estructura sobre líneas asignadas y representante de grupo dependiente del orden. También se refuerzan conservación global, namespaces de identidad y rechazo de destinos CLIENT contradictorios. No se alteran guardas ni se cambia el target TypeScript para evitar errores.

La simulación conserva Google 1.074,47 y Datos 101 1.663,58, con estructura Google 47,88 y Datos 101 cero. Acens asigna 105,87, mantiene Panda 83,72 pendiente en estructura y Office 365 desconocido con aproximación separada. Dacast asigna 1.834,58 en octubre una vez. El ajuste de céntimo del reparto compartido se determina por clave namespaced estable: Lodeal recibe 25,54 y los otros cinco clientes 25,55. Es un criterio de ensayo documentado, no una decisión guardada desde el panel.

Los márgenes no se fuerzan. El corpus guardado reproduce Ilermediación −2,1, Baquero −1,7, Acens asignado 22,1 y Dacast 42,7 por ciento. Datos 101 da 30,4 con las ventas identificadas de contratos asignados, o 31,9 añadiendo el candidato Santber 5678 del grupo lógico; el alcance se mantiene explícito. Google sigue pendiente de cantidades y periodicidad de 5829/5277: un escenario mixto da 6,5 y otro mensual homogéneo −2,9. La declaración llama trimestral a 453,60 del 2553, mientras el corpus conserva 1.360,80 trimestrales y 453,60 de referencia mensual. No se modifica ningún ingreso por estas diferencias.
