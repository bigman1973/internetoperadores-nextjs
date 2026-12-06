# Rentabilidad · revisión de costes para reunión · 06/12/2026

## Autorización y alcance

Víctor solicita a las 17:08 preparar exclusivamente en staging la revisión Zoom/Westelco y Telefónica de mayo–junio, el casado de compra Zoom con el mes de venta sin mensualizar y el desglose de Sin clasificar abril e IT externo enero–febrero. Production queda intacta hasta un nuevo «adelante». No se hereda ninguna autorización de publicación ya consumida.

Se incorpora un bloque plegable «Revisión de costes · propuesta no aplicada» dentro de la página existente de Rentabilidad. Es una proyección empresarial de solo lectura con 102 filas: 11 facturas Westelco del año, 83 documentos Telefónica de mayo/junio y 8 cabeceras/componentes de clasificación. El enlace nativo `#revision-costes` no activa pestañas financieras ni peticiones adicionales. Hay filtro por tema, paginación de 25 filas y CSV generado localmente con todas las filas.

La autorización de la página existente se ejecuta antes de cargar el manifiesto. El cargador exige exactamente la misma guarda aislada de `businessBlocksStageConfigured`: Preview, rama staging, sandbox 1, IO_PRODUCTION_READ_ONLY distinto de 1 y la identidad exacta de BD/usuario staging. Si falla, retorna null antes de importar datos. No se crean rutas, APIs, usuarios, sesiones, variables, permisos o migraciones. La página y los clientes reciben la propuesta como prop independiente; no se amplía el DTO financiero ni sus cachés.

## Evidencia y límites financieros

La referencia es la copia restaurada y verificada `20261206meetingpre` y el baseline público exacto PR17. Este trabajo no abre nuevas conexiones a Production ni escribe en sus fuentes. Las auditorías se realizan sobre la copia local, sin costes individuales de personal.

- Zoom: siete facturas / trece líneas en los cuatro meses solicitados, 22.412,81 € base. Seis candidatos por cliente, 22.008,08 €, pero cero casados completos por cuenta/licencia/período. Se conserva el mes de compra. La comparativa numérica muestra exclusivamente una sensibilidad condicionada de esos seis candidatos, con personal y estimaciones congelados. Los ceros de fuentes colocadas no certifican coste completo; los null vigentes permanecen null. Gestors tiene factura de venta en septiembre, no en octubre por su cobro. Los movimientos se compensan dentro del año: no se crea ahorro anual. Telefónica e IT no se mezclan en la sensibilidad Zoom.
- Telefónica: no se acredita gasto positivo IO→Draxton. AC006 tiene destino económico Draxton por sedes/gestión, conservando −1.658,89 €. AC021, también −1.658,89 €, mantiene validación documental/fiscal pendiente. No se fusionan ni eliminan abonos. Su traslado empeora IO y mejora Draxton con consolidado invariable solo en el escenario estático; se advierte que recalcular reglas podría alterar estimaciones.
- Abril: dos DRAX26/24, ISP 52321 y 52325, explican 6.191,14 €. No son cuatro ventas con sus espejos ni se ha demostrado que sean dos operaciones independientes. Ambas siguen en cuarentena; no se borra la posible versión/subtotal. Cuota 5757 y alta 137,00 € quedan diferenciadas.
- IT enero/febrero: 5125 es Draxton. Excluirlo de la referencia externa deja 943,16 €/mes, sin añadirlo de nuevo a Draxton ni cambiar el total de ventas. PICBER mantiene factura candidata. Costes y márgenes desconocidos continúan pendientes.

## Validación

`test-rentabilidad-cost-review.tsx` comprueba guarda/paridad y quince entornos negativos, carga posterior a autorización, esquema cerrado, null/escape, CSV local seguro frente a fórmulas, ancla sin fetch, prop al cliente de detalle, inmutabilidad del informe y tablas vigentes idénticas. Solo SSR y dobles DOM, sin simular humo autenticado real.

`test-rentabilidad-cost-review-data.tsx` comprueba las 102 identidades, importes por proveedor/mes, signos de abonos, dos identidades DRAX26/24 sin duplicar espejos, cero casados Zoom completos, septiembre Gestors, null preservados, deltas firmados en céntimos y conservación anual de movimientos. Con el baseline autorizado opcional se comparan exactamente los cuatro resultados IO/consolidado publicados; no abre BD ni red.

Antes del push se exige `pnpm build` y la batería de regresión financiera de PR17, incluyendo resumen/detalle/caché, cinco bloques y estimación de instalaciones. Se conserva sin relajar el check de áreas; un fallo histórico ajeno no autoriza excepciones ni cambios fuera de alcance. El recibo local final registra resultados reales y SHA del build.

## Historial y publicación

Un commit convencional `feat:` en staging representa esta unidad coherente y alimenta el historial de desarrollos mediante `.github/workflows/update-historial.yml`. Verificar su SUCCESS después del push y el READY de staging por ID y alias. No hacer PR ni merge a main, promover a Production, aplicar DDL o regenerar/publicar cachés financieras en este encargo. Claude/Víctor realizan la revisión autenticada con su sesión existente.

Sin ISP escritura, cargas/sync/cron, Brevo, correos, bancos/cobros, Azure, nuevos procesos diarios, reintentos programados ni acceso a `scheduler.env`. Los originales e imputaciones permanecen intactos.
