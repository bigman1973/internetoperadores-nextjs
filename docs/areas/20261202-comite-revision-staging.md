# Área 3 · Revisión de Rentabilidad para comité, 02/12/2026

Encargo de Víctor/Claude de las 18:32 CET, sobre staging `c690f37d2ac51223ed1313cea94a7348f2764a45`. Sólo staging. Esta revisión sustituye la interpretación de noviembre de la entrega anterior, sin borrar sus versiones. Production, main, ISP/API/importaciones, Azure, Brevo, correos, usuarios y sesiones permanecen fuera. Capturas autenticadas: Claude con la sesión existente de Víctor tras READY.

## 1. Noviembre abierto, no pérdida acreditada

La fuente vigente sigue siendo 299/devengo. Octubre Draxton tiene 13 líneas en 12 contratos: IT 25.096,49 € + Internet 6.429,04 € = **31.525,53 €**. Todos los contratos tienen cobertura; el abono de −3.333,33 € se conserva separado. Fecha 25/10, periodicidad mensual, Internet con concepto octubre e IT con albaranes del 20/10. No se encontró soporte para devengar esos ingresos en noviembre ni para trasladar documentos de diciembre.

En noviembre hay 1.415 líneas generales del fichero, pero ninguna Draxton. Tampoco aparecen facturas DRAX de noviembre/diciembre en las tablas documentales de staging. No se distingue con estas fuentes entre falta de emisión y extracción/importación pendiente. Por tanto se conserva ingreso observado 0 y costes cargados, pero se retiran el margen, porcentaje y después de personal —también los provisionales, YTD y anual afectados— en grupo/consolidado: **«Mes abierto: falta facturación de Draxton»**. No se añade cuota contratada ni se convierte coste desconocido en cero.

El guard cuenta líneas que cubren el mes por mesServicio/periodicidad, incluidos documentos cero y abonos; no usa `income != 0`. Un documento cero o negativo con cobertura conserva su pérdida acreditada. Las proyecciones contratadas del módulo GGCC no cambian ni se hacen pasar por facturación real. La UI mantiene el bloqueo incluso ante un DTO de comparación antiguo.

### Conciliación GGCC, sin alterar fuentes

**35.118,39 € de GGCC octubre sí es facturado por fecha**, no cuota contratada. Su endpoint filtra nombres Draxton/Infun/Fuchosa/Altec. La conciliación es:

**35.118,39 = 31.525,53 + 4.227,35 − 634,49.**

Añade `DRAX26/96`, 15/10, 4.227,35 €, fuera del 299 y sin líneas/vínculo a un contrato recurrente. Omite `DRAX26/106`, cliente 006005, **Wroclaw**, 634,49 €, por el filtro de nombres; ese Internet sí aparece en Rentabilidad. No es Rovigo. No se incorpora la factura adicional a margen recurrente sin acreditar su servicio/alcance.

**30.891,04 € no se reproduce como ventas de noviembre**: coincide con 35.118,39 − 4.227,35 de octubre. La suma de cuota contratada vigente de otro endpoint es 34.858,86 €, distinta. No se etiqueta 30.891,04 como facturación noviembre ni como cuota contratada verificada.

Las líneas 299 Draxton no contienen serie/número de factura. La cobertura por línea/periodo/código no crea un vínculo fiscal exacto por coincidencia de fecha/importe.

## 2. Bolsa por bloque y coherencia del ámbito

Se conserva la bolsa mensual **8.587,60 € ESTIMADA**, leída de Área 5 según las reglas ya aprobadas. No se guarda configuración manual ni se solicitan costes individuales. David conserva todo su % Draxton, incluido 5 % N3; Esteve, 100 % a clientes; Lorena, estructura. Ámbito: telecom IO + Internet Draxton, sin externalización. Pesos vigentes 50/50 facturación/contratos, no 50 % de la bolsa para cada bloque.

El reparto se calcula por cliente con restos mayores como antes. Cada cliente mixto se desglosa entre bloques con las mismas bases/pesos globales. El extractor reconcilia ingreso y contribución de los bloques contra el redondeo único del raw total del cliente, conservando céntimos, signos, datos null y su asignación histórica. Bajas/inactivos/altas futuras sin fila observada no crean clientes fantasma; las filas históricas observadas se conservan. El ámbito explícito `ambito/scope` acompaña a importes y contador. Los ejes de peso cero no exigen acreditar una base desactivada.

| Octubre / ámbito | Ingreso | Coste conocido | Bolsa personal | Después de personal | % después |
|---|---:|---:|---:|---:|---:|
| IO telecom y otros | 32.641,92 € | 21.384,39 € | 7.730,54 € | 3.526,99 € | 10,81 % |
| Draxton grupo, incluido Internet | 31.525,53 € | 22.037,82 € | 857,06 € | 8.630,65 € | 27,38 % |
| Consolidado | 64.167,45 € | 43.422,21 € | 8.587,60 € | 12.157,64 € | 18,95 % |

IO y consolidado son **provisionales sobre costes conocidos, incompletos**; Draxton es **ESTIMADO**. Antes de bolsa: IO 11.257,53 €/34,49 %, Draxton 9.487,71 €/30,10 %, consolidado 20.745,24 €/32,33 %. No se declara margen REAL ni se fuerza objetivo 23 %.

Noviembre: IO ingreso 27.096,42 €, coste conocido 17.970,16 €, provisional antes de personal 9.126,26 €/33,68 %. Draxton conserva ingreso observado 0 y coste 22.287,82 €. Consolidado conserva costes conocidos 40.257,98 € y bolsa total 8.587,60 €, pero márgenes de grupo/consolidado y después de personal permanecen pendientes. Las bolsas por bloque son null hasta acreditar la base facturada del reparto; nunca ceros ficticios ni toda la bolsa imputada a IO.

Internet Draxton está dentro de Draxton grupo y dentro del ámbito de personal. Los textos de Resumen y Draxton grupo comparten esa definición. La bolsa se deduce una sola vez; sus dos bloques suman exactamente 858.760 céntimos.

## 3. Presentación y comisión

Estado/fuente usa etiquetas humanas: Real, Estimado, Pendiente y brechas con nombres de partidas. Los códigos AGGREGATE/REPORT_CANONICAL/MISSING_LINK y demás referencias permanecen sólo en un desplegable cerrado **«Detalle técnico»**. Se preservan el diagnóstico y las referencias sin mostrarlos como titular del comité.

Las seis filas de comisión muestran **«Josep Verdura (declarada por Víctor 02/12)»** a partir del DTO con declaración exacta de staging. Cobertura **«Sin factura vinculada»** salvo acreditación documental inequívoca. No se declara identidad fiscal verificada ni se infiere factura por proveedor genérico/importe. Comisión comercial sigue como subtotal ya incluido; coste adicional 0, sin doble suma.

## 4. Qué falta exactamente para cerrar octubre

Importes siguientes en euros, sin IVA, de fuentes octubre 2026. Los ingresos no son estimaciones de coste. No hay importe defendible para el coste completo faltante; se muestra **no disponible**, no cero ni una cifra inventada para cerrar el margen.

| Partida | Ingreso octubre | Coste/fragmento respaldado y origen | Falta |
|---|---:|---|---|
| Otros | 454,52 € | Ubunet 19,04 €: recibida `FAC/UBC/2026-004950`, 31/10, periodo octubre. Excel L36=19 € es la misma fuente redondeada. Fragmento identificado, no incorporado al motor actual. | Regla y enlace de Ubunet al servicio; coste/proveedor del resto. No atribuir íntegramente a contrato 3871 sin evidencia. |
| Starlink | 323,69 € | **609,98 € ya incluidos**: 248,00 € `INV-DF-ESP-2092944-16441-9`, 02/10, más 361,98 € `INV-DF-ESP-2163405-39329-10`, 19/10. Excel L13=610 € no es otro coste. | Identidad, desglose internet/hardware y periodo de piezas recurrentes; aviso por recuento anónimo, sin delta monetario acreditado. Coste incremental estimable: no disponible. |
| IT ajeno, contrato 2585 | 425,48 € | Ingreso 299, mantenimiento presencial mensual cliente 95. Lorena: IO/Red propia. | Sin GGCC, coste/compra ni proxy de prestación defendible. Coste estimable: no disponible. No mover a Draxton ni presuponer cubierto por bolsa. |

### Detalle de Otros

| Servicio / contrato | Ingreso | Fuente o limitación del coste |
|---|---:|---|
| Backup 1308 | 8,64 € | 299: 88,64 − abono 80,00; sin proveedor/coste confirmado. |
| Office 365 anual 3692 | 9,14 € | Ingreso 109,68/12; no coste individual acreditado. |
| Telefonía Ubunet 3871 | 20,00 € | Fragmento proveedor 19,04 € identificado, sin enlace de servicio confirmado. |
| Balanceador 4888 | 11,08 € | Sin proveedor/coste acreditado. |
| Convergente Vodafone 4965 | 89,75 € | Proveedor indicado; ninguna factura julio–noviembre ni importe útil identificado. |
| Gestión/mantenimiento 4969 | 265,93 € | Sin proveedor/coste acreditado. |
| Zoom Pro anual 5335 | 12,49 € | Ingreso 149,90/12. West Telco `2026/569` de 278,27 € es Zoom Rooms Annual, no prueba de este Zoom Pro. |
| Microsoft Apps 5758 | 10,62 € | Excel L32=0 no acredita coste cero. Microsoft julio 50,16 € no identifica estas licencias. |
| VPN 5810 | 11,08 € | Sin proveedor/coste acreditado. |
| SIM alarma Visiotech 5838 | 15,79 € | Proveedor indicado; ninguna factura julio–noviembre identificada. |

No se suman Excel y factura, ni se reclasifica proveedor para inventar cobertura. Starlink noviembre sí tiene 392,60 € documentales frente a 447,04 € de ingreso y no presenta aquella brecha.

## 5. Validación y publicación

Suite final **270/270 PASS**: núcleo/API/plazas, Área 5, coste mensual Draxton, integración, consolidado, componentes reales con fixtures ficticios, motor/report/naturaleza/presentación/comisión. Regresiones nuevas: reparto por bloques, pesos vigentes, ejes cero, bajas/inactivos/futuros, raw null, céntimos ± y cuotas trimestrales fraccionarias, ámbito explícito, noviembre sin factura, cero/abono, mesServicio y periodos. Revisión independiente del único bloqueo de redondeo cerrada PASS, incluidos signos contrapuestos/null/privacidad. `pnpm test:area4` PASS; TSC mantiene 48 diagnósticos preexistentes y cero en archivos de revisión.

Ensayo final real READ ONLY repetido de forma determinista y aplicación nativa verificada a las 18:57 CET: las **15 huellas de fuentes** son idénticas antes/después, incluidas facturas documentales. Los 24 snapshots previos se conservan; ahora son 26. Nuevas PROYECCION: octubre v13 `b7cf512c-b545-4b22-9f24-9136df3723a2`, noviembre v11 `3c88d692-39a0-484a-a202-bc223f6cb8da`. Sólo snapshots/runs y excepciones nativas del recálculo escritos, nunca CIERRE. Aplicación igual al ensayo; replay devuelve el mismo id sin segunda versión y GET reproduce la misma huella semántica. No se confunde esa huella de snapshot con la huella económica de sus fuentes.

Sin migraciones ni cambios de permisos/auth/build/configuración/dependencias/fuentes/variables. Build obligatorio del SHA limpio/congelado, SQL staging forzado READ ONLY y proveedores ficticios en loopback, antes de push únicamente a staging. No se declara verde el check global de áreas ni se elimina/exceptúa la migración antigua de staging. READY exacto/alias y humo GET anónimo sin cookies ni sesiones preceden a entrega. Historial deduplicado por SHA/título/rama con los desarrollos completados; no repetir registros anteriores.

Pantallas que revisa Claude: Resumen octubre, Resumen noviembre, Draxton grupo/Comisión comercial y Reglas de imputación. Los informes/recibos contienen sólo agregados y huellas opacas, nunca costes individuales ni credenciales. Libro completo ISP y Actuaciones permanecen pendientes de sus fuentes, sin retomar en esta revisión.
