# M13 · Habilitación funcional en Production

Encargo Víctor/Claude, 28/12/2026, prioridad 1. Rama `feat/m13-production-functional-20261228` desde main `02590f7a5d5f80f85333b98f663e13cf772149a7`, que ya contiene M11. No se promueve staging entero ni se incluyen M17, R2, M18 u otros recortes.

## Solución

Se incorpora el M13 ya publicado en staging: página real `/admin/finanzas/grupos`, API exacta `/api/admin/finanzas/grupos`, mantenimiento, propuestas, lector financiero y puente común M11. El registro añade únicamente su import y spread. Las superficies no tienen baseline ni conceden permisos. Se conserva la excepción Stage del POST exacto, sin saltar las guardas posteriores del middleware.

La adaptación permite Production solo cuando `VERCEL_ENV=production`, el sandbox Stage no está activo y la URL de PostgreSQL coincide con la identidad Production existente: host `yamanote.proxy.rlwy.net`, puerto `34880`, base `railway` y rol `postgres`. Se verifica además `current_database()` y `current_user` en la conexión viva y dentro de las transacciones. Un Preview no puede usar la URL Production. Stage conserva su configuración aislada previa y no se degrada a Production si está mal configurado.

No se necesita una variable nueva. No se modifica ninguna variable existente. Ambos interruptores actuales, `FINANCE_DEPLOYMENT_READ_ONLY=1` e `IO_PRODUCTION_READ_ONLY=1`, impiden mantenimiento y confirmaciones, tanto al autorizar como dentro del writer. La lectura autorizada de Production permanece disponible durante solo lectura.

## Sesión, permisos y negocio

La sesión administrativa activa, la identidad viva, el permiso de lectura, la ausencia de actuación y el propietario configurado siguen siendo obligatorios. Mantener grupos requiere propietario Superadmin real. Confirmar y descartar requiere además actor 3, Víctor. Margen y exportación conservan sus permisos existentes. No se crea ninguna ACL ni se modifican usuarios o Azure.

Se mantienen transacciones serializables, bloqueo propio, versiones optimistas, membresía única y auditoría antes/después. Las consultas SQL propias se fijan a `public`, igual que las comprobaciones de esquema. No se modifican cálculos, identidades comerciales/contractuales, estados desconocidos, fuentes incompletas o los criterios de avisos. M13 solo muta sus cuatro tablas; no modifica empresas, facturas, contratos ni ISP.

M11 se consume desde main, sin copiar ni modificar sus componentes. El informe permanece interno, con `allowClientVersion=false`, sin versión cliente. La página no es un stub ni un 404 incondicional.

## Dependencia de base de datos para A4

La dependencia propia es el esquema validado en staging:

| Objeto | Contrato |
| --- | --- |
| `public.m13_grupos` | UUID PK, nombre, notas, versión, fechas; checks de nombre y versión. |
| `public.m13_grupo_empresas` | `cliente_id integer` PK y FK a `clientes_web(id)` RESTRICT; `grupo_id uuid` FK a grupos CASCADE; fecha. |
| `public.m13_grupos_auditoria` | UUID PK, grupo opcional sin FK, actor, acción restringida, JSON anterior/actual, clave de propuesta y fecha. |
| `public.m13_propuestas_descartadas` | Clave de propuesta PK, actor y fecha. |
| Índices | Miembros por `grupo_id`; auditoría por `grupo_id,created_at`. |

Son cuatro PK, dos FK, tres checks y dos índices explícitos. Los UUID se generan en la aplicación. No se precargan grupos ni se copian relaciones de staging.

`scripts/m13/20261228_m13_grupos_production.sql` conserva exactamente el cuerpo CREATE del script Stage. Cambia solo el gate a base `railway` y rol `postgres`, fija `search_path=public` y limita la espera de bloqueo. El script Stage original no se ejecuta en Production. No hay DDL al abrir la página.

**A4 debe contrastar el catálogo real antes de aplicar el esquema.** Este recorte no acredita si las tablas Production existen o faltan. `IF NOT EXISTS` no demuestra que una tabla existente tenga columnas, restricciones e índices compatibles. Solo A4 aplica la migración necesaria tras su copia restaurable; esta tarea no abre conexiones Production ni ejecuta DDL.

Lecturas externas, sin nuevas migraciones: `clientes_web`, `facturas`, `contratos_servicio` y la identidad administrativa existente. `rentabilidad_lineas` y `rentabilidad_snapshots` son fuentes opcionales; si faltan se informa de avisos incompletos o margen sin datos, sin inventar importes ni crear sus tablas.

## Verificación y publicación

Resultados finales propios: 174 pruebas M13 PASS, cero fallos y cero omitidas: las 87 originales sin cambios, 83 nuevas de entorno, identidad, acceso, owner, actor 3, doble solo lectura, reader y writer reales con IO sintético, y cuatro de superficie, ACL, migración y puente M11. Inventario de main: nueve PASS, cero omitidas. Ensayo PostgreSQL exclusivamente local y sintético: una prueba PASS de CRUD, auditoría, versiones, propuestas y lectura financiera. Revisión rápida independiente: PASS, sin bloqueo causal identificado.

Se conserva el fallo inicial de una expectativa nueva: se esperaba capacidad global C para `action=confirm`, pero main clasifica ese comando M13 como V+E. Se corrigió únicamente esa expectativa positiva al contrato vigente, sin modificar `request-policy.ts`, las negativas ni la guarda independiente del writer: confirmar/descartar exige propietario autorizado y actor 3. Las pruebas dinámicas verifican esa exclusividad y la auditoría transaccional.

`pnpm build` final terminado con código 0 el 28/12/2026 a las 07:16 CET, antes del push normal; compila la página y API reales de grupos. Usa exclusivamente PostgreSQL local sintético, sin conexiones Production. Conserva dos avisos Turbopack de la dependencia ajena `rentabilidad/fast-summary-store` y el aviso existente de Cache-Control; no se modifican módulos ajenos para ocultarlos.

El build del repositorio ignora errores TypeScript; no acredita un typecheck global. El control anterior conservaba 122 diagnósticos globales ajenos y un intento agotado de memoria. Los resultados nuevos se entregan con su alcance, sin sustituir por ellos la aceptación autenticada.

A4 integra el candidato, mantiene una única copia restaurable de hoy y el rollback actual. No hay merge a main desde esta tarea, copias adicionales ni modificaciones de variables, usuarios, ACL, Azure, cron, sync o workers. La QA autenticada corresponde exclusivamente a Víctor/Claude; no se hace login ni bypass desde agentes.

**Production todavía no publicado por esta tarea.** Solo el recibo READY de A4 permite anunciarlo. La carga real previa de staging de 1,1 s y la barra M11 visible son evidencia comunicada; no validan edición, roles, descargas ni un SLA global.

## Historial nuevo de Production

A4 es el único escritor tras READY. No se reescriben los registros Stage 1370–1375 ni los históricos 774–776. Se entrega un desarrollo nuevo con SHA final y estos valores literales:

- Título: `M13 Grupos de empresas funcional en Production`.
- Descripción: `Habilitación selectiva de Grupos de empresas en Production desde main con M11 existente. Registro de página y API, identidad PostgreSQL explícita y comprobación viva por entorno, lectura consolidada y por empresa, mantenimiento exclusivo del propietario, propuestas confirmadas por Víctor y auditoría transaccional conservados. Ambos modos de solo lectura bloquean escrituras. Esquema propio de cuatro tablas y dos índices declarado para A4 sin semillas ni DDL automático. Sin cambios de ISP, usuarios, ACL, Azure, variables, cron ni sincronizaciones. Pruebas sintéticas y build documentados; aceptación autenticada reservada a Víctor/Claude.`
- Autor: `Manus AI (M13)`; tipo: `privada`; estado: `completado`; rama: `main`.

Registrar solo faltantes con deduplicación y lectura de confirmación; no inferir INSERT de una Action. No registrar esta publicación antes de su READY real.

No cambia nada en ISP.
