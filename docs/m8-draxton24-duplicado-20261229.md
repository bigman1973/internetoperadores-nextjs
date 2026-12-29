# M8 · DRAX26/24 duplicada

## Origen en dos líneas

La copia sobrante declara origen ISPGestion e id externo 52321: procede del espejo local antiguo, ya presente como factura nativa 6247 el 11/05 y como factura emitida el 26/06.
El ISP actual contiene únicamente 52325, por 3.828,52 €; no hay auditoría que identifique el ejecutor exacto de la copia ni que pruebe una alta manual.

## Corrección selectiva

El SQL `scripts/m8/20261229-draxton24-anulacion-production.sql` anula sólo la factura emitida `509a720a-8ad7-47f0-b23c-23064ca1424e`. No borra la fila: conserva el id externo único 52321 para impedir que los importadores actuales la creen de nuevo. La importación existente actualiza cabecera fiscal, pero conserva el estado financiero de una fila existente. La migración histórica ignora la colisión de ese id externo.

La buena `8f9629f1-ad15-4401-9d42-f9ef67bdcd92`, id externo 52325, se bloquea y conserva íntegra. Su soporte bancario B4 no se modifica. No hay escrituras en ISP, factura nativa, importadores, permisos, usuarios o variables de producción.

B7 y su lista de series excluyen facturas ANULADA de la población económica. Los importes y el cálculo de cobro siguen dependiendo exclusivamente de evidencia B4 vigente. La anulación no se interpreta como un cobro. El comprobador de sólo lectura conserva sus aserciones y usa la misma población no anulada.

## Ejecución y auditoría

A4 es la única ejecutora de producción. Antes de ejecutar debe conservar el adelante de Víctor/Claude del 29/12, una copia restaurable, PR revisada/CI y pruebas correctas, y el despliegue Vercel anterior. Estas cuatro condiciones se comprueban fuera del SQL según las normas v2.

El SQL exige destino Railway/postgres, actor real existente activo SUPER_ADMIN y SHA final de release en parámetros de sesión. Usa una transacción SERIALIZABLE, CAS de la preimagen observada, locks selectivos y guards de vínculos B4/legacy/confirming. Sólo actualiza estado y fecha de modificación; una divergencia o cambio de la buena revierte todo. La auditoría funcional existente conserva preimagen, postimagen, autorización y ejecución técnica A4, sin atribuir un clic humano. Una segunda ejecución exacta no escribe.

El historial de desarrollo se registra después del despliegue y de la anulación realmente confirmados. Una GitHub Action correcta no se da por equivalente a una inserción real.

## Comparación real previa a la ejecución

La lectura ISP real devuelve 132 DRAX de 2026 y una sola DRAX26/24. El bundle financiero Production fue leído por A4 en una única transacción RO completa el 29/12 a las 12:31 UTC. M8 calculó B7 sin conexiones de base de datos.

| Población B7 | Facturas | Total | Cobradas calculadas | Importe cobrado calculado |
|---|---:|---:|---:|---:|
| Real antes de corregir | 133 | 559.848,80 € | 30 | 162.334,95 € |
| Simulación excluyendo sólo la sobrante | 132 | 556.186,05 € | 30 | 162.334,95 € |

La segunda fila es simulación, no ejecución en producción. Coincide con el total de Lorena y conserva los cobros calculados. El confirming agrupado es otro recorte, sólo staging y con confirmación humana. La cobertura bancaria común termina el 20/11; otras cuentas llegan al 23/11 o 25/11. Hay liquidaciones documentales de diciembre, pero faltan sus extractos bancarios.
