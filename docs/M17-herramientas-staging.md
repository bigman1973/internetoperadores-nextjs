# M17 · Herramientas públicas y diagnósticos, solo staging

## Estado de entrega

Desarrollo en `feat/m17-herramientas-ia`. El estado se consulta en el PR y en Vercel. La publicación se acredita con el perfil exclusivo de M9, el recibo del SQL definitivo, build/CI, fusión normal por A4 y SHA final READY real. Esta guía no sustituye esos recibos ni acredita acceso real de usuarios. Producción permanece cerrada por código.

La entrega inicial PR62 está cerrada. La corrección de la QA comunicada el 25/12 reutiliza esa rama y su perfil; no repite DDL, variables ni el historial inicial 1391–1393. La publicación del nuevo fix y su historial se acreditan por separado después de la fusión y READY reales.

## Corrección de la QA pública del 25/12

La web y los autoinformes ya no identifican a los revisores en sombra. La oferta conserva la sesión de David, 100 € + IVA y descuento en 60 días, con el texto «Un consultor de Internet Operadores revisa tu caso antes de la sesión». El aviso inicial de pantalla y PDF se reduce a «Estimación, no garantía» y «No metas datos personales ni contraseñas»; el método y los límites completos siguen disponibles, no se eliminan.

El resultado comienza con el resumen compartido de pantalla/PDF: horas por mes y valor del tiempo en el primer año, rango prudente–probable, hasta tres procesos reales del plan y primer paso. Si solo se aportan uno o dos procesos, o faltan datos para cuantificarlos, no se inventa un tercero. Después aparecen los procesos; los programas siguen siendo opcionales. Las alternativas Sin IA/Con IA se presentan una vez por fila. El ahorro convencional no medido se identifica como pendiente, nunca como imposibilidad o cero confirmado.

Sin procesos propios se muestra un único aviso «Ejemplo con datos típicos de tu sector; añade tus procesos para afinar». Las horas se identifican como ESTIMADO y se explica cómo sustituirlas por horas propias editables. Se aplica únicamente a la referencia ilustrativa un 20 % de las horas históricas, normalizado por plantilla sobre diez personas e intensidad, con techo conjunto del 10 % de capacidad semanal. Es una decisión editorial prudente, **no evidencia empírica ni una media sectorial validada**. En asesorías S2, captura para diez personas pasa de 216,5 a 43,3 h/mes de equipo; a 1/5/25 personas son 4,33/21,65/108,25. No es una cifra de ahorro. El detalle consta en `lib/m17/model-reference.md`.

Las horas aportadas sustituyen completamente la referencia y no reciben recorte, intensidad ni escalado por plantilla. Snapshot, fórmulas, oráculos financieros literales, tolerancias, XLSX, resultados negativos, rampa, caja, ROI, recuperación y licencia ya pagada se conservan.

Validación propia de esta corrección: 136/136 pruebas M17; se mantienen los primeros logs fallidos (expectativas de textos retirados y una comprobación de orden basada en una etiqueta ausente). El harness público prueba ambos tests a 390 px, API simulada, tres descargas PDF M11 reales sin email, texto íntegro y palabras dentro de los límites de todas sus páginas. Guarda capturas de formularios, resultados y primeras páginas PDF para revisión visual. No acredita Next desplegado, captación/revisión reales ni QA autenticada. El chequeo estricto focal no da errores M17 y conserva únicamente los dos errores transitivos de Área 4 ya documentados. Build y CI finales constan en el nuevo PR; no se afirma un verde global.

## Rutas nuevas

| Ruta | Contenido |
| --- | --- |
| `/herramientas-gratis` | Entrada a los dos tests y a la solicitud de diagnóstico. |
| `/herramientas-gratis/ahorro-ia` | Simulador original ampliado, procesos primero, inventario opcional. |
| `/herramientas-gratis/ciberseguridad` | Quince preguntas, riesgo y tres recomendaciones. |
| `/herramientas-gratis/diagnostico` | Madurez en seis áreas, preguntas sectoriales y plan en tres fases. |
| `/admin/crm/diagnosticos` | Bandeja privada, borrador editable, revisión y auditoría. |
| `POST /api/public/diagnosticos` | Captación opcional con consentimiento RGPD explícito. |
| `GET /api/admin/crm/diagnosticos` | Lista paginada o detalle, con permisos vivos. |
| `PATCH /api/admin/crm/diagnosticos` | Edición o revisión explícita, con versión y auditoría atómicas. |

No se modifica el menú, Header, footer ni otras páginas públicas. Las rutas nuevas son dinámicas y noindex en Preview/staging. La política de privacidad y el enlace complementario de ciber reutilizan `/politica-privacidad` y `/cero-riesgos`.

## Qué debe comprobar Víctor con Claude

1. Abrir en móvil de 390 px y escritorio. Completar ahorro con procesos propios y comparar con la referencia típica del sector. Comprobar el resumen antes de la tabla y, después, procesos, horas, origen, alternativas con/sin IA y prioridad, tanto en pantalla como en PDF.
2. Revisar los diez sectores, ofimática y asistente ya pagado, intensidad, presupuesto, destino de horas, inicio y ajustes. Comprobar los tres escenarios, inversión, recuperación nullable, cascada y curva de 36 meses. Las cuotas de programas son totales mensuales, nunca por usuario.
3. Descargar los tres PDF M11 sin facilitar correo. Revisar contenido íntegro, alternativas y límites. Un nombre que active el filtro de información de personas da un error explícito: no se genera un PDF recortado ni se amplía el permiso de nóminas.
4. Comprobar que tiempo recuperado y caja se distinguen. Sin importe declarado para extras o contratación evitada no se atribuye ahorro de caja. El ahorro convencional no medido queda pendiente de medición. Los precios históricos no se presentan como tarifas actuales.
5. Completar ciber con desconocidos en copias, restauración y MFA. Estos controles críticos deben elevar el riesgo aunque los demás sean favorables. Deben aparecer tres recomendaciones y el enlace a Cero Riesgos.
6. Completar diagnóstico: seis áreas y sector, datos/riesgos, cuándo parar, fases, inversión y ROI condicional. La solicitud no compra ni cobra. Oferta de 100 € + IVA descontable si contrata en 60 días; sesión de 30 minutos con David. Un consultor revisa el caso antes de la sesión; el cálculo automático no acredita esa revisión.
7. Antes de consentir, comprobar que no se envían respuestas ni contacto al CRM. Después, con datos de prueba autorizados en staging, comprobar una captación y un diagnóstico. Reintentar el mismo envío debe conservar una sola solicitud. No debe haber newsletter, correo automático ni cobro.
8. En la bandeja, usar exclusivamente los permisos existentes. Guardar, editar desde dos pestañas, revisar y reabrir. El conflicto 409 debe conservar el texto local. Cada versión aceptada debe tener auditoría y reabrir debe invalidar la aprobación anterior. David no recibe permisos nuevos.

La QA autenticada corresponde exclusivamente a Víctor/Claude. Los agentes no usan credenciales ni bypass de acceso. Las pruebas locales con componentes, sesión o API sintéticos se identifican como tales.

## Entorno y excepción mínima de escritura

`m17Enabled` exige `VERCEL_ENV=preview`, referencia `staging` o la rama M17, `FINANCE_STAGING_SANDBOX=1` y conexión PostgreSQL a base y rol `io_staging_finanzas`. Rechaza indicadores financieros de producción activos y `IO_PRODUCTION_READ_ONLY=1`. `M17_ENABLED=0` apaga; ningún flag enciende producción.

La excepción de `lib/m17/boundary.ts` permite únicamente el POST público y el PATCH privado anteriores. Exige HTTPS, origen exacto de staging o del despliegue/alias Vercel de la rama M17, JSON y `sec-fetch-site=same-origin`. Rechaza query, actuación, Server Actions, métodos y rutas vecinas. Solo se suma a las barreras de staging y solo lectura del proxy, sin retorno anticipado. No desactiva `FINANCE_DEPLOYMENT_READ_ONLY` global ni evita los controles posteriores de perfil, sesión o V/E/C.

La captación exige consentimiento versionado, honeypot vacío y tiempo mínimo de cumplimentación. Valida esquema estricto, recalcula en servidor y no acepta resultado ni puntuación del cliente. El límite distribuido PostgreSQL es de cinco envíos por origen en quince minutos y cien globales. Usa hash temporal, sin IP en claro ni fallback local. El formulario público admite como máximo 49.152 bytes.

El borrador completo supera 35.000 caracteres. Editor, servidor y CHECK SQL admiten hasta 100.000, con cuerpo privado autenticado de hasta 700.000 bytes. No se recorta el original. Las capacidades E/C de la superficie nueva se verifican de nuevo en el handler, además del acceso existente a CRM y Contactos. La ausencia de permisos mantiene la bandeja cerrada.

## SQL e historial

DDL propio: `prisma/migrations/20261225093000_m17_diagnosticos/migration.sql`. Crea tres tablas nuevas y referencias locales al CRM. Incluye guardia de identidad aislada, rechazo si ya existe cualquiera de las tablas, COMMIT y comprobación READ ONLY. El SQL definitivo tiene CHECK de borrador entre 20 y 100.000 caracteres; sustituye el adjunto preliminar de 16.000. Si el preliminar ya estuviera aplicado, no se recrean tablas: se necesita un ALTER acotado separado y explícito.

M9 aplica únicamente el SQL M17, una vez si falta, y entrega recibo real. No se ejecuta `migrate deploy` global, `db push`, ni DDL de otras tareas. No se crean usuarios, grants ni datos financieros. No hay escrituras en ISP.

El historial se cierra después de acreditar el SHA final realmente publicado. Unidades funcionales previstas: simulador y PDF; ciber y PDF; diagnóstico de madurez, captación consentida y bandeja auditada. Se deduplica contra registros reales y Action. Una Action omitida o exitosa no sustituye el INSERT y su lectura posterior.

## Validación reproducible y límites

- Entrega inicial: pruebas unitarias M17 y regresiones M11, 151 PASS entonces; no son una nueva ejecución de otras áreas en este fix. Modelo contrastado con el JS original y XLSX, integridad de los tres informes, handler, SSR, editor y negativas del guard/proxy/permisos. La prueba del proxy completo conserva un stub cerrado de M16 y no acredita QA autenticada.
- PostgreSQL 16 local mediante socket Unix: 11 PASS, incluyendo borrador real mayor de 16K, atomicidad CRM, idempotencia, rollback, conflictos, revisión/reapertura y límite concurrente. El script `scripts/test-m17-database-local.mts` rechaza cualquier conexión remota.
- Navegador público sintético: cinco pruebas, componentes reales, API simulada, móvil y escritorio, descarga PDF sin email y reintento estable. No equivale a Next desplegado ni a QA con sesión real.
- Editor privado sintético: navegador a 390 px, carreras A-B-A, 409, adopción manual de versión, borrador largo, auditoría y revocación sin PII residual.
- Inventario histórico de Área 4: normaliza solo import/spread literales nuevos. No modifica fixtures, hashes ni expectativas históricas.
- `pnpm build` obligatorio antes de cada push. El proyecto heredado omite el typecheck global en Next. El chequeo estricto focal no presenta errores en M17; termina con dos errores transitivos preexistentes en `lib/area4/section-assignments.ts`, líneas 71 y 165. Se conservan y no se afirma typecheck global aprobado. ESLint global heredado presenta un error circular de FlatCompat; no se ha cambiado su configuración para ocultarlo.

Los resultados financieros proceden de referencias históricas del material original, no de datos confirmados de IO. El caso IO no incluye cifras. El original aporta preguntas sectoriales ampliadas para cinco sectores; en los otros cinco se conservan preguntas de tarea y se declara la ampliación humana pendiente. No hay IA generativa ejecutándose, envío externo, correo automático ni pago online.
