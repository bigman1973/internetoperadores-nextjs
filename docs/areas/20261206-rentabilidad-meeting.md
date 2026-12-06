# Rentabilidad · corrección de clasificación y detalle rápido · 06/12/2026

## Autorización y alcance

Víctor autoriza por escrito a las 15:42:40 (Europe/Madrid) publicar, después de validar staging, los cambios financieros solicitados a las 15:40 y ampliar el precálculo a las vistas Por cliente, Por producto, Mes a mes y Draxton (grupo), con copia nueva verificada, PR normal/check de áreas verde, regeneración de doce meses y rollback. No hay nuevas variables ni aperturas de permisos. Los errores de preparación local se corrigen; un fallo real del ensayo de copia, de Production o una anomalía financiera mensual nueva obliga a parar y comunicarlo.

1. DRAX26/11 y /18: proyecto de instalación de Lleida PCL26-00788, acreditado por Víctor en ISP. DRAX26/44 y /70: recuperar en lectura la relación nativo/espejo con coincidencia inequívoca de ID ISP, número/serie, fecha, base/total e identidad. Las cuatro ventas pasan una sola vez a Instalaciones Draxton; coste estimado 92 % y margen estimado 8 %, salvo la base cubierta por coste manual acreditado. No se escriben relaciones ni datos ISP.
2. Diciembre 2026: ABIERTO al corte de 06/12. Mostrar sus ingresos y costes provisionales, pero no tratar los costes recurrentes sin facturación de Draxton como pérdida cerrada. Diciembre queda fuera del acumulado cerrado enero–noviembre.
3. Zoom/Westelco: venta y compra completas en el mes de emisión de cada factura. Sin reparto anual, medias ni ceros certificados por ausencia de documento. Westelco 2026/741 y /739 permanecen íntegramente en noviembre. Conservar los costes de junio; no inventar ventas para compensarlos. La imputación por cliente queda pendiente cuando no existe enlace documental.
4. Caché persistente del informe público completo por entorno, mes, modo, revisión, publicación, motor y conversión. La optimización no modifica importes. Se exige la misma proyección pública en HIT y fallback, autorización viva en cada petición, estado operativo vivo separado, privacidad de personal y comparación exacta del payload. La caché no sustituye guardas, autenticación ni las fuentes.

Se preservan los dos DRAX26/24 de abril y las demás diferencias históricas aplazadas. No se arrastran cambios de material ni otras funciones exclusivas de staging a Production.

## Migración acotada

Únicamente `20261206_160000_area3_rentabilidad_detail_cache/migration.sql`: tabla derivada `rentabilidad_public_detail_reports`, funciones/triggers de inserción controlada e inmutabilidad ALWAYS. No modifica filas fuente ni las veinte dependencias de revisión existentes, el ledger histórico, el pin histórico de dieciocho tablas, los esquemas/checks del resumen rápido existente o los permisos de ISP. Aplicación explícita de este archivo: nunca `prisma migrate deploy` global. El hash final se registra en la candidatura y el recibo de ensayo.

## Validación y publicación

- Copia previa `20261206meetingpre`, inicio 14:44:46.979Z, final 14:47:39.016Z; 103.127.335 bytes, SHA-256 `09a0e56fa20a9d361ea0d21115b748292ee1251f261d3c9b1856638a2298cc47`. Restauración probada, 256 tablas y 321.110 filas con huellas exactas. Segunda restauración local exacta para ensayar esta candidatura.
- Ensayar aplicación de DDL, huellas de las 256 tablas y guardas, reversión y huellas finales sobre la copia local. Luego ensayar los lectores/publicadores nativos de resumen y detalle, doce meses, modos separados, invalidez/corrupción/privacidad y paridad por campo. No conectar el ensayo local a la red ni suministrarle credenciales remotas.
- `pnpm build` antes de cada push. Staging primero; candidata selectiva desde main, sin fusionar toda la divergencia histórica de staging. PR normal y `areas/publicacion` verde; sin `--admin`, force-push ni excepciones nuevas del check.
- Preparar/validar doce resúmenes y doce informes completos públicos con fuentes consistentes; publicar únicamente cachés con owner autorizado, CAS y fence nativos. Confirmar HIT y cifras de los doce meses y sus acumulados.
- Verificar READY del SHA real y dominio, humo anónimo sin 5xx/puertas protegidas. El humo autenticado y las capturas corresponden a Claude/Víctor con su sesión existente. No se crean usuarios ni sesiones.

## Rollback

Punto previo: main `4d41fb7613bb95d486c526e7f2f0fe23a25d9e85`, despliegue Vercel `dpl_7FAk2kjZLg1vtBpD3uNaTJMvhvj5` READY. Ante fallo de despliegue, devolver tráfico a ese despliegue. Sus cachés y publicaciones históricas se conservan; el nuevo motor usa claves distintas. Para retirar después la migración derivada, confirmar código anterior restaurado y escritores detenidos, y ejecutar exclusivamente `docs/areas/sql/20261206-rentabilidad-detail-cache-rollback.sql`. No borra fuentes ni datos de negocio, solo la caché regenerable y sus funciones nuevas. No se revierte un despliegue correcto por una diferencia meramente informativa de una simulación ajena a su criterio de éxito.

## Fuera de alcance

Sin usuarios/sesiones de prueba, ISP escritura, CRM «ISP manda» ejecutado por scripts, Brevo/correos/Azure, bancos/cobros, variables Vercel, nuevos diarios/reintentos/automatizaciones o acceso a `scheduler.env`. Historial PDF, alarma de licencias y botón de informe siguen aparcados. El resultado de la sincronización nocturna futura no se afirma en esta entrega.
