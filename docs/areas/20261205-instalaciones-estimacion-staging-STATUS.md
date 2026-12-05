# STATUS · estimación de instalaciones · Stage · 05/12/2026

## Alcance y autoridad

Implementación local en `staging`, base `aab187c21e9e578f634caf8bdd9555a0659157e8`. No publicada ni activada por este agente. Sin conexiones, cambios en BD, usuarios/sesiones, ISP, red, configuración remota, commits, push, builds ni Prisma generate. La candidata `/release-resumen-20261205` y la proyección/cache Production no se han editado.

La orden inicial de 17:43 dejó el porcentaje pendiente. La orden posterior comunicada por el padre de **Víctor, 05/12/2026 17:45:23 CET**, confirma **8 % de margen / 92 % de coste**, para `INSTALACIONES_DRAXTON` y `INSTALACIONES_RESTO`, con vigencia **2026-01**. Se conserva como propuesta explícita con procedencia en el núcleo y en el botón «Cargar propuesta autorizada 8 % · enero 2026 (sin guardar)». **No es un default activo ni una versión ya insertada.** Sin versión guardada ambos porcentajes siguen `null`/pendiente; 0 % sólo es válido si el owner lo introduce y guarda expresamente.

## Diseño

Se reutiliza `rentabilidad_versiones`, `kind=reference`, clave `installation-estimates:config:v1`, independiente de los parámetros privados de Personal. Esto evita retrotraer pesos/sueldos a enero al activar instalaciones. No hace falta migración. Ese ledger ya está cubierto por uno de los 19 triggers Stage de la migración inmutable `20261205_143000_area3_rentabilidad_fast_summary`; no se ha cambiado esa migración ni el conjunto de dependencias. Las decisiones manuales siguen en sus claves `inst-material:factura:*` del mismo ledger.

La edición está en **Reglas de imputación → Instalaciones · margen estimado**. La API separada `/api/admin/rentabilidad/imputaciones/instalaciones` exige Stage, sesión nativa SUPER_ADMIN viva, owner configurado y no «Actuar como». Rechaza cabeceras de identidad/actuación, DTO extra y origen ajeno. El store vuelve a verificar DB/rol Stage y actor vivo antes de operar. Nunca crea un actor o sesión.

Simular usa el lector canónico nativo con la versión candidata, en READ ONLY y sin persistir los bloques. Guardar requiere el mismo token HMAC, actor, mes, configuración y head; vuelve a calcular bajo el advisory lock existente `rentabilidad:writer:v1` y Serializable, comprobando el modo **real** de transacción `off` para la confirmación. No falsifica metadatos READ ONLY. Sólo inserta una referencia append-only con actor real, fecha de BD, procedencia, configuración y simulación. Un head/fuente/plan cambiado exige nueva simulación; no hay retry automático ni replay que cree otro insert. La simulación emplea un marcador no persistido para su fecha; el orden de versión resuelve los empates de vigencia. El historial real usa `created_at` de BD.

## Cálculo y parciales

Para una venta elegible positiva y acreditada:

`coste = coste_manual_validado + HALF_UP((BASE_venta − BASE_venta_cubierta) × (1 − margen))`

El redondeo es por factura, en céntimos enteros; YTD suma los resultados mensuales ya redondeados. No recalcula un 92 % global del acumulado. La base del porcentaje consolidado es `marginIncome`, no todo ingreso del libro.

El plan manual tiene un campo opcional nuevo, independiente de `materialComplete`:

```json
{
  "saleCostCoverage": {
    "coveredBaseCents": 40000,
    "evidence": "Líneas/unidades o hito de venta, BASE documentada y todos los costes de esa parte revisados por Víctor",
    "scope": "ALL_COSTS_OF_SALE_SLICE"
  }
}
```

El owner acredita la **BASE de venta** cubierta y que el plan representa **todos los costes de esa parte**, no sólo el material. El validador exige BASE positiva no superior a la factura, al menos una compra asignada, evidencia explícita y todas las guardas anteriores: fingerprints de venta/compras, grafo global, reservas, calidad, fecha y CAS. La evidencia entra en el token de simulación, el hash de decisión, historial, UI de revisión y confirmación. No se genera desde importe de compra, porcentaje de compra ni precio de venta usado como coste.

Ejemplo sintético: venta BASE 100 €, compra manual 15 €, BASE cubierta documentada 40 €. Coste = 15 € + 92 % × 60 € = **70,20 €**. Si se acredita BASE cubierta 100 €, coste = **15 €**, etiqueta `MANUAL (Víctor)`, estimación adicional cero. Si no hay compras, coste estimado 92 € y etiqueta `ESTIMADO (margen 8 %)`. Si hay compra parcial pero no BASE de venta acreditada, coste completo/margen de esa venta quedan **null/PENDIENTE**; el fragmento manual se conserva separado.

**No se reinterpreta `materialComplete=true` como cobertura del 100 % del trabajo.** Ese campo sigue siendo la declaración previa de material. Tampoco se utiliza `coveragePct` técnico del matcher como BASE económica de venta. Las propuestas automáticas nunca se consolidan como compras guardadas.

## Consolidado y resumen rápido

El lector nativo obtiene la regla vigente de cada mes y las decisiones material validadas. Cada documento tiene un único coste: manual para su parte, estimación para el resto. Los subgrupos y bloque suman exclusivamente documentos elegibles; los ingresos de ventas pendientes conservan ingreso/peso pero se excluyen mediante `excludedMarginIncome`. Las instalaciones elegibles entran en el margen consolidado una sola vez; la bolsa pública de personal se descuenta una sola vez, sin publicar costes individuales.

`readStagingBusinessBlocks` y `prepareFastSummaryYear` comparten `readBusinessBlocksSource`, por lo que la proyección rápida copia las mismas cifras y etiquetas. Las nuevas escrituras usan el ledger ya revisionado: invalidan la cache Stage existente sin modificar su migración. Tras guardar se debe preparar/publicar de nuevo la cache por el flujo nativo. No se modifica `fast-summary-projection.ts`, `public-summary-cache.ts`, la cache Production ni MAYORISTA/licencias.

## Bloqueantes y límites conservados

- Las vinculaciones nativas de compras antiguas contienen porcentaje de **compra**, no BASE cubierta de **venta**. Si existen vínculos nativos en una instalación, el nuevo coste queda pendiente hasta disponer de un contrato de cobertura compatible; no se añade 92 % encima ni se presume 100 % manual. El panel de material bloquea correctamente compras reservadas por esas rutas, por lo que no debe duplicarse una vinculación existente para sortear el bloqueo.
- El editor manual de material conserva su alcance vigente: 15 INST positivas mayores de 2026. El núcleo y lector admiten decisiones válidas fuera del piloto; la UI de asignación no se amplía silenciosamente a todas las instalaciones/proyectos.
- En los datos capturados la mayoría de detalles nativos no tienen BASE/qty acreditable de venta. La nueva evidencia es una declaración documentada del owner, no una deducción automática ni una corrección del FK histórico Stage/Production. Si Víctor no puede acreditar esa parte, sigue pendiente.
- Abonos, BASE no positiva o identidad/fuente/grafo inválidos no se estiman por porcentaje: quedan pendientes. La nueva regla no decide cómo costear abonos o hitos ambiguos.
- Un subtotal numérico elegible no es coste completo del bloque ni cierre económico si quedan ventas excluidas. Se conservan `costCoverageComplete=false`, etiquetas de subtotal y bases de margen separadas.
- Material ISP real, ausencia/semántica de `precio_costo`, propuestas y su historial permanecen intactos. El overlay material previo sigue siendo no aditivo y no certifica margen de empresa.

## Validación ejecutada offline

Comando focalizado:

```sh
INSTALLATION_ESTIMATE_REAL_CORPUS=/home/ubuntu/rentabilidad-20261124/privado/20261205-material-propuestas-source-ro.json \
  pnpm exec tsx --test \
  scripts/test-instalaciones-estimacion*.ts* \
  scripts/test-instalaciones-material-{core,store,api,ui,bloques,propuestas}.ts* \
  scripts/test-rentabilidad-{bloques-reader,bloques-instalaciones-subgrupos,bloques-public-year,bloques-provisional,fast-summary,imputaciones-integration}.ts* \
  lib/rentabilidad/imputaciones*.test.ts
```

Resultado histórico de esa ejecución: **221 tests TAP, 220 PASS, 0 FAIL, 1 SKIP**. El skip preexistente es `all 12 selected periods and YTD copied exactly from private real corpus` en `scripts/test-rentabilidad-fast-summary.tsx`: su condición es `skip: !process.env.RENTABILIDAD_PERF_CORPUS`, ausente en ese comando. No se debe atribuir a `RENTABILIDAD_ACCEPTED_CORPUS`: ese segundo archivo se lee dentro del test si se ejecuta, pero no determina el skip. Para ejecutar esa paridad se necesitan ambos archivos ya capturados. Además, el store de material ejecuta **24 comprobaciones internas** offline y la API previa sus grupos propios. No se presentan esos grupos como nuevas consultas reales.

`pnpm exec tsc -p tsconfig.instalaciones-estimacion.json` pasa sin errores. `git diff --check` limpio. No build ni Prisma generate.

Las pruebas nuevas ejercitan core, store real con doubles de transacción, ruta real, UI real con hooks/SSR, lector canónico completo con tablas sintéticas, fuente manual obsoleta, parcial sin cobertura, manual total, CAS, origen, owner, no actuación, nulls y paridad de cifras nativo/rápido. El test real offline usa las **4.315 ventas del corpus ya capturado**, sin conexiones; es un escenario explícito sin el grafo nativo completo de links/sociedades/proyectos, por tanto **no acredita el estado económico actual de Stage**.

## Pendiente del padre

Revisión del diff, build aislado/commit autorizados por el padre y publicación sólo Stage. Con la sesión nativa existente de Víctor: abrir Reglas, cargar la propuesta 8 %/8 % desde enero 2026, Simular, revisar ambos subgrupos y excluidos, Guardar versión, comprobar historial y head, regenerar la cache Stage por el flujo nativo y contrastar doce meses/YTD. No repetir seed si el historial ya contiene esa autorización. Ante 409, recargar y simular de nuevo. Ningún cambio financiero pertenece al PR Production de rendimiento.

## Corrección acotada tras build v8 · 05/12/2026 18:26 CET

La evidencia previa del padre `20261205-resumen-material-stage-build-v8.{json,log}` corresponde al HEAD `761d2f30a0c46f1c4eae54b11af2aac5d5e8bfc9`: **STOP en inventario**, por ausencia de `/api/admin/rentabilidad/imputaciones/instalaciones` en el registro. El Prisma generate aislado sí terminó antes del inventario; **no se llegó a `next build`**, `buildExit=1`, `testsExit=null` y `pushed=false`. No es un build válido ni una publicación. Esta corrección no ha ejecutado ni repetido build o Prisma generate.

Sólo se añade esa ruta al registro canónico bajo `admin.rentabilidad`, sin descriptor baseline, Stage-only, copiando exactamente el contrato de la ruta padre: V/E/C, límite 65536, GET V, POST V/E y `GUARDAR` añade C. No se cambian roles, consentimientos, middleware, auth ni guardas de handler/store. La regresión de ruta ejecuta la auth real con doubles offline: owner nativo SUPER_ADMIN activo permitido; inactivo, rol revocado, usuario ausente, no owner, no sesión y «Actuar como» rechazados.

En el panel, «Desmarcar todas las asignaciones» vacía también `coveredSaleBase` y `saleCoverageEvidence`, además de `allocations=[]` y `materialComplete=false`. La regresión con hooks/click del componente real carga cobertura histórica, verifica ambos inputs vacíos, conserva historial, exige motivo y simula el borrador vacío sin `saleCostCoverage`, manteniendo versión/hash, validación de cobertura y confirmación nativas. No guarda automáticamente ni activa estimación.

Validación de esta corrección, separada de los 221 tests históricos:

```sh
pnpm test:area4:inventory
pnpm exec tsx --test scripts/test-area4-registry-unified.ts
INSTALLATION_ESTIMATE_REAL_CORPUS=/home/ubuntu/rentabilidad-20261124/privado/20261205-material-propuestas-source-ro.json \
  pnpm exec tsx --test scripts/test-instalaciones-estimacion*.ts* scripts/test-instalaciones-material-ui.tsx
pnpm exec tsc -p tsconfig.instalaciones-estimacion.json
git diff --check
```

Resultados: inventario **10/10 PASS**; registro unificado **19/19 PASS**; estimación y material UI **36/36 PASS**. Total **65 tests TAP, 65 PASS, 0 FAIL, 0 SKIP**; TypeScript focalizado y diff-check PASS. Sólo corpus local ya capturado y doubles sintéticos: cero red, BD real, ISP o usuarios/sesiones. HEAD sigue `761d2f30`; cambios Stage sin commit/push/build. Candidata Production intacta. **La propuesta 8 % sigue sin activar.** El padre realizará commit y build v9; los scripts privados de activación deberán resellarse al HEAD posterior por separado, no se han editado ni ejecutado aquí.
