# M17 · Herramientas públicas y diagnósticos, solo staging

## Estado de esta calibración

La corrección del resumen a cuatro cifras cuenta con regresión local nueva: **164/164 PASS**, seis subcasos de navegador y siete resultados TAP, tres casos a 390/1280 px y tres PDF descargados realmente. Se comprueban cuatro bloques, redondeo solo visual, detalle cerrado por defecto, apertura con foco y cierre. La API del navegador es simulada, no QA autenticada. **Preview y Stage de este recorte aún requieren sus recibos reales.** Producción permanece cerrada por código.

La secuencia autorizada es implementar, comprobar Preview y después Stage, sin esperar una revisión previa. Solo se marca cada paso como completado al contar con su resultado real. La publicación se acredita con build/CI, fusión normal por A4 y SHA final READY; esta corrección no requiere repetir DDL, variables, perfiles ni historial de la entrega inicial.

PR62 y los resultados anteriores pertenecen a la entrega histórica. No se presentan como validación de la calibración nueva. Tampoco se crean entradas de historial nuevas desde esta tarea documental.

## Calibración de procesos típicos

Sin procesos propios, la base repetitiva mensual se calcula así:

```text
C = personas × 40 × 4,33
R = C × min(1, 0,20 × intensidad)
Hᵢ = R × horas originales de la tarea i / suma de horas originales del sector
```

El **20 % de capacidad es una hipótesis común explícita**, no una media validada de España ni un porcentaje observado por sector. Se elimina el recorte anterior del 20 % del snapshot y su techo del 10 %. Los pesos originales distribuyen `R` entre tareas. No se alteran los porcentajes técnicos, la adopción, el aprovechamiento ni las fórmulas financieras para forzar una franja de resultado.

Las horas propias sustituyen por completo esa referencia. No se escalan por plantilla ni intensidad; las tareas omitidas valen cero. Un cero explícito no reactiva defaults. La validación física se conserva, sin recortar mediciones válidas.

El resumen presenta una única línea: «Estimación con datos típicos del sector; no es una garantía. Ver cómo lo calculamos». Con horas propias dice «las horas que habéis indicado». El detalle completo queda plegado; el enlace lo abre y enfoca su encabezado. Los tres casos siguientes son **fixtures solicitadas, no datos reales de empresas**. Usan intensidad 1 y M365, sin presupuesto, procesos ni programas:

| Fixture | Base repetitiva h/mes | Horas liberadas F h/mes | Equivalencia F anual en régimen, EUR | Horas reutilizables U h/mes | F año 1, horas | Valor U año 1, EUR | Régimen prudente/probable |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| S2 asesoría, 10 personas | 346,4 | 12,877043–53,896398 | 3.375,538529–14.119,196933 | 3,219261–26,948199 | 59,264522–349,519752 | 319,170773–3.774,838013 | 16 / 12 |
| S4 comercio, 5 personas | 173,2 | 6,81975–23,382 | 1.695,820898–5.737,552137 | 1,704938–11,691 | 37,671–170,911286 | 201,660502–1.789,975372 | 13 / 9 |
| S6 logística, 30 personas | 1.039,2 | 46,514192–154,081385 | 11.040,522149–36.686,355626 | 11,628548–77,040692 | 187,105962–904,703538 | 935,028997–9.043,977676 | 16 / 12 |

La referencia completa, el potencial técnico y los tres contrastes publicados constan en `lib/m17/model-reference.md`. NBER/Dinamarca, Fed y UK GDS aportan poblaciones y denominadores distintos; no validan el 20 % español ni generan nuevos coeficientes sectoriales. Las etiquetas prudente/probable no expresan probabilidades.

## Resumen compartido y finanzas seleccionadas

El resumen principal de pantalla/PDF empieza por cuatro cifras: base repetitiva mensual, horas F ahorrables al mes en régimen, euros F anuales en régimen y horas F del año 1 con arranque. Incluye todas las filas cuantificadas. Conserva hasta tres procesos de inicio y el primer paso.

El nuevo `annualRegimeTimeValue` suma `task.hoursFreedMonthly × task.hourlyCost × 12` en prudente y probable. Cada `hourlyCost` guarda `costH(task.prof)`, incluido `advanced.hourlyValue` si se declara. No se divide por U: captura cero conserva el coste, F, su rampa y esta equivalencia anual. El valor F no depende del plan ni aplica captura o rampa; es equivalencia de capacidad, no caja ni ahorro neto.

`annualTimeValue` conserva su significado: `U × coste-hora del perfil`, con rampa en el año 1, excluyendo software, caja y costes. `planAnnualTimeValue` conserva el año 1 U del plan. El PDF traslada el detalle anterior a interpretación: técnico, U, media del año 1, meses seis/doce, mes de régimen, valor U año 1 y resumen financiero seleccionado. Los supuestos completos y el detalle por tarea permanecen.

`savingsQuickSummary` publica `repetitiveHoursMonthly`, `technicalHoursMonthly`, `hoursMonthly` (`F` total), `reusableHoursMonthly` (`U` total), `hoursYear1`, `averageHoursMonthlyYear1`, `hoursMonth6`, `hoursMonth12` y `regimeFromMonth`. Sus campos `planHoursMonthly` y `planAnnualTimeValue` conservan el alcance legacy seleccionado. No deben intercambiarse con las métricas totales.

El helper conserva hasta tres procesos de inicio **dentro del plan existente**, con horas base y reutilizables positivas. No rellena huecos con tareas omitidas, a cero, exclusivamente sin IA o fuera del plan. Conserva `firstStep` y `usesTypicalProcesses`. Con presupuesto insuficiente puede haber oportunidad total y ningún proceso dentro del plan; no se inventa una compra recomendada.

La rampa sigue siendo 10/6/4 meses, con fases que empiezan en los meses 1/4/7. La primera fase alcanza régimen en el mes 10 prudente y en el 6 probable. El conjunto puede necesitar más: se informa el primer mes de régimen completo de las fases activas. No se promete universalmente todo el ahorro en 6–12 meses. `hoursYear1` y los meses seis/doce usan `F` con esa rampa, no doce veces el régimen.

Los 53,9 h/mes `F` totales del ejemplo S2 no son equivalentes a una cifra anterior cercana a 2,4 h/mes `U` seleccionadas. Cambian la base ilustrativa y el alcance del resumen. La equivalencia F se muestra en euros, pero las finanzas siguen usando U del plan seleccionado. No se incorpora esa equivalencia ni la oportunidad fuera del plan como ingreso de las curvas.

Snapshot, fórmulas, oráculos literales, tolerancias, XLSX de once personas, negativos, rampa, caja, ROI, recuperación y licencia ya pagada se conservan. Los agregados legacy `annualConservative/annualLikely`, `hoursConservative/hoursLikely` y `timeValueConservative/timeValueLikely` siguen su contrato histórico seleccionado. El inventario es opcional y suplementario; su rango bruto no entra en curvas, caja ni ROI.

## Texto público e informes seguros

La web y los autoinformes no identifican a los revisores en sombra. La oferta conserva sesión de 30 minutos con David, 100 € + IVA y descuento en 60 días. La frase es «Un consultor de Internet Operadores revisa tu caso antes de la sesión». El aviso inicial mantiene «Estimación, no garantía» y «No metas datos personales ni contraseñas»; el método y los límites completos siguen disponibles.

Los procesos aparecen antes que el inventario opcional. Las alternativas Sin IA/Con IA se presentan una vez por fila. La mejora convencional no cuantificada queda pendiente de medición; técnico de IA cero no se convierte en imposibilidad de mejorar ni en un ahorro convencional auxiliar inventado.

M11 mantiene audiencia `internal`, sensibilidad `public` y `canReadPayroll=false` para el DTO local. Un nombre que active el filtro de información de personas provoca error explícito: no se exporta un PDF mutilado ni se amplía el permiso. Los tres PDF se pueden descargar sin facilitar correo.

La revisión visual detectó decimales internos demasiado largos que invadían las columnas, aunque todas las palabras seguían dentro de la página. Se conserva ese fallo y se corrige únicamente en `diagnosticPdfReport`: primero obtiene el informe seguro y luego crea una copia de presentación congelada con dos decimales. No cambia M11, el cálculo, el borrador ni el DTO preciso. Las nuevas regresiones y las tres descargas reales comprueban la corrección; la tabla se ha vuelto a inspeccionar visualmente.

## Rutas existentes de M17

| Ruta | Contenido |
| --- | --- |
| `/herramientas-gratis` | Entrada a los dos tests y a la solicitud de diagnóstico. |
| `/herramientas-gratis/ahorro-ia` | Simulador, procesos primero, inventario opcional. |
| `/herramientas-gratis/ciberseguridad` | Quince preguntas, riesgo y tres recomendaciones. |
| `/herramientas-gratis/diagnostico` | Madurez en seis áreas, preguntas sectoriales y plan en tres fases. |
| `/admin/crm/diagnosticos` | Bandeja privada, borrador editable, revisión y auditoría. |
| `POST /api/public/diagnosticos` | Captación opcional con consentimiento RGPD explícito. |
| `GET /api/admin/crm/diagnosticos` | Lista paginada o detalle, con permisos vivos. |
| `PATCH /api/admin/crm/diagnosticos` | Edición o revisión explícita, con versión y auditoría atómicas. |

Esta calibración no modifica menú, Header, footer ni otras páginas públicas. Las rutas M17 son dinámicas y noindex en Preview/staging. Privacidad y el enlace complementario de ciber reutilizan `/politica-privacidad` y `/cero-riesgos`.

## Comprobación pública y autenticada

1. Abrir móvil de 390 px y escritorio. Completar ahorro sin procesos, con horas propias y con una fila explícita a cero. Comprobar que no se reactivan defaults ni se rellenan tareas omitidas.
2. Contrastar S2/10, S4/5 y S6/30 con las fixtures. Revisar las cuatro cifras principales: repetitivo, F mensual régimen, equivalencia F anual régimen y F año 1. Comprobar el detalle técnico/U/rampa en método/interpretación y el override de 40 EUR/h también con captura cero. El resumen principal puede incluir fuera del plan; los procesos de inicio no.
3. Revisar diez sectores, ofimática, asistente ya pagado, intensidad, presupuesto, destino de horas y ajustes. Comprobar inversión, recuperación nullable, negativos, cascada y curva seleccionada de 36 meses. Las cuotas de programas son totales mensuales.
4. Descargar los tres PDF M11 sin email. Verificar contenido íntegro, alternativas, texto legible y separación de oportunidad total, plan seleccionado y caja. Probar el error de filtro sin elevar permisos.
5. Verificar caja cero cuando faltan importes de extras o contratación evitada, aunque se elija ese destino. El ahorro convencional sigue pendiente. Los precios históricos no son tarifas actuales.
6. Completar ciber con desconocidos en copias, restauración y MFA. Deben elevar el riesgo y mantenerse tres recomendaciones y Cero Riesgos.
7. Completar diagnóstico: seis áreas y sector, datos/riesgos, cuándo parar, fases, inversión y ROI condicional. La solicitud no compra ni cobra; el cálculo no acredita una revisión humana ya realizada.
8. Con datos autorizados en staging, comprobar que no se envía contacto/respuestas antes del consentimiento. Reintentar conserva una sola solicitud. No hay newsletter, correo automático ni cobro.
9. En bandeja, usar solo permisos existentes. Probar edición concurrente, conflicto 409 sin pérdida local, auditoría y reapertura que invalida la aprobación anterior. David no recibe permisos nuevos.

La QA autenticada corresponde exclusivamente a Víctor/Claude. Los agentes no usan credenciales ni bypass de acceso. Las pruebas con componentes, sesión o API sintéticos se identifican como tales. Esta comprobación no es una confirmación previa exigida para iniciar Preview y Stage.

## Entorno, límites y SQL existentes

`m17Enabled` exige `VERCEL_ENV=preview`, referencia `staging` o rama M17, `FINANCE_STAGING_SANDBOX=1` y conexión PostgreSQL a base y rol `io_staging_finanzas`. Rechaza indicadores financieros de producción activos y `IO_PRODUCTION_READ_ONLY=1`. `M17_ENABLED=0` apaga; ningún flag enciende producción. Esta corrección no crea ni cambia variables.

La excepción de `lib/m17/boundary.ts` permite solo el POST público y PATCH privado M17. Exige HTTPS, origen exacto de staging o despliegue/alias Vercel M17, JSON y `sec-fetch-site=same-origin`. Rechaza query, actuación, Server Actions, métodos y rutas vecinas. No desactiva `FINANCE_DEPLOYMENT_READ_ONLY` ni evita controles de perfil, sesión o V/E/C.

La captación exige consentimiento versionado, honeypot vacío y tiempo mínimo. El servidor valida el esquema y recalcula; no acepta resultados del cliente. El límite PostgreSQL sigue siendo cinco envíos por origen en quince minutos y cien globales, con hash temporal sin IP en claro ni fallback local. El cuerpo público admite 49.152 bytes.

El borrador completo conserva su capacidad de 100.000 caracteres y el cuerpo privado autenticado de 700.000 bytes. Los permisos E/C se verifican de nuevo en el handler. Sin permisos, la bandeja permanece cerrada. No se recorta texto para encajar el informe.

La migración histórica es `prisma/migrations/20261225093000_m17_diagnosticos/migration.sql`. M9 conserva su aplicación y recibo iniciales. Esta calibración no ejecuta ni crea DDL, usuarios, grants, datos financieros ni escrituras ISP. No se repite `migrate deploy`, `db push` ni el historial inicial 1391–1393 o el fix 1398. El nuevo historial se tramita por M9 tras SHA final staging READY, con deduplicación real, COMMIT y lectura posterior.

## Validación reproducible de la calibración

### Recorte del resumen de cuatro cifras

Comando focal ejecutado:

```sh
pnpm exec tsx --test tests/m17-calibration.test.ts tests/m17-model.test.ts
```

Resultado local: **48/48 PASS** (19 de calibración y 29 del modelo original). Las ocho regresiones añadidas cubren los tres valores F con sumas independientes por perfil, override 40 EUR/h y captura cero, F/rampa intactos, fuera del plan sin contaminar finanzas, propios/omitidos/cero/convencional y orden de las cuatro cifras del PDF con detalle conservado. El oráculo original, XLSX, negativos y PDF real M11 pasan sin editar sus pruebas ni tolerancias.

La entrega completa incluye el resumen UI de cuatro bloques, unidades «h al mes», método plegado en ahorro y diagnóstico, tres procesos y primer paso. La regresión integrada nueva es **164/164 PASS**. Las dos expectativas PDF antiguas se sustituyen por el orden explícito de las cuatro métricas y la conservación del valor U en el detalle; los oráculos financieros no cambian. Se conserva el primer fallo de foco y se corrige la navegación nativa del enlace, manteniendo estricta su prueba. Ciber, M11 y `diagnosticPdfReport` permanecen intactos.

Los seis subcasos de navegador finales pasan: tres casos a 390/1280 px, detalle cerrado/abierto/cerrado, tres fuentes completas y tres PDF reales, con API simulada e idempotencia conservadas. Capturas finales y PDF inspeccionados localmente. El chequeo estricto focal sigue mostrando únicamente los dos errores heredados de Área 4, cero M17. No se declara verde global. El build y la publicación finales se acreditan fuera de esta guía con sus recibos posteriores.

### Validaciones anteriores; no recibos de este recorte

Comando focal anterior de la calibración:

```sh
pnpm exec tsx --test tests/m17-qa-model.test.ts tests/m17-calibration.test.ts
```

`m17-qa-model` conserva literalmente `ORIGINAL_WEEKLY`, `ORIGINAL_EXPECTED` y la fixture XLSX de once personas. `m17-model.test.ts` permanece sin cambios. No se amplían tolerancias, se regeneran golden ni se convierten negativos en positivos para cuadrar los defaults.

La nueva cobertura contrasta las tres fixtures, los diez sectores y ochenta referencias, la base de capacidad, horas propias, ceros, técnico/`F`/`U`, oportunidad fuera del plan, procesos de inicio dentro del plan, rampa, año 1, meses seis/doce, inventario, caja, PDF real y filtro seguro.

Ejecución focal anterior del 25/12/2026: **29/29 PASS**, con once tests de calibración y dieciocho de QA. La regresión integrada anterior dio **154/154 PASS**, incluidas dos pruebas de presentación PDF. Se conservan los logs fallidos de expectativas de etiquetas anteriores y de la llamada previa del botón PDF. Se adaptaron a aquella semántica y se reforzó el contraste numérico sin cambiar oráculos, tolerancias ni negativas.

| Comprobación anterior | Estado registrado; no valida este recorte |
| --- | --- |
| Tests focales de la calibración integrada | 29/29 PASS local, con el comando anterior; no acredita UI desplegada. |
| Regresión completa M17 y PDF/UI coordinada | 154/154 PASS local. Originales/XLSX11, negativos, perfiles, filtros y controles intactos. |
| Navegador y PDF | Seis subcasos / siete TAP PASS; tres casos a 390/1280 px, tres descargas PDF reales, geometría de página y revisión visual de columnas. API simulada, no QA autenticada. |
| Build/CI | Primer build exit 0; se repite tras el ajuste visual PDF antes del push. El resultado final consta en la PR. |
| Preview | Pendiente de URL, SHA y comprobación reales. |
| Stage | Pendiente del paso posterior y recibo real. |

Las cifras históricas de pruebas iniciales o del fix anterior —incluidos los 47 tests de una ejecución previa— no acreditan un PASS nuevo. La QA de navegador histórica era sintética, con API simulada; no acreditaba Next desplegado ni revisión autenticada. Los resultados PostgreSQL y los historiales de la entrega inicial tampoco se repiten por esta calibración.

`pnpm build` sigue siendo obligatorio antes de cada push. El proyecto heredado omite el typecheck global en Next. El chequeo estricto focal conserva únicamente dos errores transitivos existentes de Área 4 en `section-assignments.ts:71,165`, cero M17. No se declara un verde global ni se cambia ESLint o la configuración para eludir fallos.

Los resultados financieros proceden de referencias históricas, no de datos confirmados de IO. El caso IO no incluye cifras. No hay IA generativa ejecutándose, envío externo de las respuestas, correo automático ni pago online.
