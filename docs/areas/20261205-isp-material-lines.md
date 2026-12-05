# ISP: líneas de las 15 INST, Stage de lectura

## Alcance y evidencia recibida

Adaptación del hallazgo real comunicado por el padre el 05/12/2026: `readMaterialTarget({ objetivo: 1, variante: 'pagina-minima' })` verificó identidad exacta y devolvió `lineas_facturas` como ARRAY de 13 objetos. Los campos acreditados son `descripcion`, `codigo`, `categoria`, `es_servicio`, `importe_remesar`, `cantidad`, `precio`, `impuesto`, `iva` y, en 11 líneas, `descripcion_ampliacion`. No aparecieron `precio_costo` ni `coste` en esas líneas. Este cambio no ejecuta ese GET real ni acredita detalle de los otros 14 objetivos por extrapolación.

La cabecera CSV mínima `factura,fecha,base_imponible,base_imponible_operacion` permite obtener líneas; la cabecera completa las oculta. La variante JSON probada falló `IDENTITY_MATCH`: no se usa para lectura material. La forma observada no acredita la semántica de `precio`, `importe_remesar`, impuestos/IVA ni precio de coste unitario frente a total.

No hay endpoint nuevo, sesión, escritura ISP, importación, recálculo, cambio de parser de rentabilidad ni cambio UI. El censo y selección ordinal permanecen en el cliente existente. El adaptador no contiene el manifiesto ni valida identidad/autorización por sí mismo.

## Contrato público puro

Archivo: `lib/area1/isp-material-lines.ts`.

```ts
export const ISP_MATERIAL_LINES_SCHEMA = 'isp-material-lines-20261205-v1'

export function projectIspMaterialLines(row: unknown): IspMaterialLinesProjection

type IspMaterialLinesProjection = Readonly<{
  schema: 'isp-material-lines-20261205-v1'
  header: Readonly<{
    number: string
    date: string
    baseText: string
  }>
  detailState: 'ABSENT' | 'NULL' | 'EMPTY' | 'PRESENT'
  lines: readonly Readonly<{
    description: string | null
    reference: string | null
    quantityText: string | null
    unitPriceText: string | null
    importeRemesarText: string | null
    priceCostText: string | null
    priceCostBasis: 'UNKNOWN'
    source: 'ISP'
  }>[]
  costStatus: 'PENDIENTE'
}>
```

También se exportan los tipos `IspMaterialLine`, `IspMaterialLinesProjection`, `IspMaterialLinesDetailState`, `IspMaterialLinesErrorCode`, la clase `IspMaterialLinesError` y los límites `ISP_MATERIAL_LINES_LIMITS`.

### Mapeo y ausencia de inferencias

| Salida | Única fuente aceptada |
| --- | --- |
| `header.number` | `factura` |
| `header.date` | `fecha` |
| `header.baseText` | `base_imponible`; si es ausente/null, `base_imponible_operacion` |
| `lines` | exclusivamente `lineas_facturas`, un nivel ARRAY |
| `description` | `descripcion` |
| `reference` | `codigo` |
| `quantityText` | `cantidad` |
| `unitPriceText` | `precio`, conservado literalmente sin acreditar que sea unitario/neto/bruto |
| `importeRemesarText` | `importe_remesar`, no una base ni un importe de línea acreditado |
| `priceCostText` | sólo `precio_costo`, si aparece y es texto decimal válido |

`lineAmountText` NO se emite. No se transforma `importe_remesar` en base, no se calcula cantidad × precio, no se aplica IVA, no se suman costes ni ventas y no se concilia detalle con la cabecera. `priceCostBasis` es siempre `UNKNOWN`; `costStatus` siempre `PENDIENTE`, incluso con un coste explícito distinto de cero o cero declarado. `coste` no se acepta como alias.

Se descartan de salida categoría, indicador de servicio, ampliación, impuestos, IVA, campos desconocidos, identidades/contactos de cliente, secretos, raw, hashes y totales. No hay búsqueda heurística en `lineas`, `detalle`, `items`, strings JSON ni wrappers. Nunca se sustituye una fila de factura por otra.

### Validación, lexemas y límites

- Una fila debe ser objeto simple JSON, con prototipo `Object.prototype` o null; no se acepta ARRAY de facturas, envelope, instancia ni propiedad heredada.
- Las lecturas usan descriptores propios de datos: no se ejecutan getters ni `toJSON`. Las ramas no autorizadas se ignoran sin inspeccionar sus valores.
- `factura` exige `INST26/` seguido de entero positivo de hasta 12 dígitos. `fecha` exige día calendario válido en formato `2026-MM-DD`.
- Al menos una de las dos bases de cabecera debe ser texto decimal válido. Si ambas están presentes/no nulas deben ser numéricamente equivalentes. Se compara con enteros exactos de millonésimas sólo para detectar conflicto; la salida conserva íntegro el lexema elegido.
- Los decimales exigen STRING con gramática `^-?(?:0|[1-9][0-9]{0,11})(?:[.,][0-9]{1,6})?$`, hasta 20 caracteres. No separadores de miles, exponentes, signo `+`, espacios, ceros iniciales extra, NUMBER ni coerción. Se conservan signo, coma/punto y ceros finales, incluso `-0,000000`.
- En campos de línea, ausencia/undefined/null devuelve `null`, nunca cero; vacío decimal es inválido. Los textos descripción/referencia pueden ser vacíos y se conservan sin trim ni normalización.
- Máximo 1.000 líneas, sin truncar ni omitir las inválidas; descripción hasta 1.000 caracteres y referencia hasta 120. Textos rechazan `<`, `>`, controles ASCII y DEL. Las líneas y posiciones de ARRAY deben ser objetos/datos propios; un hueco o accessor invalida el documento completo.
- `ABSENT`, `NULL` y `EMPTY` producen `lines: []` con coste pendiente. No acreditan ausencia upstream ni coste cero.
- Resultado, cabecera, ARRAY y objetos de línea se congelan; no se modifica la entrada.

El fallo es atómico y lanza `IspMaterialLinesError`, sin raw ni valor problemático ni salida parcial. Códigos: `MATERIAL_LINES_ROW_INVALID`, `MATERIAL_LINES_HEADER_INVALID`, `MATERIAL_LINES_DETAIL_INVALID`, `MATERIAL_LINES_LINE_INVALID`, `MATERIAL_LINES_LIMIT_EXCEEDED`. Su mensaje y `toJSON()` contienen sólo el código.

## Modo GET del puente Bearer existente

```text
GET /api/cron/rentabilidad-daily?diagnostico=isp-avanzada&modo=material-lineas&operacion=facturas_avanzadas&objetivo=1&variante=pagina-minima
Authorization: Bearer <secreto de servicio existente>
```

`objetivo` admite exclusivamente los ordinales 1–15 del censo cerrado. `variante` puede omitirse: siempre se invoca el callback con `{ objetivo, variante: 'pagina-minima' }`. Toda otra variante, `pagina`, `periodo`, `campos`, filtro/ID/URL del caller, clave no autorizada o parámetro duplicado se rechaza antes del lector. No hay fallback, loop, retries añadidos ni recurso a libro/compare/read.

Se mantienen las guardas Preview/staging, sandbox/flag/DSN aislado, GET/ruta, Bearer de tiempo constante y exclusión de cookie/actuación. La ruta original sigue validando tenant vivo y actor de servicio superadmin antes del callback; no se ha modificado esa ruta ni se ha accedido a BD para estas pruebas.

El resultado del callback debe contener exactamente una fila, `receivedRecords: 1` y `responseBytes` entero entre 1 y 10 MiB inclusive. Ese callback es la frontera de confianza que ya verificó identidad exacta; el proyector no la vuelve a seleccionar.

Respuesta de éxito (`200`):

```ts
{
  diagnostico: 'isp-avanzada', modo: 'material-lineas',
  operacion: 'facturas_avanzadas', objetivo: number, variante: 'pagina-minima',
  identidadVerificada: true, recibidos: 1, bytesEntradaHTTP: number,
  material: IspMaterialLinesProjection,
  cobertura: 'SOLO_OBJETIVO_MANIFIESTO_NO_TOTAL',
  ausenciaDetalleAcreditada: false,
  escriturasISP: 0, importaciones: 0, recalculos: 0
}
```

Sin callback devuelve `503 / MATERIAL_TARGET_READER_REQUIRED`. Un callback fallido/incoherente devuelve `502 / MATERIAL_LINES_READ_FAILED`. Una proyección inválida devuelve `502` con el código cerrado del proyector. Estos errores sólo contienen `codigo` y los tres contadores cero; nunca propagan mensajes upstream, evidencia raw, factura parcial ni líneas válidas de un documento inválido.

Por coordinación explícita se admite además `pagina-solo-costo` **únicamente** en `material-descubrimiento`: ensayo literal del cliente existente con cabecera mínima y sólo `campos_detalle=precio_costo`. No se admite en `material-lineas` ni `material-objetivo`; no es fallback. Este archivo no implementa ni modifica esa variante del cliente.

## Integración con rentabilidad

Se revisaron `isp-material-probe.ts` e `instalaciones-material-core.ts` sin editarlos. El inspector antiguo acepta NUMBER/trim y concilia campos documentales distintos; el parser de rentabilidad puede multiplicar cantidad/precio y deducir importe. Ninguno de esos cálculos queda acreditado por este GET. No pasar `unitPriceText` como prueba de importe neto/total ni convertir `importeRemesarText` en `lineAmount`/base para lograr conciliación. El integrador debe conservar semántica pendiente y no sumar `priceCostText` mientras no se acredite UNIT/TOTAL.

## Pruebas offline

`tests/ISP/material-lines.test.ts` usa únicamente fixtures sintéticas y sustituye `globalThis.fetch` por bloqueo duro. Prueba contrato positivo de 13 líneas, lexemas, nulos/ausencias, ceros explícitos con coste desconocido, formatos/longitudes/límites, cabeceras inválidas/conflictivas, ARRAY inválidos, getters, raw ausente y errores atómicos. Prueba los 15 ordinales, variante única, query cerrada, guardas, callback obligatorio y rechazo de resultados múltiples/incompletos.

La integración cliente→probe sella una identidad sintética sólo en el loader de test en memoria, inyecta HTTP simulado, verifica selección única previa y rechaza mismatches/duplicados sin elegir otra factura. No modifica `isp-advanced-client.ts` ni introduce manifiesto, env o credenciales nuevos. Las comprobaciones de tenant/actor son estáticas de la ruta, no consultas reales.
