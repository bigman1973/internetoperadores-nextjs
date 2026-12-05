# Zoom: períodos reales y devengo — 05/12/2026

## Estado y alcance

Cambio puro, mínimo y exclusivo de Zoom sobre HEAD `021f2d94f5ae53f30bf59e7d92d602153ea28bc8`. Preparado para integrar en **staging primero**; **no se ha publicado, no se ha escrito ninguna BD y no se ha autorizado una actuación Production**. No cambia ISP, rendimiento, lectores, reportes, cachés, otras familias, facturas, cobros o Tesorería. El censo aceptado de noviembre 63.208,97 / 17.753,80 / 9.166,20 queda intacto.

## Evidencia y diagnóstico

La base Production preparada y la referencia anterior se concilian exactamente: coste IO 20.490,40 frente a 17.970,16; diferencia 2.520,24 = Zoom 2.513,96 + Dominios 6,28. Dominios no pertenece a este cambio.

Las dos nuevas recibidas West Telco del 30/11 explican el salto Zoom. Una base de 5.309,67 tiene cuatro líneas con cobertura 29/11/2026–29/11/2027, pero la ruta histórica se queda en cabecera por el disparador estrecho `1 year/12 month` y carga todo al mes fiscal. Otra base de 134,91 declara 28/11/2026–28/11/2027 y ya aporta 11,25 por el reparto histórico de meses completos. Ambas están pendientes de revisión; sus fechas OCR son **candidatos**, no períodos validados.

Coste legacy Zoom noviembre reproducido localmente sobre las mismas once recibidas: 5.320,92 REAL legacy + 33,73 ESTIMADO = 5.354,65. La referencia 2.840,69 incluye 33,73 ya anualizados y 2.806,96 de media histórica; no son otra factura que sumar. No se divide 5.354,65 ni 2.840,69 entre doce.

El detalle de documentos y líneas, las consultas RO, los hashes y los ledgers de simulación se mantienen fuera del repo en `../privado/20261205-zoom-audit-v2.json` y `.md`, con fuente `20261205-zoom-source-ro.json`. No contienen salarios ni secretos. La lectura fue `REPEATABLE READ READ ONLY`, rol exacto postgres y ROLLBACK, SELECT con columnas necesarias y LIMIT.

## Contrato del arreglo

`lib/rentabilidad/zoom-devengo.ts` añade un resolvedor sin I/O exclusivo de Zoom. Recoge pares de fechas completas de descripción de línea, período de línea, período de factura y concepto de factura; no descarta el período de cabecera porque exista una descripción no fechada. No deduce año, inicio con fecha de factura, vigencia por nombre Annual, precio ni fecha de alta.

Múltiples períodos diferentes, fechas inválidas o una aprobación incompatible conservan evidencia y dan conflicto, sin ledger aditivo. Una revisión explícita puede resolver el fin inclusivo/exclusivo equivalente; una aprobación parcial no puede ocultar otra ventana. No se convierten estados contabilizados ni confianza OCR en validación documental.

La integración en `engine.ts` está limitada a la ruta opt-in de servicios y a `product==='Zoom'`. Otras familias siguen usando el resolvedor previo. Zoom respeta además `amountBasis` de línea/factura para bloquear UNIT_PRICE y ALREADY_ACCRUED: el total fiscal se reparte una sola vez, no la cuota ya devengada. No se cambia el calendario/algoritmo común ni el informe. **Legacy sin política conserva exactamente su salida**, incluidos los defectos que sólo se documentan en esta fase; no se presenta este patch como una modificación remota Production.

La política staging existente reparte una anualidad revisada en **12 ciclos iguales al céntimo**; cada ciclo se divide por días reales entre meses naturales. Si inicia intrames toca trece meses naturales. El calendario completo se calcula antes del filtro de ejercicio/mes. Una sola pata mantiene real/estimado como estados alternativos, no sumandos; nativo/OCR no duplican la fuente; las fechas financieras y los originales quedan intactos.

## Lo que deliberadamente permanece pendiente

Sin documentos revisados y sin confirmación del fin inclusivo/exclusivo, el coste completo de Zoom e IO no es determinable: **null, no cero**. Las once recibidas, base conjunta 28.554,58, conservan sus totales y siguen pendientes en la ruta estricta; seis carecen de ventanas. Las diez cabeceras de ventas, 34.552,13, no acreditan sus propios períodos. No se aplica el período de proveedor al ingreso, ni se añade la línea analítica espejo 5335 al libro nativo, ni se redevenga una cuota ya repartida.

La auditoría incluye una simulación **condicionada, no validada ni publicada**, únicamente para las dos nuevas facturas, suponiendo fin exclusivo y revisión favorable en copias locales: aportación noviembre 30,63 frente a 5.320,92; sobre la misma base quirúrgica Zoom 64,36 e IO 15.200,11. No son costes completos/corregidos: se retienen las restantes estimaciones sólo para comparar la misma base y faltan las ventanas previas y la integridad del resto. No copiar esos números a snapshots ni a UI. La salida estricta es pendiente hasta revisión documental.

## Pruebas y reproducción

```sh
./node_modules/.bin/tsx --test scripts/test-zoom-devengo-20261205.ts
./node_modules/.bin/tsx scripts/test-rentabilidad-engine.ts
./node_modules/.bin/tsx scripts/test-rentabilidad-devengo-servicios.ts
./node_modules/.bin/tsx --test scripts/test-rentabilidad-devengo-report.ts
./node_modules/.bin/tsc --noEmit --skipLibCheck --target ES2020 --module commonjs --moduleResolution node --esModuleInterop --types node lib/rentabilidad/engine.ts lib/rentabilidad/zoom-devengo.ts scripts/test-zoom-devengo-20261205.ts
./node_modules/.bin/tsx ../privado/20261205-zoom-audit-v2.ts
```

Resultado: **16/16 nuevas de Zoom; 43/43 motor; 32/32 devengo servicios; 15/15 reporte devengo; typecheck focalizado correcto**. Comparación privada exacta de antes/después: **96 casos de 12 familias no Zoom sin diferencias**, además del `deepEqual` de todas las recibidas Zoom en legacy. Los tests usan fixtures SYNTH identificados y opcionalmente evidencia RO privada offline; no requieren red, DSN ni escribir datos. Para forzar evidencia: ejecutar el script de test con `--evidence <archivo RO>` mediante tsx sin el runner CLI.

No hubo build, commit, push, instalación ni Prisma generate. `node_modules` se utilizó sólo en lectura. El padre debe integrar únicamente esta unión de archivos y ejecutar su build; otros agentes trabajan en archivos distintos. Cualquier actuación Production necesita nuevo «adelante».
