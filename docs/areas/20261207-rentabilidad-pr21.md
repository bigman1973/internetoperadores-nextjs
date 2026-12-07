# Rentabilidad · PR21 · Selector anual de publicación · 07/12/2026

## Autorización y alcance

Víctor verificó PR20 en Production y encargó PR21 a las 06:28 CET. A las 06:30 autorizó su publicación sin otra confirmación exclusivamente tras staging, build y pruebas verdes, paridad exacta, copia nueva restaurada/verificada y rollback PR20 preparado. Si alguna condición no se cumple, Production permanece en PR20: main `91c669d8b1cf36b27f17676cb1103cef04c4c091`, despliegue `dpl_B2HyLpDTtB9XrmwRuJzQ2XwPQgRP`.

Selector «Año 2026 (acumulado)» junto al mensual. URL compartible `?period=2026`, conservando la pestaña aplicable. Tarjetas, Resumen, Por producto con clientes desplegables, Por cliente y Draxton (grupo) suman exclusivamente enero–último mes cerrado. Diciembre abierto queda fuera con aviso. Trimestre y rango de meses son opcionales y quedan fuera para priorizar la vista anual solicitada.

## Datos, cálculos y permisos

Fuente exclusiva: resúmenes y detalles mensuales ya publicados, sellados y vinculados a la revisión vigente. EUR sin IVA, año 2026. Sin recálculo del motor, sin escritura de cachés, sin modificar reglas, bolsas de personal, costes ni cifras mensuales. No se multiplica una cuota vigente por once: Draxton procede de la suma de métricas mensuales publicadas. Comisión ya incluida, no aditiva. Costes proporcionales PR20 conservan su etiqueta no real; sin cliente acreditado no se inventa un reparto del grupo Draxton. Nota de personal PR19 literal conservada.

Acumulado aceptado enero–noviembre: IO después de personal **69.239,28 €**, consolidado antes **319.702,57 €**, después **225.238,97 €**. Junio IO después **7.499,00 €**, también en el desglose mensual del modo año. Diciembre ABIERTO, abril sin clasificar cero. Sumas a céntimos; porcentajes desde sus bases sumadas, nunca promedios. Pendientes y signos se conservan: ausencia no equivale a cero. La comparativa mensual no aparece en modo año; no se inventan datos 2025.

Lectura bajo autenticación y permisos vigentes en SSR y cada API. El lector anual usa una sola transacción RepeatableRead/READ ONLY para detalles, cabezas y revisión coherentes. El transporte anual de once payloads sellados tiene un límite de 30 s; el lector mensual conserva sus 15 s. El resumen rápido no espera al detalle. Cualquier mes cerrado ausente, huella inválida o revisión incompatible impide el detalle anual: nunca se cae al motor ni se mezclan fotos. Sólo proyección pública explícita, sin datos individuales de personal, fuentes privadas, credenciales ni sesiones.

## Verificación y publicación

Pruebas unitarias de sumas, null, céntimos, signos, meses duplicados/ausentes/abiertos, inmutabilidad, Zoom por cliente con todas las ventas y compras y mes de venta, Draxton mensual, privacidad, URL estricta, ACL vigente y lector cache-only. Regresión mensual PR18–PR20, paridad de doce resúmenes, doce acumulados y veinticuatro detalles. Build `pnpm build` antes de cada push. Staging primero; candidata selectiva desde main PR20 para no incorporar pilotos de staging. PR normal y checks de áreas sin excepciones.

Captura de Por producto anual con componentes reales y DTO aceptados; si el render es local se rotula «No es una sesión autenticada». Claude/Víctor realiza la comprobación autenticada con su sesión existente. No se crean usuarios ni sesiones. Humo anónimo sin 5xx; READY y SHA exactos comprobados. Historial de desarrollos actualizado al completar.

Copia y rollback nuevos antes de Production, sin restaurar automáticamente la base. Sin migraciones, variables nuevas, datos financieros, ISP escritura, correos, Brevo, Azure, bancos, cobros, scheduler ni automatizaciones. No leer/modificar `scheduler.env`. PDF histórico, alarma de licencias e informe Draxton siguen aparcados. Los recibos externos recogerán únicamente resultados efectivos, no anticipados.
