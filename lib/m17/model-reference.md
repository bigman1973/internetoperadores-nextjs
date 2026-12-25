# M17: modelo local y trazabilidad

## Fuente y ámbito

`model.ts` conserva el snapshot de España de `simulador-ia.html` y las fórmulas de `Modelo_calculo_Simulador_IA.xlsx` facilitados, con fecha de referencia **25-11-2026**. Incluye diez sectores, ochenta tareas, porcentajes técnicos, paquetes de implantación, perfiles, seis dimensiones de madurez y preguntas sectoriales disponibles. `diagnostico.html`, `Propuesta_Implantacion.md` (contenido HTML) e `informe_ejemplo.pdf` orientan oferta, estructura y cautelas. No validan precios vigentes ni afirmaciones legales. No se han añadido fuentes externas.

La ejecución no lee esos archivos, fuentes internas, nóminas ni bases de datos. No llama a IA generativa, APIs o terceros. Solo procesa el DTO recibido. El snapshot estático histórico permanece intacto y congelado en `ORIGINAL`; navegador y servidor comparten las reglas.

## API y unidades

- `savingSchema`, `SavingsInput`, `createSavingsInput(sector?)`, `calculateSavings(input)` → `SavingsResult`, `kind: 'ahorro'`.
- `typicalTaskHours(input: Pick<SavingsInput, 'sector' | 'employees' | 'intensity'>, taskId: number)` → **horas de equipo/mes estimadas**, nunca horas por persona ni una medición. Un identificador de tarea inexistente devuelve cero. Esta es la referencia central para el formulario y el cálculo sin procesos aportados; mostrarla o editarla en la UI no debe convertirla automáticamente en una medición.
- `savingsQuickSummary(result: SavingsResult)` → `{ hoursMonthly: { conservative, likely }, annualTimeValue: { conservative, likely }, startingProcesses: [{ id, name }], firstStep, usesTypicalProcesses }`. Los identificadores son `String(task.id)`, de `'0'` a `'7'`.
- `cyberSchema`, `CyberInput`, `CYBER_QUESTIONS`, `calculateCyber(input)` → `CyberResult`, `kind: 'ciberseguridad'`.
- `paidDiagnosticSchema`, `PaidDiagnosticInput`, `calculatePaidDiagnostic(input)` → `PaidDiagnosticResult`, `kind: 'diagnostico'`, estado `borrador-sin-cobro`.
- `SECTORS`, `MATURITY_DIMENSIONS`, `PAID_BLOCKERS`, `PAID_SECTOR_QUESTIONS`, `REFERENCE_SOURCES` para formularios y explicaciones.
- `DiagnosticResult`, `diagnosisDraft(result)` y `diagnosticReport(result, now?)` → `ReportDocument` M11. El modelo no importa el renderer PDF.

Los DTO son estrictos, acotados y sin coerción numérica. Se rechazan NaN, infinitos, campos extra, identificadores y orígenes duplicados y horas incompatibles con la plantilla. `usesTypicalProcesses` se conserva en el resultado porque la UI puede no disponer de la entrada original; es `true` solo si `processes` está vacío. Una fila aportada con cero horas sigue siendo una entrada explícita y no activa defaults.

## Calibración ilustrativa de procesos típicos

**No existe evidencia empírica nueva para calibrar los volúmenes de estas empresas.** La referencia siguiente es una decisión editorial prudente para mostrar un ejemplo, no una media sectorial validada, percentil, intervalo estadístico ni compromiso de ahorro. Se ha elegido un recorte explícito en lugar de conservar como supuesto invisible la captura de 216,5 h/mes del snapshot de una asesoría de diez personas.

Para cada sector, sean `hᵢ` las horas semanales de equipo del snapshot histórico, `N` las personas e `I` la intensidad:

```text
wᵢ = hᵢ × 0,20 × (N / 10) × I
C = N × 40 × 0,10
f = min(1, C / Σwᵢ)
horas típicas mensuales de la tarea i = wᵢ × f × 4,33
```

El 20 % del snapshot y el techo del 10 % de la capacidad semanal son **supuestos ilustrativos**, no coeficientes observados. El segundo limita el conjunto de procesos, no cada fila por separado. Las tareas mantienen sus pesos relativos; no se añade otra multiplicación por empleados. Con intensidad fija, el techo y las horas escalan linealmente con `N`, de modo que la referencia es monótona para 1, 5, 10 y 25 personas. La capacidad física total sigue siendo `N × 40 × 4,33` h/mes.

Se elige `0,20` para reducir de forma transparente un 80 % la base orientativa excesiva conservando sus pesos; no se sostiene que ese factor sea estadísticamente correcto u óptimo. La base de **diez personas** procede de la normalización del prototipo (`hᵢ × N/10`), no de una plantilla mínima ni de diez personas adicionales. No hay nuevas tarifas o importes financieros manuales detrás de este recorte.

En S2, con diez personas e intensidad 1, captura pasa de **216,5 a 43,3 h/mes de equipo**, antes de atribuir ningún ahorro de IA. El conjunto de ocho procesos pasa a 139,426 h/mes; esta cifra tampoco es una medición. Con intensidad 1,5 se activa el techo conjunto en S2. No se ajustan adopción, captura, costes ni umbrales para compensar la menor base o forzar rentabilidad.

Ejemplo principal: **S2, Asesorías y despachos (fiscal, laboral, contable, jurídico)**, tarea 0, captura de facturas, tickets y justificantes; intensidad 1. S1 no es asesoría: es Clínicas privadas; su tarea 5 es facturas de proveedores y tickets.

| Personas | S2: captura, h/mes estimadas | S1: facturas de proveedores, h/mes estimadas |
| ---: | ---: | ---: |
| 1 | 4,33 | 0,6928 |
| 5 | 21,65 | 3,464 |
| 10 | 43,3 | 6,928 |
| 25 | 108,25 | 17,32 |

Son horas de equipo de un **ejemplo estimado**, no ahorro de IA, mediciones ni evidencia sectorial. El caso principal se identifica por su nombre real y no se intercambian los identificadores de sector.

`SECTORS.tasks.hoursPerWeek` refleja esta misma referencia ilustrativa para diez personas e intensidad 1. Los volúmenes orientativos disponibles se reducen también al 20 %; los minutos por unidad, las preguntas y el snapshot histórico permanecen intactos. No se crean volúmenes donde faltaban. Para otras plantillas/intensidades se usa `typicalTaskHours`, no estos metadatos estáticos.

Si no se aportan procesos, se presenta una sola vez en cada borrador/PDF: **«Ejemplo con datos típicos de tu sector; añade tus procesos para afinar»**. Las filas se identifican como base estimada, sin inventar una ubicación pendiente por tarea. La UI debe permitir introducir horas propias y distinguirlas del ejemplo.

Si se aporta al menos un proceso, **sustituye por completo** la referencia: horas semanales = horas mensuales aportadas / 4,33; tareas omitidas = cero. No se aplica ni el recorte, ni el techo ilustrativo, ni la intensidad, ni el factor de plantilla a horas aportadas. Solo se conserva la validación física del DTO; no se recortan silenciosamente mediciones válidas.

Para una futura calibración defendible hacen falta registros anonimizados de tiempo y volumen, muestras representativas de actividad normal y estacional, revisión/excepciones, funciones ya automatizadas y ausencia de doble conteo. Hasta disponer de ellos, se mantiene la etiqueta de supuesto y se prefiere medir el proceso real. No se incorporan resultados de proveedor como datos de la empresa.

## Fórmulas financieras conservadas

Se conservan **4,33 semanas/mes (~52/año)** para reproducir el XLSX con procesos aportados; no se cambia silenciosamente a 46 semanas. Los volúmenes deben ser medias representativas, no semanas pico.

Capacidad mensual estimada = horas × porcentaje técnico de tarea/escenario × adopción × aprovechamiento. Adopción base prudente/probable/optimista = 35/60/80 %, multiplicada por `(0,75 + 0,5 × madurez/100)`, con máximo 1. Captura = 25/50/70 %, limitada por la declarada si existe. Rampa = 10/6/4 meses; inicios de fase = meses 1/4/7. La fecha deseada de empezar expresa intención y no cambia el calendario del motor.

Se conservan porcentajes técnicos de las ochenta tareas, costes históricos por perfil, tarifa, cambio, factor de tamaño 0,8–2, modos externo/mixto/guiado, formación, gestión del cambio 20 %, contingencia 15 %, sobrecoste prudente 25 %, licencias, consumo, mantenimiento y gobierno. La selección sigue usando valor/coste a 36 meses ≥1,2; con presupuesto positivo conserva el prefijo voraz por ratio que cabe en año 1 y señala selecciones por debajo del umbral. Un cambio de plan al cambiar la plantilla puede romper monotonicidad del resumen seleccionado: la garantía de monotonicidad anterior se refiere a la base típica, no a la selección financiera.

Las curvas, cascadas, negativos, caja, netos, ROI y recuperación no se recalibran. **Cambian los resultados financieros de ejemplos sin mediciones porque cambia su entrada de horas**, no las fórmulas. El inventario no es necesario para calcular procesos.

### Resumen compartido de UI y PDF

`hoursMonthly.conservative/likely` toma `scenarios.pru/pro.hoursMonthly`: capacidad del plan tras adopción y aprovechamiento, en régimen; no potencial técnico ni horas previas al aprovechamiento, ni promesa del primer año.

`annualTimeValue.conservative/likely` toma `scenarios.pru/pro.timeValueYear1`: suma del valor mensual de los primeros doce meses de curva, con rampa y calendario. **No** usa software, caja, neto, potencial técnico bruto, `annualConservative/annualLikely` ni doce veces el valor mensual en régimen.

Se ofrecen **hasta tres** procesos del plan con horas base y capacidad cuantificada positivas. Se ordenan por prioridad alta/media/baja, fase más temprana, mayor capacidad mensual estimada y, en empate, identificador. No se rellenan huecos con tareas omitidas, a cero, fuera del plan o exclusivamente sin IA. Si no hay candidatos, el primer paso invita a medir y comparar sin IA, sin inventar una recomendación de compra. El helper no muta el resultado.

El PDF usa exactamente `savingsQuickSummary`; muestra primero rango de horas/mes, valor del tiempo €/año prudente–probable, procesos de inicio y primer paso. M11 imprime las secciones antes de las tablas. Las tablas de procesos preceden a las tablas financieras. Cada proceso con horas positivas conserva una alternativa descriptiva **Sin IA** y otra **Con IA**. El aviso de ahorro convencional no medido y las cautelas sobre revisión/rampa se explican una vez, no se anexan a cada alternativa. El inventario de programas es una sección opcional posterior a los procesos. Las etiquetas públicas usan horas/mes u horas/año; los nombres de campos internos se conservan por compatibilidad.

## Otras adaptaciones y límites

- España/EUR; personas 1–250 e intensidad 0,5–1,5. No se cambian límites ni guardas de entorno.
- Precios, tarifa, costes por perfil y cambio son referencias históricas, no revalidadas. Inversión, netos y payback son simulaciones condicionales, no oferta ni ROI definitivo. Sin presupuesto positivo los ratios ROI permanecen `null`.
- Un proceso exclusivamente `sin-ia` no recibe ahorro ni costes de IA. Cero en ese escenario no prueba ausencia de mejoras convencionales. Con volumen cero no se generan costes, valor ni payback ficticios.
- Un asistente compatible ya pagado evita recomprar esa licencia, no vuelve gratuitas las demás herramientas o consumos. Se conserva `copilotPaid`.
- Caja solo por extras/subcontratación o contratación evitada, con destino e importe declarados; se limita a ese gasto y permanece dentro del valor del tiempo. Sin importe, caja cero. Facturación por hora no se transforma en caja.
- Cuotas mensuales totales por programa, nunca por usuario. Solo uso bajo aporta rango suplementario bruto 20/40 % (regla propia explícita). No se suma a curva, neto, ROI ni caja. No hay bajas automáticas: verificar dependencias, permanencia, exportación/restauración, conservación contable y RGPD.
- `annualConservative/annualLikely` siguen siendo valor del tiempo año 1 más cuotas potenciales, un agregado bruto, no caja ni neto. `hoursConservative/hoursLikely` siguen siendo horas anuales en régimen. Se conserva su contrato, pero no son las cifras del nuevo resumen rápido.
- El original contiene doce preguntas ampliadas para cinco sectores; en los otros cinco se reutilizan las ocho preguntas de tarea. Se declara la necesidad de ampliación humana y no se inventan volúmenes faltantes.
- Madurez: seis áreas × tres preguntas 0–4 o desconocido; cada área necesita dos respuestas conocidas y solo se promedian las seis si todas están evaluadas. En otro caso, referencia 50 expresamente no evaluada. `score` superior entero; `maturity.score` conserva precisión.
- El diagnóstico produce borrador en tres fases, riesgos y criterios de parar. Respuestas libres no crean finanzas. No es compra, pago, correo ni dictamen revisado.

## Ciber e informes seguros M11

Ciber conserva quince controles ponderados: sí=0, parcial=0,5 y no/no sé=1. Copias, restauración y MFA: una ausencia/desconocimiento impone mínimo 50; dos, mínimo 75. Tres recomendaciones y advertencia de que riesgo bajo no garantiza seguridad. No se ejecutan pruebas técnicas ni análisis de vulnerabilidades.

Los autoinformes mantienen `buildSafeReport`, sensibilidad declarada `public`, audiencia `internal` y **`canReadPayroll=false`**, exclusivamente para el DTO local. La audiencia evita que la heurística cliente descarte recomendaciones benignas sobre contraseñas o coste; no concede acceso a fuentes. Si un nombre arbitrario de programa activa el filtro de información de personas, se devuelve error explícito: no se exporta un informe mutilado ni se elevan permisos.

Se conservan oferta opcional de 100 € + IVA, descuento en 60 días, sesión de 30 minutos con David, ausencia de cobro automático y caso IO sin cifras. La frase pública de revisión es **«Un consultor de Internet Operadores revisa tu caso antes de la sesión»**. No se presenta el cálculo como una revisión profesional ya realizada. Ciber mantiene `/cero-riesgos`.

La extensión del borrador cambia al eliminar duplicados, no por recortes silenciosos. Se mantiene el contenido financiero completo de 36 meses y los límites de almacenamiento y cuerpo existentes; este cambio no modifica backend, DB, perfiles ni permisos.

## Pruebas y diferencias autorizadas frente al original

`tests/m17-qa-model.test.ts` comprueba referencia central, monotonía por 1/5/10/25 personas en diez sectores, las ochenta tareas, techo ilustrativo y físico, captura S2 de diez personas a 43,3 h/mes, sustitución por procesos aportados, resumen compartido, advertencias únicas, alternativas, borrador/PDF real y rechazo de informes filtrados. Comprueba además fixtures financieros originales con **horas aportadas**, incluidos resultados negativos, y coherencia de cascadas y curvas. No necesita nuevas fuentes ni servicios externos.

El oráculo congelado de `tests/m17-model.test.ts` llamado `equivalencia con motor original: diez sectores y tres escenarios` ya no describe los nuevos defaults sin mediciones. No debe regenerarse para aparentar equivalencia: puede conservar sus cifras originales usando explícitamente las horas históricas de equipo como procesos aportados. La prueba XLSX de once personas ya aporta procesos y debe conservar sus cifras. También quedan obsoletas las expectativas de nombres personales y de la nota convencional pegada a cada alternativa. La adaptación de pruebas existentes corresponde al coordinador; no se han editado ni ejecutado en esta tarea.
