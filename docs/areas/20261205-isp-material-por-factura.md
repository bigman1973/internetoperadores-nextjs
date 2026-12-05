# ISP · diagnóstico cerrado de material por factura

## Alcance y estado · 05/12/2026, orden 14:45 CET

Preparación exclusivamente STAGING sobre `021f2d94f5ae53f30bf59e7d92d602153ea28bc8`. La orden nueva permite reducir campos, `mostrar`, filtrar por una factura del manifiesto y probar páginas nuevas dentro de los quince objetivos. Sustituye para este diagnóstico la restricción anterior de sólo nueve páginas; no autoriza filtros globales ni facturas ajenas. **Production continúa detenida hasta un nuevo adelante.**

Se implementa primero la resolución de forma, no un adaptador de costes por conjetura. No se ha realizado build, commit, push, despliegue, lectura de credenciales ni ninguna petición real nueva. No hay cambios de VPS/nginx, configuración, variables, Prisma, scheduler, usuarios, sesiones, correo, Brevo, Azure o escrituras de BD/ISP. La ruta GET ya permitida sigue siendo `/api/facturas_avanzadas/` por el puente fijo y el Access existente.

## Evidencia que origina el cambio

El informe privado `20261205-material-shape-v3-key-budget-analysis.md` y el piloto seguro anterior acreditan nueve GET, 610 registros y quince matches exactos, pero ningún catálogo objetivo completo. Los quince alcanzaron 512 propiedades escalares propias y encontraron otra: `KEY_BUDGET` es un límite interno, **no prueba de ausencia de líneas upstream**. STRING ya era una hoja; no se enumeraban sus caracteres. No procede subir 512 a una constante arbitraria.

El PDF local `entrega/isp-api-vps-20261130/api-ispgestion-avanzada-20261130.pdf`, versión 2026-09, p.96, documenta el GET de lectura y los parámetros `mostrar`, `pagina`, `orden`, `campos_cabecera`, `campos_detalle`, `filtrar`, `valor_filtro` y `simbolo_filtro`. Anuncia un array bidimensional y posibles errores string, pero no acredita un wrapper concreto ni la eficacia/semántica real de cada filtro. Los nombres exactos `factura`, `fecha`, `base_imponible` y `base_imponible_operacion` constan en los recibos previos de los quince; la fecha observada es ISO de diez caracteres. No se habilitan aliases nuevos ni un extractor especulativo de arrays de arrays.

El CSV de detalle permanece literalmente:

```text
product_name,id_articulo,cantidad,precio_producto,total_linea,precio_costo,iva
```

## Operación nueva: un objetivo, ningún query arbitrario

`createIspAdvancedClient().readMaterialTarget()` admite sólo `{objetivo, variante, pagina?}`. `objetivo` es un ordinal entero 1–15 de un manifiesto SERVER fijado por la selección privada previamente acreditada. Ni números, IDs, filtros, campos, URL, método, cabeceras ni cliente del caller se incorporan a la consulta.

Orden fijo del manifiesto: `INST26/105`, `/40`, `/25`, `/114`, `/94`, `/128`, `/43`, `/127`, `/53`, `/126`, `/123`, `/129`, `/41`, `/1`, `/62`. El manifiesto almacena número, mes y pista de página originales; mantiene internamente una huella de `[número, fecha ISO, base en millonésimas]` para corroborar exactamente la misma identidad previa, sin clientes, fechas o importes en claro. Esa huella interna **no sale en respuestas ni logs** y no sustituye la autorización. No hay IDs upstream confirmados en ese manifiesto; por ello no se inventa un filtro de ID.

| Variante cerrada | Consulta GET generada internamente |
|---|---|
| `pagina-original` (defecto) | Mismo mes, página original y `mostrar=100`; mismo detalle de siete campos, sin cabecera explícita ni filtro nuevo. Selecciona sólo el objetivo en memoria antes de escanearlo. No permite `pagina` del caller. |
| `numero-minimo` | Mismo mes, `mostrar=1`, `pagina=0` por defecto o `1` explícita, `filtrar=factura`, `valor_filtro=<número del manifiesto>`, `simbolo_filtro==` (valor literal `=`), y `campos_cabecera=factura,fecha,base_imponible,base_imponible_operacion`. |
| `numero-cabecera` | Igual al filtro anterior, pero conserva la cabecera original sin `campos_cabecera` explícito. Permite contrastar si la reducción de cabecera influye en el resultado. |

`filtrar=factura` y `=` son un ensayo cerrado sustentado en el parámetro documentado y el nombre observado, **no una afirmación de eficacia ya comprobada**. El lector falla cerrado si el proveedor devuelve más filas que `mostrar`, ninguna coincidencia, duplicados, identidad distinta, fecha/base no inequívocas o envelope no acreditado. No publica las filas ajenas y no cambia automáticamente de filtro o página. Un fallo de filtro no equivale a ausencia upstream.

La nueva operación fuerza **cero retries**, incluso si el cliente general tiene dos configurados. Reutiliza el semáforo de máximo dos peticiones por proceso, timeout de 45 segundos, cola limitada, URL fija, GET, redirects rechazados, `credentials: omit`, Basic y CF Access de configuración SERVER existente. La lectura de cuerpo se hace por chunks UTF-8, con límite efectivo de 10.485.760 bytes tanto por `Content-Length` como por suma de chunks. Se añade el número real de bytes de entrada a la evidencia de esta operación, sin cambiar las respuestas anteriores.

## Escáner separado: clasificar escalares, expandir estructuras con límites

`inspectMaterialTargetShape()` es puro y no reemplaza el contrato V2 utilizado por el libro previo. Clasifica cada descriptor propio enumerable hasta terminar, sin consumir el antiguo presupuesto de 512 claves por hoja escalar. Los escalares no materiales no generan rutas ni hashes de nombre; sólo contadores. STRING es siempre hoja opaca, incluido texto Unicode o con apariencia JSON. No ejecuta getters ni `toJSON`.

Se mantienen explícitamente separados:

- `clasificacionCompleta`: se terminaron de clasificar los descendientes dentro del alcance declarado, sin límites/podas pendientes.
- `catalogoCompleto`: se pudo conservar el catálogo filtrado completo.
- `completo`: sólo verdadero si ambos lo son.

El catálogo conserva raíz, ARRAY/OBJECT y los siete campos materiales. Nombres desconocidos de rutas se representan con SHA-256 **del nombre**, nunca del valor. Las ramas sensibles se podan y dejan incompletitud explícita. Accessors, NON_JSON, ciclos, profundidad y todo corte también quedan explícitos; no hay falsa completitud por omitir ramas. Si sólo se agota el catálogo, la clasificación puede continuar hasta EOF y mostrar `clasificacionCompleta=true`, `catalogoCompleto=false`.

Límites del perfil por objetivo: profundidad 6, 2.000 estructuras expandidas, 256 entradas, 1.048.576 clasificaciones y deadline de 250 ms. Este techo de trabajo es defensa adicional al cuerpo HTTP de 10 MiB, no una ampliación ciega del presupuesto de claves de negocio; se cuentan todas las clasificaciones realizadas. Los contadores incluyen propiedades, elementos, hojas escalares y estructuras. El JSON de salida se mide en bytes UTF-8 con techo de 256 KiB; un exceso vacía el catálogo y marca `OUTPUT_LIMIT`. El deadline mide el escáner después del parseo JSON; no promete una cota de CPU/memoria del parseo y el transporte permanece acotado por bytes/timeout.

## Endpoint autenticado existente, sin sesiones

La conexión de servicio es:

```text
GET /api/cron/rentabilidad-daily?diagnostico=isp-avanzada&modo=material-objetivo&operacion=facturas_avanzadas&objetivo=1&variante=numero-minimo
```

Para página filtrada `1` se añade `&pagina=1`; no hay bucle de paginación oculto. No se acepta `periodo`, `campos`, filtros o números libres. Parámetros repetidos se rechazan. `objetivo`/`variante` se rechazan en los otros modos. El libro y sus presets anteriores no se amplían.

Se conservan el mismo Bearer existente, tenant BD staging corroborado por lectura, actor de sistema activo SUPER_ADMIN y guardas de entorno/configuración. No se acepta cookie, actuación ni impersonación y no se crean sesiones. La ruta no llama al cron de negocio al entrar en esta rama.

La respuesta de éxito es **sólo forma**: ordinal, variante/página, identidad verificada como booleano, bytes HTTP, catálogo de tipos/rutas saneadas, contadores e incompletitud. No devuelve `registros`, líneas con valores, conciliaciones monetarias, números/fechas/importes, clientes, muestras, `huellaPagina`, huellas de contenido ni la huella interna de identidad. Las claves permitidas como `product_name` pueden aparecer como nombres de campo, nunca sus valores.

## Pruebas locales ejecutadas

Comando de fixtures, sin credenciales ni red/BD real:

```bash
node_modules/.bin/tsx --test \
  tests/ISP/material-por-factura.test.ts \
  scripts/test-area1-isp-advanced.ts \
  scripts/test-isp-libro-inspeccion.ts \
  scripts/test-isp-material-shape.ts \
  scripts/test-isp-libro-ruta.ts \
  scripts/test-area1-isp-advanced-probe.ts \
  scripts/test-area1-isp-comparison.ts
```

Resultado: **429/429 entradas TAP correctas**, cero fallos. Las suites de aserciones agregadas mantienen además sus comprobaciones internas. Se verifica la invariancia literal desde `/** Decimal estricto,` hasta EOF del inspector respecto a HEAD; el parser y la proyección material existentes no cambian. La comprobación estricta aislada TypeScript ES2022 con `--noEmit --incremental false` pasa para los tres módulos y el test nuevo; `git diff --check` pasa. No se ha ejecutado build Next ni generación Prisma.

Cobertura nueva: 511/512/513/1.024/4.096/20.000 escalares con siete campos detrás del corte anterior; contadores exactos; quince slots en páginas de 100 sin inanición; STRING largo/Unicode/JSON opaco; límites reales de trabajo, estructura, catálogo, profundidad y salida; getters/toJSON/ciclos/sensibles; identidad sintética con decimal estricto y conflictos; queries fijos y rechazo de extras/SSRF; entorno/Bearer/sesiones; cero retries; 10 MiB exactos y +1 por length/chunks; salida segura. Un loader de test sustituye en memoria una sola huella por una identidad sintética para cubrir el flujo positivo completo cliente→endpoint; **no es opción del cliente runtime ni altera el manifiesto real**.

Logs privados de resultados, sin valores de negocio: `privado/20261205-isp-material-por-factura-all-tests.log` y `...-types.log`. La integridad de las quince entradas del manifiesto se cotejó localmente con la selección privada; coincidencia 15/15. No se usaron esas identidades para un ensayo de red.

## Plan operativo real para el padre — sólo después de READY nuevo

1. El padre integra sus cambios, revisa diff/tests, hace su build y obtiene un deployment **READY preview/staging del SHA nuevo exacto**. Comprobar alias/branch y que no sea Production. La autorización de credencial/ruta real la da el padre después de ese punto; esta preparación no la presupone.
2. Con el Bearer de servicio guardado en el acceso privado existente y sin cookies/sesiones, hacer **un solo GET** del ordinal 1 con `variante=numero-minimo`, página 0 implícita. No imprimir token, URL con valores upstream, respuesta raw ni valores de negocio; la respuesta nueva ya es sólo-forma. Verificar HTTP, `identidadVerificada=true`, bytes dentro de 10 MiB, ambos indicadores de completitud, motivos y rutas de los siete campos. Cero imports/recalcs/writes.
3. Si el filtro o la cabecera reducida no producen una identidad inequívoca, STOP para revisar el código seguro. El padre puede elegir explícitamente un ensayo acotado del **mismo ordinal** con `numero-cabecera`, o `pagina-original` para medir la raíz completa ya conocida. Página filtrada `1` sólo mediante petición explícita cuando haya evidencia de base de paginación; no son retries automáticos ni una exploración global. Cada llamada sigue a un único objetivo del manifiesto.
4. Sólo al acreditar el primer objetivo, completar los otros catorce con el preset que haya funcionado. Lote finito: una llamada por ordinal, máximo dos simultáneas, sin retries ni cambios automáticos de preset/página. Cada variante adicional se decide sobre el recibo anterior; no se programa nada unattended ni se amplía a otras facturas.
5. Cierre de forma: exigir quince identidades inequívocas y quince escaneos completos; si queda un corte, registrar sus contadores/motivos y no adaptar el parser. Recibos únicamente de tipos/contadores/ordinales, SHA/READY y GET efectivos. Incluso un escaneo completo no acredita ausencia upstream si queda forma no reconocida, serialización opaca o respuesta filtrada ineficaz.
6. Si aparece una ruta estructural nueva con los siete campos, el siguiente adaptador necesitará evidencia real inequívoca de ese shape. Este cambio **no convierte rutas hasheadas, campos planos o `iva` de cabecera en líneas de negocio**. La extracción/aplicación de valores de líneas no queda completada por un diagnóstico sólo-forma.

## Costes: estado honesto y condición de negocio

No se ha obtenido todavía un resultado real de la operación nueva ni acreditado `precio_costo` de las quince. Su ausencia continúa pendiente y no equivale a cero. El parser anterior distingue `ABSENT`, `null`, `EMPTY`, `DECLARED_ZERO` y `value`; un cero declarado no demuestra por sí solo coste real completo. No se supone coste unitario/de línea, no se multiplica por cantidad y no se infiere IVA. Compras como Amazon/Saltoki verifican o cubren material sin coste acreditado; nunca se suman de nuevo a la misma línea. Las entradas no inequívocas permanecen pendientes y ningún coste se aplica a BD con este diagnóstico.

La incorporación final al panel de líneas automáticas y costes requiere completar la evidencia de forma/semántica y validar el adaptador correspondiente. La superficie entregada aquí es una operación interna de servicio preparada para ser consumida sin sesiones web, no una afirmación de extracción completa o de disponibilidad final del material.
