# ISP · descubrimiento efectivo de material por objetivo

## Base y alcance

Parche contra HEAD `5e8eb57eae07fc622b14bb4c3d5d8348c48fb4b1`, preparado en copia privada creada mediante `git archive HEAD`. No se ha editado repo/build/release, ejecutado build/commit/push/deploy, leído credenciales, llamado a ISP/Vercel/BD ni realizado escrituras. El padre integra y ejecuta el runtime en Stage. Producción requiere un nuevo adelante. No cambios de nginx, usuarios, sesiones, correo, Azure, Brevo ni modelo monetario.

El piloto original ya terminó: 15/15 objetivos con identidad verificada y escaneo completo, todos con 598 propiedades escalares, una estructura y cero arrays; seis campos materiales ausentes e `iva` string. No es el corte de 512 ni evidencia de heterogeneidad. No se propone repetir el diagnóstico viejo ni repetir el lote de quince para obtener el mismo resultado. El nuevo modo recoge información que el viejo omitía.

## Hallazgo concreto en código/documentación

`readMaterialTarget()` perdía la evidencia de respuesta en sus fallos: parseo, envelope, límite de filas, número e identidad terminaban en `ISP_ADVANCED_RESPONSE_INVALID` sin `responseEvidence`. `readBookPage()` sí adjuntaba ese saneador. Esto explica **por qué el recibo anterior no revela la causa**, no la causa upstream de cada fallo. Ahora el lector de objetivo reutiliza el saneador y añade fase y flags, sin raw.

El PDF local `entrega/isp-api-vps-20261130/api-ispgestion-avanzada-20261130.pdf`, p.96–97, documenta el GET de facturas avanzadas y nombres de los parámetros, pero no el encoding de proyecciones/filtros, joins ni un identificador de factura. El ejemplo usa `pagina=1`, pero no basta para fijar universalmente su base. Los siete campos de p.105–106 pertenecen al endpoint **de escritura** crear factura: no acreditan automáticamente la estructura ni semántica del GET. No hay solución concreta adicional de encoding en las referencias de código/documentación revisadas. No se llama al endpoint de creación.

## Endpoint Bearer existente: primer diagnóstico más informativo

Tras integrar en el Stage nuevo exacto y READY, el primer GET útil es **uno** para el ordinal 1, misma página original, pero modo nuevo:

```text
GET /api/cron/rentabilidad-daily?diagnostico=isp-avanzada&modo=material-descubrimiento&operacion=facturas_avanzadas&objetivo=1&variante=pagina-original
Authorization: Bearer <Bearer de servicio existente, sólo en servidor>
```

No hace falta una aprobación adicional ficticia para estos valores ya autorizados. Se mantienen las guardas Stage/Bearer/tenant/actor de la ruta vigente; sin cookie ni sesión/actuación. El padre usa su acceso privado al Bearer **sin extraer credenciales ISP de Vercel**. No incluir tokens en URL, terminal, logs o informe. Si el padre dispone de variables de servicio ya cargadas en su entorno seguro, el equivalente acotado es:

```bash
# Sólo ejecutar el padre; este documento NO se ha ejecutado.
# STAGE_URL es la URL READY nueva verificada; el Bearer existente ya está cargado.
# No usar set -x, -v, retries, cookies ni exportar/leer credenciales ISP.
printf 'Authorization: Bearer %s\n' "$RENTABILIDAD_STAGING_CRON_SECRET" |
  curl --silent --show-error --fail-with-body --max-time 55 --max-redirs 0 \
    --header @- --header 'Accept: application/json' \
    "$STAGE_URL/api/cron/rentabilidad-daily?diagnostico=isp-avanzada&modo=material-descubrimiento&operacion=facturas_avanzadas&objetivo=1&variante=pagina-original" \
    > /ruta/privada/material-discovery-o1.json
```

La lectura upstream sigue siendo un GET de 45s, 10MiB efectivos por streaming, concurrencia máxima 2 por proceso, cero retries. El `--max-time 55` del consumidor deja margen a las guardas del endpoint y no amplía el timeout ISP. `--fail-with-body` puede devolver exit 22 conservando el recibo seguro 502; revisarlo sin lanzar un retry automático.

El nuevo modo selecciona y valida **una sola fila** antes de inspeccionarla. No devuelve las otras filas leídas de la página, ni ejecuta `inspectMaterialTargetShape()`, ni hashes de filas/valores/identidad. Muestra:

- `descubrimiento.campos`: catálogo de rutas con nombres técnicos ordinarios identificadores (`^[A-Za-z_][A-Za-z0-9_]{0,79}$`), tipos y ocurrencias. Incluye escalares, no sólo contenedores o los siete campos. Excluye nombres sensibles de secretos, PII, bancos, contactos y sus descendientes. Nombres no identificadores se hashean por **nombre**, no por contenido, y no se inspeccionan sus ramas. Nombres técnicos útiles como `numero_operacion`, `serie_facturacion`, `detalle_serializado`, `impuesto_repercutido`, `product_name` permanecen legibles. Se conservan excepciones técnicas exactas como `nombre_articulo` y `bonificacion` para evitar falsos positivos por subcadenas.
- `stringsCandidatos`: sólo candidatos JSON/JSON entrecomillado, HTML/XML o PHP serialized en campos no sensibles, con ruta segura, formato, estado, bytes, tipos, nombres saneados, conteos y tokens de los siete nombres materiales. Nunca texto, atributos, valores ni payload raw.
- JSON: parseo estricto y máximo una capa extra de string JSON; sin JSON5/eval. El JSON interno no amplía el extractor HTTP ni se convierte en líneas autorizadas automáticamente.
- HTML/XML: tokenización limitada a etiquetas fijas y presencia de nombres materiales. No DOM, entidades, URLs, atributos, scripts ni ejecución. `TOKENIZED_NOT_PARSED` no acredita líneas por sí solo.
- PHP: validador léxico de arrays/escalares y longitudes UTF-8. Sin `unserialize`, clases, objetos, referencias ni código. Objetos/referencias quedan `INVALID_OR_UNSUPPORTED`; no se intenta reconstruirlos.
- `objetosCandidatosLinea`: sólo patrón estructural de al menos dos de los seis campos distintos de IVA. No es aún un extractor ni prueba de coste unitario/de línea.
- `filtro`: tipos de `numero_operacion`/`serie_facturacion` y booleano de si `serie + '/' + numero` coincide con `factura`, sin devolver componentes. Nunca usa `id` de cliente como ID de factura.

Límites locales explícitos: profundidad 6; 25.000 operaciones de trabajo, 4.096 entradas de campo, 32 strings candidatas; 256KiB por string, 1MiB acumulado de strings analizados, 250ms de diagnóstico, 512KiB de salida. Cortes dejan `completo=false` y motivos. `completo` significa completitud del alcance seguro declarado, **no** ausencia upstream ni cobertura de ramas sensibles/valores opacos. El parser JSON del cuerpo HTTP continúa limitado por 10MiB y no se promete que el deadline local interrumpa un `JSON.parse` sincrónico en curso.

## Fallos filtrados: ahora sí informativos

Si el padre decide repetir **una sola variante fallida** para conocer su causa, usar el mismo modo nuevo con `variante=numero-minimo` (página 0 implícita) o `numero-cabecera`; `pagina=1` sólo explícitamente. El 502 incluye `evidenciaRespuesta` en la ruta ya existente:

- `jsonKind`, `jsonRecords`, `contentType`, `http`, `characters`, claves superiores saneadas y flags de autenticación.
- `errorFlags`: sólo booleanos `emptyResult`, `sqlError`, `unknownColumn`, `querySyntax`, `projectionMention`; ni SQL, ni nombres de columna del error, ni mensajes raw. Se detectan también en HTML formateado y JSON-string.
- `materialTarget.phase`: `CONTENT_TYPE`, `JSON_PARSE`, `EXTRACT`, `ROW_LIMIT`, `NUMBER_MATCH` o `IDENTITY_MATCH`.
- `extractedRows`, `numberMatches`, `uniqueNumberMatch`, `rowLimitSatisfied`, `identityChecked`, `identityMatch`, bytes HTTP. `null` distingue **no comprobado** de `false`. Sólo conteos/flags: no número de factura, fecha, base o identidad hash.

Un string de error SQL queda `jsonKind=STRING`, fase `EXTRACT`; un aviso HTML de vacío queda `INVALID`, fase `JSON_PARSE`, con `emptyResult=true`; un filtro ignorado que trae más de una fila queda `ROW_LIMIT`; un array sin coincidencia queda `NUMBER_MATCH`; una fila con el número correcto pero fecha/base incompatibles queda `IDENTITY_MATCH`. Estos ejemplos son fixtures sintéticas, no resultados reales del proveedor.

## Tres presets cerrados para ensayo explícito, no búsqueda automática

Todos son del mismo ordinal/mes/página originales acreditados, `mostrar=100`, `orden=ASC`, sin filtro nuevo, sin `pagina` del caller. Nunca se ejecutan en cascada ni se cambian por fallo:

| Variante | Cambia frente a página original |
|---|---|
| `pagina-minima` | CSV de los siete campos en `campos_detalle`; añade `campos_cabecera=factura,fecha,base_imponible,base_imponible_operacion`. Aísla el efecto de reducir cabecera sin mezclarlo con filtro fallido. |
| `pagina-json` | `campos_detalle=["product_name",...]` y `campos_cabecera=["factura","fecha","base_imponible","base_imponible_operacion"]`, ambos strings JSON de listas literales. |
| `pagina-array` | Repite `campos_detalle[]=<cada uno de los siete literales>` y `campos_cabecera[]=<cada uno de los cuatro literales>`. Forma PHP array explícita. |

Los dos últimos son hipótesis de encoding acotadas, **no respaldadas por el tipo string de la documentación ni acreditadas en runtime**. No incluyen `*`, nombres SQL, expresiones, métodos nuevos, filtros abiertos o IDs inventados. Es posible que el upstream/nginx los rechace; eso es evidencia, no motivo para tocar nginx. El modo anterior `material-objetivo` no los acepta: sólo se exponen en `material-descubrimiento` y al cliente server cerrado.

## Árbol corto de decisión para el padre

1. Un GET de descubrimiento original del ordinal 1. Revisar catálogo técnico legible y strings candidatas. No repetir el lote de quince sólo para obtener esos mismos 598 escalares.
2. Si aparece un string JSON/PHP con forma de líneas, conservar su ruta/nombres/tipos/conteos; implementar el extractor para esa forma en el siguiente cambio y obtener valores de líneas/coste autorizados, con la misma selección e identidad. No hace falta redefinir una aprobación para valores ya autorizados. Si es HTML/XML, distinguir tokens de verdadera estructura antes del extractor.
3. Si no aparece detalle y se observa una cabecera amplia, elegir **un** `pagina-minima` para aislar la proyección. Si hay un fallo, el nuevo recibo distingue parseo/envelope/identidad/SQL/ausencia.
4. Si el resultado apunta a encoding de listas, elegir manualmente **uno** entre `pagina-json` y `pagina-array`, sin bucle de tanteo ni retry automático. La evidencia manda la adaptación, no una lista infinita de conjeturas.
5. Si el filtro por `factura` sigue siendo relevante, un ensayo filtrado da ahora su causa. `numero_operacion` + `serie_facturacion` sólo se propone si ambas columnas existen y composición comprobada. **No se habilita filtro compuesto**: p.96 no documenta cómo combinar dos campos ni su encoding, y concatenar SQL o suponer que serie es prefijo/ID sería inventarlo. Nunca derivar ID factura del `id` cliente.
6. Una vez acreditada la forma real, validar extractor y obtener líneas + `precio_costo` para los quince por el puente GET. Concurrencia 2, no retries; ninguna BDwrite automática. La integración al panel y coste seguirá esa evidencia, no la mera presencia de nombres. No inferir semántica IVA, no multiplicar coste por cantidad por guess, no convertir ausencia en cero, no duplicar compras acreditadas.

## Tests offline

```bash
node_modules/.bin/tsx --test \
  tests/ISP/material-discovery.test.ts \
  tests/ISP/material-por-factura.test.ts \
  scripts/test-area1-isp-advanced.ts \
  scripts/test-isp-libro-inspeccion.ts \
  scripts/test-isp-material-shape.ts \
  scripts/test-isp-libro-ruta.ts \
  scripts/test-area1-isp-advanced-probe.ts \
  scripts/test-area1-isp-comparison.ts

node_modules/.bin/tsc --noEmit --incremental false --target es2022 \
  --module es2022 --moduleResolution node --esModuleInterop --skipLibCheck --strict \
  lib/area1/isp-material-discovery.ts lib/area1/isp-advanced-client.ts \
  lib/area1/isp-advanced-probe.ts tests/ISP/material-discovery.test.ts \
  tests/ISP/material-por-factura.test.ts
```

Fixtures sintéticas bloquean `globalThis.fetch`, sólo inyectan fetch mock, no dotenv ni BD. Cubren 598 escalares, nombres técnicos/sensibles/arbitrarios, JSON doble, PHP UTF-8 sin objetos/referencias, HTML/XML inerte, cortes de bytes/campos/candidatos, getters/ciclos, presets exactos, errores por fase, guardas y flujo positivo cliente→endpoint con una huella sintética sustituida sólo en memoria del test. El manifiesto runtime de los quince no cambia.

Resultado final local: **491/491 entradas TAP correctas**, cero fallos. TypeScript estricto aislado ES2022 `--noEmit --incremental false` pasa. `lib/area1/isp-material-probe.ts` coincide byte a byte con HEAD: ni el inspector antiguo ni el parser/reconciliación monetaria se han modificado. El nuevo modo es ejecutable en el endpoint existente; no se entrega sólo un informe preparado. La causa upstream efectiva continúa pendiente del primer recibo nuevo del padre, no se declara resuelta ni se promete que los presets no documentados funcionen.
