# Draxton · Actuaciones facturables — 02/12/2026

Encargo de Víctor: nueva pestaña de trabajos fuera de contrato/horario, exclusivamente en staging. No autoriza Production, comunicaciones, escrituras ISP, cambios de perfiles ni creación de usuarios/sesiones. Las capturas autenticadas las toma Claude/Víctor con su sesión existente después de READY.

## Registro y cálculos

Técnico desde el selector mínimo de Personal (id/nombre, sin salarios), fecha, horas hh:mm o PENDIENTES, tipo presencial/remoto/desplazamiento/gasto, kilómetros, gastos, precio por hora aplicado, descripción, solicitado por, incidencia de guardia opcional, pagado en nómina y mes, observaciones y estado. Pagado en nómina es una anotación local: nunca modifica el Área 5.

Minutos y cantidades monetarias enteros; cálculo racional con redondeo final a céntimos. Una duración pendiente no equivale a cero. Tarifas actuales facilitadas por Víctor: 51,66 €/h, 0,28 €/km y fijo 47,37 €, primera vigencia acreditada 02/12/2026. Versionado append-only, tarifa aplicada congelada y selección por vigencia para actuaciones nuevas. No se inventan tarifas históricas del libro desde mayo de 2025.

El encargo no determina si un desplazamiento combina fijo, horas y km. Se conserva modo PENDIENTE hasta acreditarlo mediante el Excel o una configuración expresa del panel. Los tres modos explícitos disponibles son fijo+km, horas+km y fijo+horas+km. No se aplica el fijo automáticamente a trabajos presenciales/remotos. Gastos no aceptan horas/km ocultos.

Lista con filtros por estado, técnico y año; totales pendientes conocidos y recuento de importes desconocidos separado. Solo actuaciones pendientes completas pueden agruparse. Generar albarán crea un borrador numerado BOR-DRAX, congela las líneas y cambia su estado a en albarán dentro de una transacción. Descargar PDF/Excel no modifica estados ni envía documentos. Registrar número de factura es una anotación manual sobre una actuación en albarán, sin emitir facturas ni escribir hacia ISP.

## Aislamiento y autorización

Sección NEW `admin.clientes.ggcc.draxton.actuaciones_facturables`, sin baseline ni ampliación automática de roles. Guarda nativa `requireArea4Capability` con superficie concreta, principal vivo, sin Actuar como y comprobación dentro de la transacción. Guardar exige V/E; generar albarán V/E/C/X; registrar factura V/E/C; descargar V/X. No se aplican perfiles ni concesiones.

Preview/rama staging/sandbox/acciones externas desactivadas y usuario/base exactos io_staging_finanzas. HTTPS, JSON acotado 64 KiB, Origin exacto y same-origin para comandos. Readonly permanece obligatorio. Proxy añade únicamente el POST exacto del módulo. La API no acepta actores, estados arbitrarios, campos ambiguos ni comandos ajenos.

Nueva tabla `draxton_actuaciones_eventos` con historial de actuación, tarifa, albarán y recibo idempotente. Guardas de actor activo, staging, versión consecutiva y bloqueo UPDATE/DELETE/TRUNCATE. Un bloqueo transaccional y versiones esperadas evitan doble inclusión y cambios entre selección y creación. RequestId repetido con cuerpo idéntico devuelve el mismo recibo; con cuerpo distinto rechaza. Los recibos se conservan dentro de la misma transacción.

Migración `20261202_143000_area3_draxton_actuaciones`, puramente aditiva; no toca tablas de Actualizaciones, nóminas, contratos, fuentes ISP ni versiones Rentabilidad. No se ejecuta por build. Ensayo con rollback 14:35 CET: seis guardas verificadas, huellas/recuentos de doce tablas existentes idénticos. La migración antigua rechazada por el check global permanece intacta; no se añaden excepciones al arnés de áreas.

## Carga inicial

Origen autorizado: SharePoint vola_finance › 4. Recursos Humanos › 4. Registro laboral y vacaciones › IO-DRAXTON RRHH Extras y actuaciones.xlsx. Solo hoja Facturar Draxton y filas FACTURAR DRAXTON=TRUE de Extras HRLOG; todas pendientes. Gonzalo 22/11/2026 debe conservar horas PENDIENTES. Actualizaciones de Alejandro no se duplican.

Se comprobó el acceso configurado sin modificarlo. Las tres variables MICROSOFT_GRAPH_* existentes están asignadas a Preview pero son Sensitive y Vercel no devuelve valores utilizables. No hay conector de lectura SharePoint habilitado ni acceso local equivalente. Se solicitó el archivo al usuario por una pregunta diferida; hasta recibirlo no se ha importado ninguna fila ni se declara completada la carga inicial. No se reconstruyen credenciales ni se usa una sesión de Víctor.

El libro completo ISP sigue sin activarse por su bloqueo documental anterior. Este desarrollo no cambia ese motor ni retoma sincronizaciones.

## Cierre de módulo, sin carga inicial

`pnpm test:draxton:actuaciones`: núcleo 19 grupos, almacén 41 grupos, HTTP/API 8 comprobaciones y exportación 8 tests, todos aprobados. Los 227 eventos del doble de almacenamiento son exclusivamente en memoria: cero actuaciones reales de prueba. Cobertura de replay exacto sin nuevas escrituras, cambios de cuerpo/versiones rechazados, rollback del albarán/recibo, tarifa congelada por defecto y aplicación explícita por fecha, 101 versiones de tarifa paginadas, null frente a cero y exportación sin datos de nómina/observaciones. Las guardas HTTP comprueban V/E/C/X y ruta concreta, identidad de actor, entorno, origen y cuerpo acotado antes de persistir.

Área 4 completa EXIT 0, con los hashes históricos de 439 descriptores, 79 identidades y 41 filas de Usuarios intactos. La nueva fila/sección NEW se prueba por separado, sin heredar acceso de Clientes, Gerente o los ocho técnicos. No se aplican permisos. El check global de áreas no se declara verde: sigue la migración antigua rechazada documentada anteriormente; no se altera el arnés ni se habilita una excepción.

Interfaz: 32 comprobaciones Chromium sintéticas, incluidos formularios, permisos, readonly, reintento con requestId/cuerpo idénticos, doble clic, respuestas GET obsoletas, limpieza de datos tras 401/403/404 y anchos 400/1360 sin desbordamiento. No equivale a aceptación autenticada ni contiene capturas reales. TypeScript final: 48 diagnósticos preexistentes y cero en archivos de este desarrollo; sin cambios de versiones, fuentes ni configuración de compilación.

Migración aplicada a staging a las 14:52 CET, SHA256 `faf25eef05e160c5ce79d718fedb8389aedad448efb4530bc85514908051571a`, exactamente el SQL ensayado. Se conserva la huella y recuento de las doce tablas existentes. Solo se guarda la tarifa inicial v1 desde 02/12/2026 (51,66 €/h, 0,28 €/km, 47,37 € fijo y combinación PENDIENTE) y el registro de esa única migración. Ninguna actuación ni albarán cargado; no se inventa la tarifa de mayo/noviembre de 2025/2026.

Pendiente de entrega de datos: recibir el Excel autorizado, acreditar las tarifas/formulación históricas y ensayar la selección/deduplicación contra Actualizaciones antes de cargar. Gonzalo 22/11/2026 continuará con horas PENDIENTES, nunca cero. La implementación del módulo no constituye el cierre de esa carga inicial.

Lectura nativa verificada a las 14:54 CET con `default_transaction_read_only=on`: cero actuaciones, cero albaranes, una tarifa inicial y disponibilidad del selector de Personal/incidencias. Principal existente autorizado con V/E/C/X, sin nuevas sesiones/usuarios, sin HTTP autenticado ni datos nominales en el recibo. La aceptación visual autenticada queda para Víctor/Claude tras el despliegue READY.
