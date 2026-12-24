# M3 · Estado del panel y avisos del día

## Alcance

Nueva pantalla de consulta en `/admin/estado-panel`, dentro de Herramientas. La API es exclusivamente GET en `/api/admin/estado-panel`. Ambas superficies están cerradas fuera de `preview` de la rama `staging`.

La guardia reutiliza el propietario Superadmin vivo de Sistemas. Deniega sesiones inactivas, identidades distintas, Actuar como y vistas de otras personas. No crea usuarios, permisos ni consentimientos. El registro utiliza el área `admin.sistemas.estado_panel`, protegida por el prefijo de propietario que ya existe.

La pantalla no inicia sincronizaciones, no prueba conexiones externas, no cambia documentos y no envía correos. Los avisos se calculan al consultar los datos guardados. No se añade ningún cron ni servicio de avisos.

El resumen se incorpora a los bloques «Necesita tu decisión» y «Avisos» del Dashboard de Dirección. Su lectura se difiere a un GET posterior al primer render; no añade consultas financieras bloqueantes al SSR del Dashboard. El endpoint vuelve a comprobar al propietario vivo. Las vistas por rol o persona conservan la protección del Dashboard existente.

## Fuentes de los procesos

| Proceso | Fuente consultada | Límite real |
| --- | --- | --- |
| Lectura ISP independiente | No hay registro global de ejecución | Ámbar «Sin datos», sin fecha ni contador inventados. |
| Importación diaria ISP | `rentabilidad_ejecuciones`, proceso `ISP_DAILY` | Último resultado registrado. No es `finance-sync-daily`. |
| Lector de confirming | No hay registro completo de ejecución | Los documentos existentes no prueban cuándo se ejecutó el lector. |
| Sincronización de nóminas | No hay recibo global persistido | No se consultan documentos ni importes personales para inferir una ejecución. |
| Lector de facturas OneDrive | `finance_sync_jobs_p2`, fuente `ONEDRIVE` | Última ejecución que llegó a empezar. Una petición sin iniciar no oculta su resultado. |
| Cierre de mes | `rentabilidad_ejecuciones`, proceso `MONTHLY_CLOSE` | Cierre de Rentabilidad. No es el cierre manual de gastos de personal. |

La última ejecución se elige sin filtrar por éxito. Una ejecución correcta antigua mantiene su resultado, pero pierde el verde. Los procesos diarios tienen seis horas de tolerancia sobre su ventana diaria: más de treinta horas da ámbar; más de cincuenta y cuatro, rojo. El cierre comprueba el mes exigible desde el día 5 de Madrid.

Los fallos de consulta se distinguen de los fallos de ejecución. Los errores visibles se traducen mediante un diccionario cerrado; no se exponen mensajes de conexión, trazas ni secretos.

## Avisos de negocio

| Aviso | Criterio | Información pendiente |
| --- | --- | --- |
| Proveedor recurrente sin factura del mes | Facturas positivas validadas de los dos meses anteriores, agrupadas por CIF normalizado, sin factura validada del mes actual | Es una inferencia. No acredita periodicidad pactada, deuda ni integridad de la importación. |
| Facturado a otro cliente | La pantalla muestra «Sin datos fiables» | Falta un vínculo general comprobable factura–contrato–cliente. No se comparan nombres ni se aproximan titulares. |
| Cobro esperado no llegado | Vencimiento explícito pasado, cobertura bancaria hasta hoy y saldo pendiente del lector nativo de Conciliar | Sin cobertura completa o atribución bancaria vigente, el total queda desconocido. |
| Recibo devuelto | Devolución documental negativa vigente y saldo abierto del cálculo nativo | Respeta recobros y reversiones. Los registros antiguos sin atribución actual impiden afirmar un total completo. |
| Liquidación de confirming pendiente | Última versión documental sin comprobante confirmado vigente, o documento que requiere revisión | Se alerta de revisión documental. No se infiere deuda ni cobro desde una fecha vacía. |

Se reutilizan las guardias nativas de Finanzas y Conciliar. Los cálculos no utilizan el importe cobrado editable como autoridad. Las fuentes se leen en transacciones de consulta con instantánea estable. No se llama a ISP, Graph ni a ejecutores de procesos.

Cada fuente falla de forma independiente. Una lista incompleta no se cuenta como población completa. El detalle muestra hasta veinte casos y avisa cuando está resumido. Los casos comprobados con total desconocido se conservan; el resumen usa un mínimo «≥ N» en lugar de ocultarlos bajo un cero.

Cada lectura tiene un plazo de respuesta de ocho segundos; las transacciones de avisos tienen un límite de seis segundos y medio. El Dashboard conserva su contenido si el monitor falla o tarda demasiado. Estos límites no equivalen a cancelar físicamente toda consulta SQL: Prisma 5 no ofrece AbortSignal para estas consultas.

## Verificación

Las pruebas M3 son sintéticas y offline: 71 pruebas correctas, sin omisiones, repetidas a las 17:10 del 24/12/2026. Cubren autorización anterior a la lectura, exclusividad de staging, página, API y montaje del Dashboard reales con sus entradas/salidas nativas sustituidas, API GET, errores sin filtraciones, calendarios de Madrid, ceros reales frente a desconocidos, fuentes parciales, pagos y devoluciones, versiones de confirming y protección de las previsualizaciones. Las 12 pruebas del inventario y las 57 pruebas existentes del Dashboard también han pasado.

La prueba visual local usa datos sintéticos identificados en las capturas. Comprueba escritorio de 1440 px y móvil de 390 px, sin desbordamiento horizontal y con enlaces de al menos 44 px. No constituye una aceptación de datos reales ni una prueba de Safari en iPhone.

La comprobación global TypeScript terminó a las 16:56 con 120 incidencias fuera de M3, incluida una del validador generado por Next, y ningún diagnóstico en los archivos M3 existentes en ese momento. No es un PASS global. El `pnpm build` completo de la preparación sobre 20ec terminó correctamente a las 17:00 con una base PostgreSQL local vacía; no es el build final de publicación.

En esa preparación anterior sobre 20ec, las adaptaciones de menú aprobadas por Área 4 pasaron a las 17:10: 44 pruebas de menú y registro. A las 17:11 pasaron ambas matrices completas de montaje y SSR, con 699 casos cada una: 695 anteriores y cuatro M3. Esos resultados no se trasladan automáticamente a otra base.

A las 18:11 se aplicó localmente el parche exacto de siete archivos compartidos sobre a971, después de revisión literal de Área 4 y autorización de la integradora. Conserva M5, M6 y M4. A las 18:12 pasaron 71/71 pruebas M3, 12/12 de inventario y 46/46 de menú y registro unificado, sin omisiones. No se repitieron las pruebas del núcleo del Dashboard que no cambiaron.

La medición de a971 antes de añadir M3 ya suma 703 casos frente a una expectativa heredada de 695 en los tests de montaje y SSR. La ejecución integrada recorrió la matriz de montaje y comprobó los cuatro casos M3 por separado; después falló al exigir 695 a los otros 703 casos. El cuerpo del test SSR quedó bloqueado por ese import de montaje: no se comunica un PASS SSR ni una matriz global de 699. M3 no corrige esas expectativas ajenas.

La preparación final incorpora la corrección M4 publicada en 01ab, conservando íntegros su alias financiero, M6 y los centrales revisados sobre a971. No cambian los literales M3 ni sus pruebas verdes por esa actualización. La publicación exige `pnpm build` sobre el candidato exacto, con la documentación ya estable y el mismo árbol antes y después, y apertura expresa del turno por la integradora. El build anterior sobre 20ec no sustituye esa comprobación.

También se conservan incidencias ajenas anteriores a M3, como el import no contemplado de M365 en un arnés de guardias y las congelaciones históricas ya desajustadas. No se han corregido ni se comunica una regresión global correcta. Las evidencias del despliegue exacto, del historial y de la visita real a staging se registran tras comprobarlas; no se deducen de pruebas sintéticas ni del build local.

## Qué comprobar en staging

1. Con Víctor, abrir Herramientas → Estado del panel. Revisar las seis tarjetas y que «Sin datos» no se pinte de verde.
2. Contrastar los resultados registrados de ISP diario, OneDrive y cierre con sus apartados de origen. Una ejecución antigua correcta debe mostrar aviso de retraso.
3. Abrir los cinco grupos de avisos. Las fuentes incompletas deben explicar qué información falta. No debe aparecer un cero como total comprobado en esos grupos.
4. Volver al Dashboard de Dirección. El resumen aparece sin bloquear la carga inicial. Las detecciones que necesitan decisión van al bloque correspondiente; el resto y las fuentes sin comprobar, a Avisos.
5. Comprobar una vista por rol y una vista por persona: no deben mostrar el resumen privado de Víctor. La API directa debe seguir denegando al usuario que no sea el propietario vivo.
6. Actualizar la vista. No debe ejecutarse ninguna sincronización ni enviarse un correo.

## Retirada

El módulo se retira eliminando sus dos entradas de registro y el punto de montaje del Dashboard, junto con sus archivos aislados. No requiere revertir datos de negocio ni cambios de esquema: M3 no los modifica. No se debe revertir la rama completa ni sobrescribir los desarrollos de otras tareas.
