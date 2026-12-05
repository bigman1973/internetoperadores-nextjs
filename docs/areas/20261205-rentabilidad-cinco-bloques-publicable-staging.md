# Rentabilidad publicable · cinco bloques · orden 05/12/2026

## Alcance autorizado

Víctor aceptó Production con su sesión el 05/12: Facturación noviembre 346 documentos / 75.796,95 € con IVA, diciembre 318 / 32.453,29 €, y Seguimiento sin Operaciones +15,4 h. Esta aceptación no es un nuevo permiso para repetir la carga nativa de 324 documentos ni el cambio de balance. Production no se publica ni sincroniza manualmente en esta revisión.

La nueva orden permite preparar y publicar exclusivamente STAGING con márgenes provisionales, estimaciones razonables identificadas y total antes/después de personal. Sustituye las limitaciones de presentación provisional de la adenda del 04/12 que impedían consolidar MAYORISTA: no altera sus reglas de identidad, coste único, evidencia, permisos o prohibición de escribir en ISP.

## Universo de ingreso y costes

El modo publicable `INVOICE_LEDGER_PROVISIONAL` utiliza un solo universo: las cabeceras canónicas activas del libro de emisiones cargado en staging, base sin IVA y con signos. MAYORISTA e Instalaciones/proyectos se separan por identidad una sola vez. DRAX recurrente excluye proyectos y Mayorista. La distribución sin detalle acreditado de IO e IT se identifica como estimada dentro del mismo universo, no como prueba de correspondencia factura–contrato. El listado 299/devengo se mantiene como contraste; no vuelve a añadirse al ingreso ni se resta un subconjunto que neutralice Mayorista. Los cinco bloques y el residual suman el ingreso del consolidado.

Este titular provisional por emisión no se presenta como conciliación fiscal ni como integración acreditada del devengo de licencias. Se conserva el panel separado de Zoom, Acens, Cloud 101 y Google con ventanas documentadas y fechas financieras reales. La ausencia de documentación de periodos no se rellena dividiendo indiscriminadamente entre doce.

MAYORISTA conserva coste manual/documental completo como sustituto de la estimación, o 92 % de la base firmada por documento: **ESTIMADO (margen 8 %)**. No se suman ambas alternativas. Una compra ya incluida en costes de IO se retira una vez antes de incorporar el coste único de la venta mayorista.

Draxton usa la proyección pública mensual del mismo módulo de Contratos: costes directos agregados de personal, proveedores y guardias, con comisión comercial una vez. Internet se añade una vez cuando no esté en el agregado. La bolsa compartida IO/Internet no está en ese coste directo y se descuenta una sola vez después, según el reparto vigente verificable. La nueva proyección cerrada no contiene identidades de empleados, nóminas ni importes individuales. Las proyecciones antiguas no se reescriben.

Instalaciones sin material completo, Ubunet, Microsoft y Binefar conservan coste total desconocido: nunca se convierten en cero. Los costes conocidos/estimados disponibles permiten un consolidado parcial explícito y su margen puede reducirse cuando se añadan los costes sin dato. El total no se etiqueta como beneficio definitivo ni cierre. Un censo vacío sin acreditación de cobertura no certifica ausencia de negocio.

## Fuentes y ejecución diaria

La lectura nueva del puente el 05/12 mantiene 664 cabeceras: noviembre 346 / base 63.208,97 € / total 75.796,95 €, diciembre 318 / base 27.098,66 € / total 32.453,29 €. Se ha hecho sólo GET diagnóstico con cero importaciones, recálculos y escrituras ISP. Staging conserva noviembre con 345 cabeceras válidas / base 62.059,15 € / total 74.405,67 €: INST26/140 sigue en REVISAR por la discrepancia conocida y no se resuelve por suposición. Diciembre contiene las 318 cabeceras. No se declara noviembre completamente conciliado mientras exista esa excepción.

El diario del 05/12 sí terminó `DAILY_END=PARCIAL`, con proyecciones de diciembre v10 y noviembre v14 y cierre provisional noviembre v1. El invocador perdió la observación del resultado antes del final del servidor. El error genérico no demuestra una capa concreta de timeout. El diario sigue utilizando el adaptador antiguo de Rentabilidad, no el cliente avanzado de la rama diagnóstica; la etiqueta local `ISP_ADVANCED_API_NOT_CONTRACTED` no verifica el contrato comercial actual. No se relajan guardas ni se repite el diario o el cierre.

La comprobación pedida para el 06/12 se añade como cláusula puntual de sólo lectura a la programación existente, conservando hora, cron, invocador y credenciales. Permite observar los estados nocturnos ISP/OneDrive de Production, no iniciarlos ni reintentarlos. Fuera de esa fecha no añade lecturas de Production.

## Publicación y revisión

Build aislado del árbol exacto con dependencias propias y versiones congeladas; pruebas de motor, lector, UI/Excel, privacidad, Mayorista y piloto de materiales; revisión de diferencias y control de áreas antes del push a `staging`. Sin migraciones, variables persistentes nuevas, usuarios o sesiones. La revisión autenticada y las capturas las realiza Víctor/Claude con la sesión existente tras READY. El recibo de entrega incorpora SHA, despliegue, pruebas y cifras reales observadas.
