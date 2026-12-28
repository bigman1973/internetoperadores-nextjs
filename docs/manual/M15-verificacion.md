# Verificación M15 · Copias y vuelta atrás

## Estado actual · 28 de diciembre de 2026

Staging cerrado: PR49, merge `460a7937ac30d828e10af663181c86aabcce02ea`, contenido publicado en `e2f9bf0a6080c7eea754373778db9d87eb6ee3a8`. El canal M9 verificó INSERT3/COMMIT, historial real IDs1376–1378, deduplicación y nueva lectura; tabla `m15_copias_seguridad` vacía, PK, tres checks e índice DESC-DESC. No repetir fusión, metadatos ni historial cerrado.

La aceptación de pantalla fue comunicada por Víctor/Claude el 25/12: Copias 1,6 segundos y barra M11 visible. No acredita descargas, copia, restauración, permisos de una recuperación productiva ni SLA.

El nuevo adelante WEB07:10 reabre M15 para el pase Production. Candidato propio `rel/m15-production-pendientes-20261228-0710`, base main `02590f7a5d5f80f85333b98f663e13cf772149a7` con M11. A4 integra y publica; comunica una única copia restaurable compartida verificada a las 06:41 y despliegue anterior anotado. Estos datos son comunicación de A4, no medición de M15. M15 no hace otra copia, SQL, cambios de variables, mainmerge ni QA autenticada.

## Contrato mínimo del candidato

La página y API quedan habilitadas en Production/main con target ausente o production y sin sandbox de staging. Se conserva el guard original de staging y Preview aislado; release Preview cerrado. Sesión admin real, propietario Superadmin activo, matching ID, rechazo de impersonation y permisos comunes no cambian.

El reader usa el Prisma común existente: TX READ ONLY primero, identidad exacta `railway/postgres` o `io_staging_finanzas/io_staging_finanzas`, después sólo metadatos con LIMIT20. Identidad incorrecta no consulta metadatos; gate cerrado no abre TX. Tabla vacía real devuelve empty. Fallos, tabla pendiente/incompatible o todas las filas inválidas devuelven unavailable sin fabricar un comprobante. No hay cliente, conexión, variable, usuario ni grant nuevo.

DDL declarado `docs/M15-registro-production.sql`: cuerpo original de staging idéntico, con PK, tres checks e índice; sólo comentarios/guarda de identidad Production cambian. A4 valida compatibilidad y aplica exclusivamente faltantes después de su copia única. M15 no lo ejecuta ni inserta status. El registrador CLI sigue siendo exclusivamente de staging; importar automáticamente el recibo externo de A4 en Production no está implementado y no se simula.

La vista Production es de consulta, registra un informe genérico M11 con whitelist de metadatos primitivos y sin versión cliente. Unavailable registra null; empty es un informe vacío válido. M11 conserva lectura/exportación. No se muestra comando de captura, apply de staging ni enlace a estado-panel staging. Los pasos de vuelta atrás Production remiten al despliegue anterior anotado por el responsable, sin realizar cambios. El rollback CLI sólo admite el dominio staging y sigue rechazando Production.

## Pruebas actuales

| Batería | Resultado observado |
|---|---|
| Todas las pruebas propias M15 | 226/226 PASS, 0 FAIL, 0 SKIP |
| Inventario real main sin modificar | 9/9 PASS, 0 FAIL, 0 SKIP |
| Informe real M11, whitelist, permisos, unavailable y empty | Incluido en las 226, no exportación real |
| Producción, staging, preview, identidad y reader con mocks | Incluido en las 226, ninguna conexión corporativa |
| TypeScript acotado | PASS; pnpm exec tsc --noEmit con configuración externa propia |
| Revisión rápida independiente | 0 BLOCK, lectura estática, sin duplicar pruebas/SQL/QA |
| pnpm build sobre base local sin datos corporativos | Exit0, finalizado 07:39:58; PostgreSQL local detenido |
| PR/CI remoto | Entrega por PR propio a A4; estado remoto según PR, no sustituido por resultados locales |

Comando reproducible: `pnpm exec tsx --require ./tests/m15/node-css.cjs --test tests/m15/*.test.mjs tests/m15/*.test.ts tests/m15/*.test.tsx`. El cargador CSS es exclusivamente del harness Node; Next procesa el CSS M11 real. Las comprobaciones SSR verifican markup/contrato, no estilo visual ni aceptación autenticada.

La primera ejecución actual dio 224 PASS/2 FAIL. Se conservó el log sin borrarlo: el fixture del menú no aportaba el gate ordenado real de main; el caso de traversal conservaba el nombre del repositorio antiguo y por ello apuntaba fuera del worktree actual. Se corrigieron ambos fixtures al contrato actual, conservando sus negativas y añadiendo rechazo de ACL implícita en Production. Ninguna modificación de código común, baseline o expectativa de autorización para aparentar un verde.

El primer chequeo de tipos detectó tres errores de fixtures: Session exigía nombre/email y el caso de tipo malformado necesitaba declararse explícitamente como entrada inválida. Se completaron los campos sintéticos y se mantuvo el rechazo del tipo malformado, añadiendo el cliente válido. TypeScript final PASS y 15/15 pruebas afectadas PASS. No se cambió código runtime ni tipos comunes para ocultar los errores.

El build compiló la página y API Copias como rutas dinámicas. Conserva advertencias heredadas y omite la validación global de tipos según la configuración existente; el chequeo acotado se ejecutó por separado y pasó. No se modificaron configuración, package/lock, baselines ni archivos comunes para aparentar éxito. El build no acredita QA autenticada, datos Production ni aceptación funcional de otras áreas.

## Evidencia histórica local · 25/12

La copia completa se probó con PostgreSQL17.12 en un clúster Unix privado, sin TCP ni datos corporativos. Después se recuperó el mismo archivo en otra base nueva, sin recapturar origen. Los clústeres de ensayo quedaron detenidos. No se repite este ensayo para el candidato actual.

| Medida histórica | LOCAL / SINTÉTICA |
|---|---:|
| Copia, restauración y comprobaciones | 0,359 segundos |
| Ensayo completo, incluida preparación/parada | 1,373 segundos |
| Archivos | 13; 84.212 bytes |
| Tablas/vistas materializadas | 7 |
| Secuencias | 3 |
| Objetos grandes | 2 |
| Filas sintéticas contando particiones una vez | 10.123 |
| Recuperación posterior del mismo archivo | 0,221 segundos |

La batería anterior tuvo 211 PASS (31 backup/restore/CLI,159 rollback,21 modelo/UI/registro),12 inventario Stage, tipos acotados y8 pruebas visuales locales1440/390. No son resultados Production del candidato actual. Se corrigieron históricamente aplicación de alias con copia local y ciclo de importación CLI; las negativas siguen presentes. El archivo conserva metadatos de propietarios/ACL, pero el ensayo restaura sin aplicarlos y no acredita igualdad de permisos productivos.

## Límites y aceptación pendiente

El objetivo de copia completa de producción, comprobada y recuperable, inferior a diez minutos sigue sin medición real acreditada por M15. Tampoco se ha comprobado PITR habilitado en Railway. El volumen local pequeño y la carga de pantalla no equivalen a esos resultados.

QA autenticada y aceptación de escritorio/móvil390 exclusivamente Víctor/Claude. Agentes sin login, credenciales, nuevos usuarios, permisos, bypass o descargas reales. No restaurar sobre producción, aplicar alias real, escribir ISP, modificar Azure/variables o repetir procesos de otras áreas.

Historial nuevo Production sólo después del SHA final/READY, por A4 solewriter con deduplicación y lectura real. No dar Action omitida por inserción; conservar IDs1376–1378 cerrados. El anexo propio [M7 · Copias y recuperación](M15-copias-y-vuelta-atras.md) se actualiza sin modificar el manual común de M7.
