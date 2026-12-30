# M2 · Recálculo nocturno del Dashboard en staging

## Alcance

Encargo Claude/Víctor del 29/12/2026, 09:20: reutilizar el mecanismo corto de Railway que M18 ya usa. WEB confirmó una función M2 independiente en el mismo proyecto y entorno de pruebas; no una cuenta, proyecto o base de datos nuevos. M18 conserva su función, horario, TEST/LIVE, M3 y correo. Producción y el nocturno de producción requieren un adelante posterior; PR102 y el historial801 están cerrados.

## Transporte y motor

La función Railway ejecuta una sola POST sin cuerpo a `https://staging.internetoperadores.com/api/cron/m2-dashboard-night`. El runner autónomo está en `scripts/m2-dashboard-night-railway.cjs`; es JavaScript sin dependencias apto para Source Code/Bun. No ejecuta SQL, Graph, sincronizaciones ni un servidor. No sigue redirecciones ni reintenta. El reloj del cliente no decide actor, fecha, operación, destino ni modo.

El handler exige URL y método exactos, entorno `preview` con rama `staging`, sandbox financiero, ventanas readonly cerradas, ausencia de cookies/cabeceras de actuación, cuerpo realmente vacío y Bearer técnico. A4 revisó la reutilización acotada de la credencial privada Stage existente, sin fallback a Production o `CRON_SECRET`. La credencial se configura exclusivamente como `M2_STAGING_CRON_SECRET` privada en la función; su valor nunca pertenece al repositorio, mensajes, logs o respuestas. No hace falta una variable nueva de Vercel.

Una vez autenticado llama al motor original `recalculateM2DashboardSummary(3, 'night', nowServidor, runId)`. El identificador estable es `railway_m2_staging_night_YYYY-MM-DD`, usando el día de Europe/Madrid. El motor mantiene la identidad real de DB y rol `io_staging_finanzas`, actor3 activo SUPER_ADMIN/owner vivo, lock no bloqueante, publicación por generación, readback y auditoría nativos. No se fabrica una sesión ni metadata de Vercel Schedules. Un recibo anterior del mismo día evita volver a calcular las fuentes; el wrapper no introduce otra tabla o deduplicador.

La respuesta incluye `version`, `operation`, `environment`, `runId` y el DTO técnico `state/counts/updatedAt/equivalence/elapsedMs`. Un resultado completo exige `ready`, actualización válida, equivalencia completa no vacía y las seis fuentes listas sin errores. `busy` devuelve409, `forbidden`403 y `pending` o un error no publicable503. No se reintenta ninguno.

Correctivo autorizado Claude/Víctor30/12: el motor ya captura los errores por fuente y guarda el paquete, incluidas las fuentes válidas, antes de la comprobación posterior y la auditoría. Sin modificar ese motor, el adaptador reconoce únicamente un parcial publicado y comprobado: `state:error`, hora válida, cobertura CRM completa, un resultado por fuente global y todas las comprobaciones válidas contabilizadas. Las diferencias deben coincidir exactamente con las fuentes que tienen errores. Sólo ese caso añade `completion:partial` y `warningSources` y devuelveHTTP200; el runner verifica el mismo contrato y termina con código0, **completado con aviso**, manteniendo `state:error` y la equivalencia parcial. No presenta Margen como disponible ni35/42 como42/42. Los errores de transporte, autorización, generación, publicación, lectura posterior o auditoría sin esa prueba siguen fallando.

El aviso queda explícito en la respuesta y el único log técnico Railway mediante `completion:partial` y `warningSources`, sin mensajes o payloads privados. El recibo nativo conserva el error original y sus cifras; no se altera la auditoría para aparentar un verde. Una prueba manual posterior a la nocturna del mismo día puede devolver ese recibo existente y su hora anterior: una llamada manual no acredita un segundo cálculo fresco ni autoriza cambiar el identificador diario.

## Configuración Railway

- Proyecto existente: `f752149b-1951-4fca-9c88-2a3e48f7a58f`.
- Entorno existente: `staging-m18`, ID `4bd2e2a7-cb20-49a9-81fb-f7ec7c656c27`.
- Única función M2: `m2-dashboard-night-staging`, Bun nativo, sin dominio ni volumen.
- Cron: `45 2 * * *`, **02:45 UTC**; 03:45 en invierno y04:45 en verano en Madrid.
- Política de reinicio `NEVER`, una réplica, una invocación por noche.
- `maxDuration` servidor300s; plazo total del runner315s; respuesta JSON limitada a32KiB. El runner comprueba las variables nativas de proyecto, entorno y servicio antes de hacer red.

M18 es owner del canal Railway existente. Configurar o probar sólo tras revisión del recorte, pruebas/build propios, PR con CI verde e identificación del SHA final READY de staging. No modificar variables o servicios de producción ni la función M18. El Preview de la rama de trabajo queda inhibido porque su aislamiento no está acreditado; las pruebas de proveedor usan el staging canónico después de integrar.

## Evidencias separadas y límites

Un despliegue configurado no demuestra una ejecución. Un RunNow real prueba la llamada y su resultado, pero no demuestra el arranque nocturno automático. Cada uno necesita su recibo del proveedor y se comunica por separado; no presentar este documento como recibo de ninguno.

La publicación del resumen y su auditoría son transacciones separadas del motor existente. Un crash entre ambas no demuestra exactly-once ni rollback. Un timeout HTTP tampoco cancela ni acredita el cierre de SQL/CPU. Un resultado incierto se conserva sin reintentar por inercia. Las fuentes nativas pendientes o fallidas se notifican como tales; no se inventan cantidades ni se da una equivalencia parcial por global.

Railway usa UTC y puede arrancar con minutos de retraso; no se promete precisión al minuto. El coste de centésimas es una estimación de cómputo, no una factura medida ni un precio fijo. Depende de duración/recursos reales; plan, egreso y ejecución Vercel son conceptos separados. No extrapolar automáticamente la estimación de M18 al recálculo M2.

Referencias oficiales consultadas el29/12/2026: [Railway Cron Jobs](https://docs.railway.com/guides/cron-jobs) y [precios](https://railway.com/pricing). No hay cambio en los siete crons Vercel existentes ni en el diseño Vercel Schedules no instalado.
