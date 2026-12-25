# M17: modelo local, calibración y trazabilidad

## Material de origen y ejecución

`model.ts` conserva el snapshot de España de `simulador-ia.html` y las fórmulas de `Modelo_calculo_Simulador_IA.xlsx`, con fecha de referencia **25-11-2026**. Incluye diez sectores, ochenta tareas, porcentajes técnicos, paquetes de implantación, perfiles, dimensiones de madurez y preguntas sectoriales. Los demás documentos facilitados orientan oferta, estructura y cautelas. Los precios y los casos del snapshot siguen siendo referencias históricas.

El snapshot `ORIGINAL` permanece intacto y congelado. La nueva calibración modifica únicamente la base ilustrativa de horas cuando no hay procesos aportados. Las fuentes externas citadas más abajo sirven para contrastar el orden de magnitud, no para reemplazar porcentajes técnicos ni fórmulas financieras.

La ejecución es local y determinista. Procesa el DTO recibido; no lee los documentos de referencia en ejecución, fuentes internas, nóminas ni bases de datos. No llama a IA generativa, APIs o terceros. Navegador y servidor comparten las reglas.

## API, unidades y entradas propias

- `savingSchema`, `SavingsInput`, `createSavingsInput(sector?)`, `calculateSavings(input)` → `SavingsResult`, `kind: 'ahorro'`.
- `typicalTaskHours(input: Pick<SavingsInput, 'sector' | 'employees' | 'intensity'>, taskId: number)` → horas de equipo/mes estimadas. Es la referencia central para formulario y cálculo sin procesos aportados. Una tarea inexistente devuelve cero.
- `savingsQuickSummary(result: SavingsResult)` → oportunidad de todas las filas, métricas separadas del plan seleccionado y hasta tres procesos de inicio. Su contrato se detalla abajo.
- `cyberSchema`, `CyberInput`, `CYBER_QUESTIONS`, `calculateCyber(input)` → `CyberResult`, `kind: 'ciberseguridad'`.
- `paidDiagnosticSchema`, `PaidDiagnosticInput`, `calculatePaidDiagnostic(input)` → `PaidDiagnosticResult`, `kind: 'diagnostico'`, estado `borrador-sin-cobro`.
- `SECTORS`, `MATURITY_DIMENSIONS`, `PAID_BLOCKERS`, `PAID_SECTOR_QUESTIONS`, `REFERENCE_SOURCES` → referencias para formularios y explicaciones.
- `CALIBRATION_SOURCES` → tres fuentes externas de contraste, con título, fecha, URL y límites de interpretación; el informe conserva esos límites.
- `DiagnosticResult`, `diagnosisDraft(result)` y `diagnosticReport(result, now?)` → `ReportDocument` M11. El modelo no importa el renderer PDF.

`diagnosticPdfReport(result, now?)` obtiene primero el mismo informe seguro y crea una copia congelada con números de tabla presentados a dos decimales. Evita solapes de decimales largos entre columnas; no muta el resultado, el borrador ni el DTO preciso. Conserva negativos, null, filas, columnas y filtros. El botón descarga esta copia sin modificar M11 ni ampliar permisos.

Los DTO son estrictos, acotados y sin coerción numérica. Rechazan NaN, infinitos, campos extra, identificadores u orígenes duplicados y horas incompatibles con la plantilla. `usesTypicalProcesses` es `true` solo cuando `processes` está vacío. Mostrar una referencia editable no la convierte automáticamente en una medición.

**Una sola fila propia sustituye toda la referencia típica.** Las horas semanales son las mensuales aportadas divididas por 4,33; las tareas omitidas son cero. Ni plantilla ni intensidad escalan esas horas. Una fila explícita a cero no reactiva defaults. El DTO valida la capacidad física, sin recortar silenciosamente mediciones válidas.

## Base típica: hipótesis común de capacidad repetitiva

El **20 % de la capacidad de equipo** es una hipótesis ilustrativa explícita y común a los diez sectores. No es una media validada de España, una probabilidad, un percentil sectorial ni un intervalo estadístico. Los pesos históricos distinguen la distribución entre tareas, no la proporción total de capacidad repetitiva de cada sector.

Sean `N` las personas, `I` la intensidad y `hᵢ` las horas semanales originales de la tarea:

```text
C = N × 40 × 4,33                         capacidad física mensual del equipo
R = C × min(1, 0,20 × I)                  base repetitiva mensual ilustrativa
Hᵢ = R × hᵢ / Σ hⱼ                       horas mensuales estimadas de la tarea
Σ Hᵢ = R
```

La suma de pesos se toma dentro del sector. La plantilla se aplica una sola vez; las unidades son horas de equipo, no horas por persona. Ya no se aplica el recorte del 20 % del snapshot ni el antiguo techo conjunto del 10 % de capacidad. Para las intensidades admitidas, la hipótesis ocupa un 10 %, 20 % o 30 % de capacidad con intensidad 0,5, 1 o 1,5. El límite físico de la fórmula es el 100 %.

`SECTORS.tasks.hoursPerWeek` representa la misma referencia para diez personas e intensidad 1. Para cualquier otra plantilla/intensidad se consulta `typicalTaskHours`. Los minutos por unidad y los volúmenes de referencia no constituyen mediciones de la empresa ni una fuente independiente para añadir horas. No se inventan volúmenes donde faltaban.

El caso principal se identifica por nombre: **S2, Asesorías y despachos (fiscal, laboral, contable, jurídico)**. Su tarea 0 es captura de facturas, tickets y justificantes. **S1 es Clínicas privadas**; su tarea 5 es facturas de proveedores y tickets.

| Personas, intensidad 1 | R, h/mes de equipo | S2: captura, h/mes estimadas | S1: facturas de proveedores, h/mes estimadas |
| ---: | ---: | ---: | ---: |
| 1 | 34,64 | 10,757764 | 3,260235 |
| 5 | 173,20 | 53,788820 | 16,301176 |
| 10 | 346,40 | 107,577640 | 32,602353 |
| 25 | 866,00 | 268,944099 | 81,505882 |

Estas son bases de tiempo, antes de atribuir ahorro a IA. Sin procesos propios se muestra una sola vez por borrador/PDF: **«Ejemplo con datos típicos de tu sector; añade tus procesos para afinar»**. Las filas se identifican como estimadas y se pueden sustituir por horas propias.

Una calibración empírica requeriría registros anonimizados de tiempo y volumen, actividad normal y estacional, revisión y excepciones, funciones ya automatizadas y controles de doble conteo. Hasta disponer de esos registros, el modelo conserva la etiqueta de hipótesis.

## Fuentes de contraste y denominadores

Las siguientes publicaciones se usan para contrastar órdenes de magnitud. El 20 % de base repetitiva y los porcentajes técnicos del prototipo siguen siendo supuestos del modelo. Las cifras publicadas no generan nuevos coeficientes por sector.

| Fuente | Dato y población | Uso y límite |
| --- | --- | --- |
| [NBER, Dinamarca, mayo de 2025](https://www.nber.org/system/files/working_papers/w33777/revisions/w33777.rev0.pdf) | Ahorro autodeclarado del 2,8 % del tiempo entre usuarios. El estudio abarca aproximadamente 25.000 trabajadores y 7.000 centros de trabajo en once ocupaciones. Para contables aparecen 0,9 % sin apoyo y 2,2 % con apoyo. | Son grupos con distinto apoyo, no los extremos de un intervalo estadístico ni una calibración de pymes españolas. |
| [Federal Reserve Bank of St. Louis, noviembre de 2025](https://www.stlouisfed.org/on-the-economy/2025/nov/state-generative-ai-adoption-2025) | El tiempo ahorrado equivale al 1,6 % de las horas de todos los trabajadores en 2025, incluidos los no usuarios. | El denominador ya incorpora a los no usuarios. No se aplica otra adopción a esa cifra para compararla. |
| [UK GDS, experimento M365 Copilot, junio de 2025](https://assets.publishing.service.gov.uk/media/683db42bd23a62e5d32680d0/M365_Copilot_Experiment_Findings_Report.pdf) | Media autodeclarada de 26 minutos diarios, con 7.115 respuestas en un piloto de unas 20.000 personas. | Es un piloto de la administración británica. No acredita ahorro de caja ni representa una pyme española. |

El escenario prudente y el probable son simulaciones condicionales. Sus etiquetas no expresan probabilidades de éxito. El modelo conserva revisión humana y exige medir el proceso antes de presupuestar o decidir.

## Horas técnicas, horas liberadas y horas reutilizables

Para cada tarea y escenario se distinguen tres magnitudes:

```text
Tᵢ = Hᵢ × porcentaje técnico original de tarea/escenario
Fᵢ = Tᵢ × adopción                        hoursFreedMonthly
Uᵢ = Fᵢ × aprovechamiento                 hoursUsefulMonthly
equivalencia anual F en régimen = Σ Fᵢ × coste-horaᵢ × 12
valor mensual reutilizable para finanzas = Uᵢ × coste-horaᵢ
```

`F` expresa tiempo liberado después de adopción y antes de aprovechamiento. Su equivalencia anual en régimen valora todas las horas ahorrables por el coste de su perfil, durante doce meses, sin captura ni rampa. `U` expresa la parte que se estima reutilizable y sigue siendo la única base del valor del tiempo de las finanzas. La equivalencia F no entra en curvas, caja, netos, ROI ni recuperación. Ninguna de estas magnitudes es automáticamente dinero en caja.

Cada `TaskResult.hourlyCost` conserva `costH(task.prof)`: el coste histórico del perfil de esa tarea o `advanced.hourlyValue` si está declarado. No se calcula dividiendo el valor reutilizable por U. Así se preservan los costes distintos por perfil y el override, también con `captureMax: 0`.

Una fila exclusivamente `sin-ia` mantiene sus horas, origen, prioridad y alternativa convencional. Su tasa técnica de IA y sus horas de IA son cero. También se mantiene como pendiente de medición cualquier mejora convencional de filas con técnico cero; el modelo no inventa un ahorro auxiliar ni un nuevo coeficiente. El aviso global es «Ahorro convencional pendiente de medición». Cero de IA no acredita ausencia de mejora convencional.

## Contrato de `savingsQuickSummary`

Cada rango tiene `{ conservative, likely }`, correspondientes a prudente y probable. La oportunidad principal agrega **todas las filas cuantificadas**, incluidas las que no están en el plan financiero seleccionado. El helper no muta el resultado.

| Campo | Alcance y unidad |
| --- | --- |
| `repetitiveHoursMonthly` | Número: suma de todas las horas base `Hᵢ`, típicas o aportadas, en h/mes. |
| `technicalHoursMonthly` | Rango: suma de `Tᵢ`, antes de adopción, en h/mes. |
| `hoursMonthly` | Rango: suma de `Fᵢ` de todas las tareas, en régimen y en h/mes. |
| `reusableHoursMonthly` | Rango: suma de `Uᵢ` de todas las tareas, en régimen y en h/mes. |
| `hoursYear1` | Rango: suma de `Fᵢ` con la rampa y el calendario de cada iniciativa durante los primeros doce meses, en horas. |
| `averageHoursMonthlyYear1` | Rango: `hoursYear1 / 12`, en h/mes. |
| `hoursMonth6`, `hoursMonth12` | Rangos: `F` de todas las tareas en esos meses, aplicando la rampa de su fase, en h/mes. |
| `regimeFromMonth` | Rango: primer mes en que las tareas con horas liberadas positivas alcanzan conjuntamente su régimen completo. No es un plazo universal de 6–12 meses. |
| `annualRegimeTimeValue` | Rango: `Σ task.hoursFreedMonthly × task.hourlyCost × 12` de todas las tareas cuantificadas, en EUR/año en régimen. Es equivalencia F antes de aprovechamiento; no depende del plan, captura ni rampa. Excluye inventario, caja y costes de implantación. |
| `annualTimeValue` | Rango: valor del tiempo de todas las tareas, `Uᵢ × coste-hora del perfil`, con rampa durante el año 1, en EUR. Excluye inventario, caja y costes. |
| `planHoursMonthly` | Rango legacy del plan: `scenarios.pru/pro.hoursMonthly`, suma de `Uᵢ` solo de las iniciativas seleccionadas. |
| `planAnnualTimeValue` | Rango legacy del plan: `scenarios.pru/pro.timeValueYear1`, suma de los doce primeros valores de su curva financiera. |
| `startingProcesses` | Hasta tres `{ id, name }`; identificadores `String(task.id)`, de `'0'` a `'7'`. Solo procesos existentes dentro del plan, con horas base y reutilizables positivas. |
| `firstStep`, `usesTypicalProcesses` | Primer paso descriptivo y origen de las horas; se conservan. |

Los procesos de inicio mantienen el orden de prioridad alta/media/baja, fase más temprana, mayor capacidad reutilizable y, en empate, identificador. No se añaden procesos fuera del plan para rellenar tres puestos. Sin candidatos, el primer paso invita a medir y comparar sin IA, sin inventar una recomendación de compra.

Una restricción presupuestaria puede dejar `startingProcesses` y las métricas del plan vacíos, aunque siga existiendo oportunidad en todas las filas. Captura cero conserva `F`, su rampa y `annualRegimeTimeValue`, pero deja `U`, `annualTimeValue` y el valor financiero U a cero. El inventario opcional no cambia estas magnitudes. Si no hay tareas con `F` positiva, `regimeFromMonth` devuelve cero y el informe no asigna un mes de régimen.

### Rampa por iniciativa

Se conservan `K = 10/6/4` meses para prudente/probable/optimista y los inicios de fase `s = 1/4/7`. Para el mes calendario `m`:

```text
q = m − s + 1
r(m) = 0                                  si q ≤ 0
r(m) = min(1, (q − 1) / (K − 1))           si q > 0
F(m) = Σ Fᵢ × rᵢ(m)
valor(m) = Σ Uᵢ × coste-horaᵢ × rᵢ(m)
```

El primer mes de cada fase aporta cero. La primera fase alcanza régimen en el mes 10 prudente y en el 6 probable; la optimista, en el 4. El total depende de la última fase con horas positivas. Una tercera fase activa alcanza régimen en el mes 16 prudente y el 12 probable. Una segunda fase como última fase activa lo hace en los meses 13 y 9.

### Fixtures solicitadas de los nuevos defaults

Son escenarios de prueba, **no datos reales medidos**. Todos usan intensidad 1 y M365, sin presupuesto, procesos propios ni programas. Las cifras siguientes se redondean solo para lectura; los tests conservan los valores numéricos esperados y la tolerancia histórica.

| Fixture | R h/mes | Técnico h/mes | F h/mes | Equivalencia F anual en régimen, EUR | U h/mes | F año 1, horas | Valor U año 1, EUR | Régimen prudente/probable |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| S2 asesoría, 10 personas | 346,4 | 36,791553–89,827329 | 12,877043–53,896398 | 3.375,538529–14.119,196933 | 3,219261–26,948199 | 59,264522–349,519752 | 319,170773–3.774,838013 | 16 / 12 |
| S4 comercio, 5 personas | 173,2 | 19,485–38,97 | 6,81975–23,382 | 1.695,820898–5.737,552137 | 1,704938–11,691 | 37,671–170,911286 | 201,660502–1.789,975372 | 13 / 9 |
| S6 logística, 30 personas | 1.039,2 | 132,897692–256,802308 | 46,514192–154,081385 | 11.040,522149–36.686,355626 | 11,628548–77,040692 | 187,105962–904,703538 | 935,028997–9.043,977676 | 16 / 12 |

Las cifras salen del cálculo; no se ajustan coeficientes para alcanzar una franja de ahorro deseada. Comparar 53,9 h/mes `F` de todas las filas con un valor anterior cercano a 2,4 h/mes `U` de un plan seleccionado mezcla alcances y bases de entrada. La trazabilidad requiere distinguir total frente a seleccionado, antes frente a después de aprovechamiento y defaults nuevos frente a anteriores. No son dos mediciones equivalentes.

## Fórmulas financieras y campos legacy conservados

Se conservan 4,33 semanas/mes para reproducir el XLSX con procesos aportados. No se sustituye por 46 semanas. Los volúmenes deben representar actividad media, no semanas pico.

Adopción base prudente/probable/optimista = 35/60/80 %, multiplicada por `(0,75 + 0,5 × madurez/100)`, con máximo 1. Aprovechamiento = 25/50/70 %, limitado por el máximo declarado. Se conservan porcentajes técnicos, costes históricos por perfil, tarifa, cambio, factor de tamaño 0,8–2, modos externo/mixto/guiado, formación, gestión del cambio 20 %, contingencia 15 %, sobrecoste prudente 25 %, licencias, consumo, mantenimiento y gobierno.

La selección sigue usando valor/coste a 36 meses ≥1,2. Con presupuesto positivo conserva el prefijo voraz por ratio que cabe en año 1 y señala selecciones por debajo del umbral. La base típica es monótona con plantilla e intensidad; un cambio de plan puede romper la monotonía de las métricas seleccionadas.

Las curvas financieras de 36 meses, cascadas, negativos, inversión, caja, netos, ROI y recuperación mantienen su alcance de **plan seleccionado** y sus fórmulas. Cambiar los defaults cambia la entrada de los ejemplos sin mediciones. No cambia los resultados del motor para las mismas horas propias. Un resumen de oportunidad de todas las filas no se usa como ingreso del plan ni se resta de su inversión para inventar rentabilidad.

- `SavingsScenario.hoursMonthly` sigue siendo `U` seleccionado, no el nuevo `SavingsQuickSummary.hoursMonthly`, que es `F` total.
- `SavingsScenario.hoursFreedMonthly` sigue siendo `F` seleccionado. Su curva de valor y `timeValueYear1` siguen siendo seleccionados.
- `annualConservative/annualLikely` siguen siendo valor del tiempo seleccionado año 1 más cuotas potenciales: agregado bruto, no caja ni neto.
- `hoursConservative/hoursLikely` siguen siendo horas reutilizables seleccionadas anuales en régimen. `timeValueConservative/timeValueLikely` siguen el valor año 1 del plan.
- Sin presupuesto positivo, los ratios ROI permanecen `null`. Los demás resultados financieros son simulaciones con referencias históricas, no una oferta vigente.
- Caja exige destino e importe declarado para extras/subcontratación o contratación evitada. Se limita a ese gasto y forma parte del valor del tiempo, sin sumarse de nuevo. Sin importe, caja cero. Facturación por hora no se convierte en caja.
- Un asistente compatible ya pagado evita recomprar esa licencia, no vuelve gratuitas otras herramientas o consumos. Se conserva `copilotPaid`.
- Las cuotas de programas son totales por mes, nunca por usuario. Solo uso bajo aporta el rango bruto suplementario 20/40 % como regla propia. No entra en curvas, caja ni ROI. No hay bajas automáticas: verificar dependencias, permanencias, exportación/restauración, conservación contable y RGPD.

## Pantalla, borrador y PDF

El resumen principal de pantalla/PDF usa cuatro cifras del mismo `savingsQuickSummary`, en este orden: base repetitiva (`repetitiveHoursMonthly`), F mensual en régimen (`hoursMonthly`), equivalencia F anual en régimen (`annualRegimeTimeValue`) y F del año 1 con arranque (`hoursYear1`). El PDF conserva después hasta tres procesos de inicio y el primer paso. La oportunidad puede incluir filas fuera del plan; los procesos de inicio, inversión y retorno permanecen vinculados al plan.

El PDF lleva el detalle anterior a «Interpretación de importes, horas y puntuación»: potencial técnico, U reutilizable, media mensual del año 1, meses seis/doce, mes de régimen, `annualTimeValue` U del año 1 y métricas seleccionadas. Conserva también el resumen financiero anterior y los supuestos completos. El importe F del resumen es una equivalencia de capacidad antes de aprovechamiento; se distingue del valor U utilizado en finanzas y de la caja.

M11 imprime las secciones antes de las tablas. Los procesos preceden al inventario opcional y a las tablas financieras. Cada proceso con horas positivas conserva una alternativa **Sin IA** y otra **Con IA**. El aviso de mejora convencional pendiente se explica una sola vez. Las tablas mantienen visibles las filas fuera del plan, la condición estimada/aportada y el estado pendiente donde falta cuantificación convencional.

Los autoinformes mantienen `buildSafeReport`, sensibilidad declarada `public`, audiencia `internal` y **`canReadPayroll=false`**, exclusivamente para el DTO local. La audiencia permite recomendaciones benignas sobre contraseñas y coste; no concede acceso a fuentes. Si un nombre arbitrario de programa activa el filtro de información de personas, se devuelve error explícito: no se exporta un informe mutilado ni se elevan permisos.

Se conservan oferta opcional de 100 € + IVA, descuento en 60 días, sesión de 30 minutos con David, ausencia de cobro automático y caso IO sin cifras. La frase pública es **«Un consultor de Internet Operadores revisa tu caso antes de la sesión»**. El cálculo no acredita una revisión profesional ya realizada.

## Otros límites conservados

España/EUR, personas 1–250 e intensidad 0,5–1,5. No se cambian límites de almacenamiento, cuerpo, backend, DB, perfiles, permisos ni guardas de entorno.

Madurez mantiene seis áreas de tres preguntas 0–4 o desconocido. Cada área necesita dos respuestas conocidas. Solo se promedian las seis áreas si están evaluadas; en otro caso se usa la referencia 50 expresamente no evaluada. El `score` superior es entero; `maturity.score` conserva precisión. El diagnóstico es un borrador en tres fases, con riesgos y criterios de parar. Las respuestas libres no crean finanzas.

El original contiene doce preguntas ampliadas para cinco sectores. En los demás se conservan las ocho preguntas de tarea y la necesidad de ampliación humana. No se inventan volúmenes. Ciber conserva quince controles ponderados y sus mínimos por copias, restauración y MFA; mantiene `/cero-riesgos` y no ejecuta pruebas técnicas.

## Pruebas y validación de esta calibración

### Recorte del resumen de cuatro cifras

Se añaden ocho regresiones en `tests/m17-calibration.test.ts`, sin cambiar los tests financieros originales ni sus tolerancias. Las tres fixtures reconstruyen F desde pesos, tasas técnicas y adopción independientes, y valoran cada perfil con sus costes literales. También se comprueban override de 40 EUR/h, captura cero, F y su rampa intactos, oportunidad fuera del plan sin contaminar finanzas, horas propias/omitidas/cero/convencional y las cuatro cifras del PDF con el detalle conservado.

Comando ejecutado para este recorte: `pnpm exec tsx --test tests/m17-calibration.test.ts tests/m17-model.test.ts`. Resultado local: **48/48 PASS**, con 19 tests de calibración y 29 del modelo original, incluidos los oráculos financieros originales, XLSX y PDF real M11. No se han ejecutado build, Git, despliegues, servicios, DB ni historial. Las validaciones anteriores de la calibración no se atribuyen a este recorte.

### Validaciones anteriores de la calibración

`tests/m17-calibration.test.ts` cubre los tres casos solicitados, la base común de capacidad, separación técnico/`F`/`U`, oportunidad de todas las filas, métricas legacy seleccionadas, rampa por fase, año 1, meses seis/doce, presupuesto, inventario, horas propias, cero explícito y captura cero.

`tests/m17-qa-model.test.ts` adapta únicamente las expectativas de defaults y de alcance del resumen. Conserva sus fixtures finales `ORIGINAL_WEEKLY`, `ORIGINAL_EXPECTED` y XLSX de once personas, sus importes negativos y la tolerancia original. También conserva los controles de procesos de inicio dentro del plan, alternativas, informes seguros, PDF real y ausencia de servicios externos.

`tests/m17-model.test.ts` no se modifica. Su oráculo financiero usa las horas históricas como procesos aportados y sigue siendo el contrato de equivalencia con el motor original. Las cifras originales y del XLSX no se regeneran para ajustarlas a los defaults.

La ejecución local de `pnpm exec tsx --test tests/m17-qa-model.test.ts tests/m17-calibration.test.ts` del 25/12/2026 dio **29/29 PASS**. Incluye once tests de calibración y dieciocho de QA. La ejecución inicial dio 25/27 por dos expectativas textuales antiguas; se corrigieron al contrato actual y se reforzó el contraste numérico F/U. El bloque QA de oráculos originales y XLSX conserva su SHA-256 anterior a las ediciones.

La validación final de la implementación coordinada y sus recibos de Preview y Stage quedan pendientes hasta las ejecuciones correspondientes. Los resultados históricos de pruebas o despliegues no acreditan esta calibración.
