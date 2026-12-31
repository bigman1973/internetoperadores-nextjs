# M8 · Reconstrucción de Bandeja por transacciones cortas

El botón **Reconstruir bandeja** mantiene su POST autenticado y su contrato cerrado (`action` e `idempotencyKey`). No confirma cobros, no edita facturas ni escribe en ISP. Las confirmaciones las pulsa una persona.

## Cambio respecto a PR116 y PR117

La reconstrucción ya no engloba todo el materializador y el G7 en una única transacción Serializable de 120 segundos. Cada lectura/materialización de factura usa una transacción real propia; los lotes documentales y las sentencias de proyección admiten 50 filas, y el G7 costoso se reparte en lotes de 20. Las transacciones tienen `maxWait: 10000` y `timeout: 30000` explícitos. Sólo un P2034 real permite repetir el lote que se ha revertido; P2028 y errores inciertos no se repiten automáticamente.

La búsqueda conserva keyset exhaustiva, deduplicación global de facturas, co-citación y conflictos nativos. Las propuestas derivadas guardadas por un lote son append-only y se reutilizan sólo si coinciden generación, fingerprint, composición e importe actuales. Ante un fallo posterior pueden quedar propuestas derivadas ya guardadas, pero no una Bandeja parcialmente publicada ni un recibo de éxito. Relanzar con la misma clave recalcula las lecturas y no duplica esas propuestas.

Las estadísticas y fuentes de revisión de cada intento se conservan sólo después de su commit. Tras capturar el baseline completo, se releen nativamente las facturas implicadas en revisiones, una por transacción, antes de decorar las filas. Una revisión desaparecida no reutiliza importes, capacidad, cliente o número antiguos.

El cálculo global ocurre fuera de transacción. Cada G7 recibe el contexto completo de filas, no sólo su página. Antes de la publicación se comprueban el epoch SQL completo de fuentes y las versiones de estado/cola; quedan incluidos usuarios, sesiones, documentos, capacidad, propuestas y recibos financieros. Se conservan las exclusiones previas de proyección y registro no financiero, añadiendo sólo el recibo propio de reconstrucción y su auditoría de actuación. El carril manual utiliza exclusivamente funciones SQL ya admitidas por el middleware actuado y devuelve digests opacos, sin ampliar el parser. Las guardas originales de autorización, ISP y confirmación no se modifican.

La publicación final es atómica y no contiene lectores M8 por factura ni el bucle G7: sustituye la población completa, materializa metadatos, consume únicamente las versiones de cola observadas, incrementa la versión y guarda el recibo. Si la información cambia o no cabe en el presupuesto, falla sin declarar éxito. La comprobación G7 viva de cada confirmación sigue siendo independiente; un sello visual no autoriza cobros ni garantiza vigencia frente a cualquier cambio futuro de una fuente.

El epoch contrasta poblaciones, esquema y `xmin` entre snapshots. Detecta cambios persistentes visibles, pero no garantiza que una fila insertada y eliminada entre ambos snapshots deje evidencia, ni congela a todos los escritores posteriores. El escaneo de todas las tablas y la publicación atómica completa siguen teniendo un coste real pendiente de medir en staging.

## Comprobación en staging

No repetir la carga bancaria D2: sus 17 movimientos (seis nuevos y once preservados) ya están acreditados. El nuevo ensayo debe usar ese mapa real, ejecutar el servicio publicado y leer después las filas públicas nativas con su estado de vigencia y el G7 interno. La aceptación requerida son once directas de confianza alta vigentes y seleccionables con **Confirmar**; DRAX26/96 sigue ÁMBAR/no seleccionable, con diferencia de cinco céntimos y sin ajuste. Los dos confirming pueden permanecer en **revisión documental**, para una persona.

Las pruebas sintéticas, el build y un Preview READY no acreditan esa aceptación financiera ni una sesión humana. El presupuesto real de 30 segundos por transacción y la duración total del endpoint se comprobarán en el ensayo nativo; se conservan fallos y límites si no se consigue. Este recorte no publica producción ni aplica las once propuestas.

El endpoint admite 300 segundos para el conjunto de lotes; ninguna transacción hereda ese límite y todas mantienen 30 segundos. En los dos confirming se ha observado un PDF registrado por grupo, sin inspección del binario. Su estado nativo exige revisión del cierre documental y de la asociación B4 activa; `CUADRA` en los metadatos de una liquidación no acredita por sí solo el cierre C11.
