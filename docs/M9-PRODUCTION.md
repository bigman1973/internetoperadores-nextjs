# M9 · Recorte funcional Production del 28/12/2026

Base de trabajo: `02590f7a5d5f80f85333b98f663e13cf772149a7` (main con M11). Rama propia: `feat/m9-production-functional-20261228`. Adelante WEB/A4 de las 07:10, comunicado a M9 a las 07:27. No se promueve staging entero ni se modifica main desde M9.

## Funcionalidad incluida

El lector existente consulta las carpetas SharePoint de proveedores de IO/Vola mediante GET y extrae PDF localmente. Conserva límites, inventario y eTag/hash, desconocidos null, revisión de duplicados, propuestas de contrato/cliente/pago e indicios de facturas que faltan. Sólo escribe su caché documental; no crea ni modifica facturas contables, pagos, vínculos, contratos, fuentes ISP o documentos Microsoft. La lectura al abrir la pantalla es finita: hasta cinco extracciones nuevas por petición y cien lotes por actualización, sin cron ni trabajo permanente.

Las rutas son `/admin/finanzas/facturas/entrada-auto`, `/api/admin/finanzas/facturas/entrada-auto` y `/api/admin/finanzas/facturas/entrada-auto/exportar`. Se añaden al área existente `admin.finanzas.facturas` como altas aditivas, sin baseline ni concesión automática de permisos. GET exige V; leer exige V/E; vista previa y descarga CSV exigen V/E/X. El enlace en Facturas usa `hasSurfaceAccess`. Se conservan sesión, actor activo, roles/grants vivos, consentimiento de superficies nuevas, perfiles, actuación y auditoría compartida.

El CSV A3 sigue siendo borrador local: tres cuentas explícitas sin defaults, nueva vista previa, hash vigente y confirmación antes de descargar; no se envía a terceros. La cuenta bancaria es explícita y sólo para la vista: su pertenencia a la empresa no se da por acreditada. El buzón permanece preparado/apagado con interruptor deshabilitado y la explicación de Mail.Read/Mail.Read.Shared; no hay transporte de correo ni OAuth nuevo.

M9 consume el M11 ya publicado mediante `usePanelReport`, sin otro motor PDF, DOM de respaldo ni fetch adicional. El informe generic es interno, no permite versión cliente, usa exclusivamente el DTO autorizado y conserva importes originales/null. Se registra null durante carga, escaneo, error, advertencia, alcance/banco obsoleto, lectura incompleta, permisos insuficientes o límites M11 excedidos; no se recorta silenciosamente. A3 conserva su flujo separado.

## Runtime: requisitos, no cambios de variables

`m9-runtime.ts` reutiliza el clasificador financiero de main y comprueba identidad fresca sobre el mismo cliente/transacción de cada operación. Production requiere las condiciones existentes siguientes:

- `VERCEL_ENV=production` y `VERCEL_GIT_COMMIT_REF=main` (identidades nativas de Vercel, no se fuerzan).
- `FINANCE_STAGING_SANDBOX` ausente o `0`.
- `FINANCE_MODEL_PRODUCTION_ENABLED=1` y `FINANCE_AUTOMATIC_LINKS_DISABLED=1`.
- URL PostgreSQL autorizada de Railway y DB/usuario/session_user esperados; no se imprime ni adjunta la URL.
- `IO_PRODUCTION_READ_ONLY` distinto de `1`; si vale `1`, se conserva el cierre del runtime.
- Para los POST, `FINANCE_DEPLOYMENT_READ_ONLY` y `FINANCE_EXTERNAL_ACTIONS_DISABLED` distintos de `1`. Si alguna vale `1`, se conserva la denegación; no se cambia ninguna guarda global.

La configuración efectiva de Production sigue pendiente de acreditación por A4; un listado truncado o un valor UNKNOWN no se interpreta como ausencia, habilitación ni cierre efectivo. M9 no lee ni escribe variables Vercel. Los errores no exponen identidad, URL, tokens ni causas privadas de DB.

Stage conserva la frontera original preview/staging y DB/rol aislados. La única excepción del proxy incorporada es la Stage ya publicada: dos POST exactos, HTTPS, origen Stage, same-origin, JSON acotado y sin actuación/next-action. No existe excepción M9 en el bloqueo global de sólo lectura ni apertura de rutas vecinas, correo, cron o automatizaciones.

## DDL propio: ejecución sólo A4

Archivo: `prisma/manual/20261228_m9_facturas_entrada_production.sql`. Es el original Stage íntegro desde CREATE hasta COMMIT: únicamente cambian comentarios, texto de error y guarda DB/rol autorizados. Dos tablas (`m9_facturas_entrada`, `m9_lecturas_estado`) y dos índices explícitos (`m9_entrada_empresa_idx`, `m9_entrada_hash_idx`), además de sus PK/UNIQUE/CHECK originales. No hay triggers, grants, usuarios, extensiones ni modificaciones de fuentes financieras.

A4 verifica presencia/compatibilidad y es único ejecutor Production. M9 no ha conectado a una DB remota, hecho copia, aplicado DDL remoto ni preparado registros anticipados de historial. La validación local usa PG16 vacío por socket Unix, DB/rol sintéticos con los nombres esperados, COMMIT y conexión nueva READ ONLY con las dos tablas/dos índices y count0. Esto no acredita aplicación ni catálogo de Production PG17.

## Pruebas y límites

Baterías propias: core35, extracción39, seguridad145, frontera Stage47, runtime257, UI25, consumidor M11 17 y promoción6. Registro real: inventario9, baseline19 y guardas5. Regresión común M11: 75 casos, 64 PASS y 11 SKIP conservados. Son pruebas aisladas/sintéticas, no QA autenticada ni aceptación real.

La revisión rápida de runtime/HTTP/DB/Graph/registro/proxy/DDL no encontró BLOCK/P1. El primer arnés del error runtime no incluía status y falló tres negativas 404; se corrigió sólo el doble, sin cambiar aserciones. La primera comprobación focal omitió la declaración NextAuth del proyecto: se conserva ese fallo del arnés y se incluye la declaración real en la comprobación final. El primer build falló por un enlace de node_modules fuera de la raíz Turbopack; las dependencias se copiaron al worktree, sin cambiar scripts ni configuración.

PR93 tuvo CI real fallido `52240959836`: el mapa cerrado del arnés Tanda3c no cargaba el nuevo import `./lib/finanzas/m9-stage-boundary` del proxy (`UNEXPECTED_VM_DEPENDENCY`), reproducido localmente antes de corregirlo. Se añade sólo una línea que carga el helper M9 real, sin cambiar aserciones, adaptadores existentes, código ISP, datos ni permisos. Resultado focal posterior: 127 PASS y un SKIP por ausencia del XLSX real autorizado, conservado; no acredita importación ni QA. La nueva conclusión CI se comunica por separado, sin borrar el fallo anterior.

El build es el comando original `pnpm build`, con DB local vacía y efectos externos desactivados únicamente en el proceso. Next hereda `ignoreBuildErrors`: no se presenta un build verde como typecheck global. La comprobación semántica es focal M9, no global. Resultado final de build/tipos y SHA: ver PR y mensaje de entrega, nunca inferirlos de este documento.

Los siguientes fallos de preparación local se conservan: una ruta ajena inicializa OpenAI al importar y exige clave aun sin usarse; se aporta sólo un valor sintético y destino loopback cerrado, no una credencial ni API real. La generación pública de `/mas-vendido` exige tablas Prisma; se crea el esquema vacío exclusivamente en PG local por socket, sin datos ni conexión remota. Se mantienen las dos advertencias heredadas por `fast-summary-store` ausente y las cabeceras Cache-Control; no se copia M2 R2 ni se modifica código ajeno para ocultarlas.

QA Stage previa permanece PARCIAL: 500/1090 documentos, cero errores comunicados y 369 filas; no se acreditaron propuestas positivas de contrato/pago ni descarga A3. No se repite esa QA ni sus historiales. QA autenticada y aceptación de descargas quedan exclusivamente para Víctor/Claude; ninguna publicación o batería sintética supone un verde global.

## Entrega e historial

Autodeploy inhibido sólo para esta rama; sin nuevo perfil Preview ni despliegue inseguro. Push normal tras build0 y PR propia hacia main para la agregadora A4 `rel/production-pendientes-20261228-0710`. M9 no fusiona main, publica Production ni realiza copias.

Historial Stage 1360–1363 y todos los encargos cerrados permanecen intactos. Tras el SHA final publicado y READY real, A4 es único writer del historial NUEVO Production: se entregarán entonces los textos funcionales literales, dedup real, sólo faltantes, COMMIT y nueva conexión RO. Una Action SUCCESS/SKIPPED no prueba inserción. No se anticipa ningún INSERT ni se reutiliza un SHA de la rama como SHA de publicación.
