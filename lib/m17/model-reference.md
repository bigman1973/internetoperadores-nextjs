# M17: modelo local y trazabilidad

## Fuente y ámbito

`model.ts` porta el snapshot de España de `simulador-ia.html` y las fórmulas de `Modelo_calculo_Simulador_IA.xlsx` facilitados, con fecha de referencia **25-11-2026**. Incluye diez sectores, ochenta tareas, sus porcentajes técnicos y paquetes de implantación, perfiles, seis dimensiones de madurez y preguntas sectoriales disponibles. `diagnostico.html`, `Propuesta_Implantacion.md` (contenido HTML) e `informe_ejemplo.pdf` orientan oferta, estructura, cautelas y revisión humana. No son validación de precios vigentes ni de afirmaciones legales.

La ejecución no lee esos archivos, fuentes internas, nóminas ni bases de datos. No llama a IA generativa, APIs o terceros. Solo procesa el DTO recibido. El snapshot estático queda dentro de `model.ts` para que navegador y servidor compartan exactamente las reglas.

## API

- `savingSchema`, `SavingsInput`, `createSavingsInput(sector?)`, `calculateSavings(input)` → `SavingsResult`, `kind: 'ahorro'`.
- `cyberSchema`, `CyberInput`, `CYBER_QUESTIONS`, `calculateCyber(input)` → `CyberResult`, `kind: 'ciberseguridad'`.
- `paidDiagnosticSchema`, `PaidDiagnosticInput`, `calculatePaidDiagnostic(input)` → `PaidDiagnosticResult`, **`kind: 'diagnostico'`**, estado `borrador-sin-cobro`.
- `SECTORS`, `MATURITY_DIMENSIONS`, `PAID_BLOCKERS`, `PAID_SECTOR_QUESTIONS`, `REFERENCE_SOURCES` para formularios y explicaciones.
- `DiagnosticResult`, `diagnosisDraft(result)` y `diagnosticReport(result, now?)` → `ReportDocument` M11. El PDF se importa de M11 únicamente desde la UI al pedir descarga; el modelo no importa su renderer.

La forma detallada de los DTO está en los tipos y esquemas exportados de `model.ts`. Todos los esquemas son estrictos, acotados y sin coerción numérica; se rechazan NaN, infinitos, campos extra, identificadores duplicados, orígenes duplicados y horas incompatibles con la plantilla.

## Fórmulas conservadas

Se conserva **4,33 semanas/mes (~52/año)** del original para reproducir el XLSX, en lugar de cambiar silenciosamente a 46 semanas. Los volúmenes deben ser medias representativas del año, no semanas pico.

Horas/mes = horas/semana × 4,33. Cuando no se declaran procesos, la base de diez personas se escala por plantilla e intensidad. Cuando se declaran, **sustituyen** la base típica: las tareas omitidas quedan a cero.

Horas útiles = horas × porcentaje técnico de tarea/escenario × adopción × aprovechamiento. Adopción base prudente/probable/optimista = 35/60/80 %, multiplicada por (0,75 + 0,5 × madurez/100). Captura = 25/50/70 %, limitada por la declarada si existe. Rampa = 10/6/4 meses. Inicios de fase = meses 1/4/7. La fecha deseada de empezar solo expresa intención, como en el original.

Se conservan factor de tamaño 0,8–2, modos externo/mixto/guiado, formación, gestión del cambio 20 %, contingencia 15 %, sobrecoste prudente 25 %, licencias, consumo, mantenimiento y gobierno. La selección usa valor/coste a 36 meses ≥1,2; con presupuesto positivo se conserva el prefijo voraz por ratio que cabe en año 1, señalando iniciativas por debajo del umbral.

Los tests contienen un oráculo independiente congelado del motor JS original para **diez sectores × tres escenarios**, además de coherencia de cascadas y curvas. No necesitan los archivos fuente originales en CI.

## Adaptaciones prudentes y límites

- España/EUR únicamente; personas 1–250 y repetitividad 0,5–1,5 conforme al formulario original. El inventario es opcional y no sustituye procesos.
- Precios, tarifa, costes por perfil y cambio son **referencias históricas** del material suministrado; no se han revalidado. Inversión, netos y payback son simulaciones condicionales, no oferta ni ROI definitivo. Sin presupuesto positivo los ratios ROI se devuelven `null`, con aviso de faltante.
- Si el proceso se declara exclusivamente `sin-ia`, no se le atribuyen ahorro ni costes de IA. Se muestran alternativas convencionales y funciones ya pagadas antes de comprar.
- Con volumen cero no se generan costes, valor ni payback ficticios. Un asistente compatible ya pagado evita recomprar esa licencia, no vuelve gratuitas las demás herramientas o consumos.
- Caja solo por extras/subcontratación o contratación evitada y con **importe declarado**; se limita a ese gasto y permanece dentro del valor del tiempo. Sin importe, caja cero con explicación. Facturar por hora no se transforma en ahorro de caja.
- Las cuotas mensuales son **totales por programa**, nunca por usuario. Solo uso bajo aporta un rango suplementario bruto 20/40 % (regla propia explícita, no inferida del XLSX). No se suma a curva, neto, ROI ni caja hasta verificarlo. Candidatos no son bajas: revisión humana, dependencias, permanencia, exportación/restauración, conservación contable y RGPD.
- `annualConservative/annualLikely` son potencial **bruto**: valor del tiempo año 1 tras rampa más cuotas potenciales. No son caja ni neto. `hours*` son horas útiles anuales en régimen, no promesa del primer año. `score` ahorro es porcentaje de capacidad de las tareas liberado por el plan, no madurez ni lead scoring.
- El original contiene doce preguntas ampliadas para cinco sectores; en los otros cinco se reutilizan las ocho preguntas de tarea y se declara la necesidad de ampliación humana. Si falta una pregunta de volumen, se pide medir horas mensuales sin inventar volumen o minutos por unidad.
- Madurez: seis áreas × tres preguntas 0–4 o desconocido. Se evalúa cada área con al menos dos respuestas conocidas; solo se promedian si están evaluadas las seis. De lo contrario, referencia 50 claramente **no evaluada**, como en el original.
- El diagnóstico produce borrador en tres fases, riesgos y criterios de parar. Respuestas libres orientan la revisión humana, no inventan finanzas. No es compra, pago, correo ni dictamen revisado.

## Ciber y M11

Ciber: quince controles ponderados, sí=0, parcial=0,5 y no/no sé=1. Copias, restauración y MFA no se diluyen: una ausencia/desconocimiento impone mínimo 50; dos, mínimo 75. Tres recomendaciones priorizadas y advertencia de que riesgo bajo no garantiza seguridad. No se ejecutan pruebas técnicas ni análisis de vulnerabilidades.

Los autoinformes usan `buildSafeReport`, sensibilidad declarada `public`, audiencia `internal` y `canReadPayroll=false`, exclusivamente para el DTO local. La audiencia evita que la heurística cliente descarte recomendaciones benignas sobre contraseñas o coste; no concede acceso a fuentes. La etiqueta confidencial que M11 derive es conservadora. Si un nombre arbitrario de programa activa el filtro de información de personas, se devuelve error explícito y **no** un PDF mutilado ni se eleva el permiso.

Los informes conservan resumen, supuestos, límites, tres recomendaciones, alternativas por tarea, escenarios/cascadas/curvas, oferta opcional 100 € + IVA con descuento en 60 días y caso IO sin cifras. Para ciber, la ruta complementaria existente es `/cero-riesgos`.

La oferta final explicita sesión de 30 minutos con David y revisión prevista de Víctor con apoyo de Claude bajo responsabilidad humana. Esto no describe una llamada del modelo a Claude ni una revisión ya realizada. `score` superior se redondea a entero para persistencia; `maturity.score` conserva precisión en el motor.

Integración: `diagnosisDraft` conserva contenido y tablas, por lo que una base de ahorro supera 35 mil caracteres y un diagnóstico ronda los 43 mil. Backend, CHECK SQL y editor admiten hasta 100.000 caracteres sin recortar. El cuerpo privado autenticado se limita a 700.000 bytes para incluir escapes JSON; el formulario público conserva su límite de 49.152 bytes.
