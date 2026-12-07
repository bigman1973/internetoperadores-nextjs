# Rentabilidad · PR20 · Lectura del Resumen y atribución de costes · 07/12/2026

## Autorización y parada

Víctor aceptó PR19 en Production y encargó PR20 el 07/12/2026 a las 00:20:37 Europe/Madrid. Autorizado desarrollar, probar y desplegar **sólo staging**. **Parar antes de Production**: hará falta un nuevo «adelante» escrito, copia nueva verificada/restaurada, PR normal con áreas/checks verdes y rollback preparado. La autorización puntual PR19 está consumida y no sirve para PR20. Base de staging: `50b971965730f332570a7ca3ee0fc8f29618deb7`; main aceptado: `3b8ddf7bd860739f4824754f9936194cad46d2f9`.

## Alcance

1. Resumen rápido y legacy: siete columnas, incluida «Después de personal %», y KPI correspondiente. Ambos porcentajes usan los campos ya calculados por el motor sobre `marginIncome`, no sobre ingreso excluido del margen. No hay nuevo reparto de personal ni recálculo financiero.
2. Tabla sin fondo gris en la primera columna, filas alternas suaves, TOTAL en negrita con línea superior, cifras alineadas a la derecha y anchos fijos. Importes resumidos a euro entero con miles también para cuatro dígitos; detalle exacto con céntimos. El redondeo es exclusivamente visual. Icono accesible «Ver detalle» y subfilas plegadas. Mayorista mantiene su bloque independiente: sus costes conocidos/estimados se desglosan como importes incluidos, nunca adicionales ni inferidos por proveedor. Instalaciones mantiene Draxton/resto con sus métricas originales.
3. Colores de porcentajes: negativo rojo; 0–15 % inclusive ámbar; superior a 25 % verde. El intervalo superior a 15 % y hasta 25 % se mantiene neutro: no se inventa un umbral adicional.
4. Por producto: Acens, Google Workspace, Cloud 101 y Dominios identifican el reparto proporcional como **no real**. La conciliación «Coste sin cliente que lo facture» distingue el coste proveedor, la atribución contractual acreditada y el resto sin atribución; no confunde un reparto por ingresos con evidencia de coste real ni demuestra por sí misma que no se facture. Se conserva la naturaleza estimada de cada fuente. Google sólo admite casado documental inequívoco por dominio; una cantidad de licencias sin dominio/identidad no acredita el cliente.
5. Por cliente: el coste agregado del grupo Draxton no se divide por sociedades por suposición. Se utiliza la alternativa autorizada «coste en bloque Draxton (grupo)», con acceso al detalle del grupo; no se presenta un coste cero como real ni se suma otra vez.

## Datos, límites e invariantes

Fuente: DTO y foto aceptada PR18/PR19, EUR sin IVA, ejercicio 2026. La lectura de staging del 07/12 a las 00:24:12 confirmó **12 resúmenes y 12 acumulados exactamente iguales** a la foto aceptada. Enero–noviembre: IO después de personal **69.239,28 €**, consolidado antes **319.702,57 €**, después **225.238,97 €**. Junio IO después **7.499,00 €**; abril sin clasificar cero; diciembre ABIERTO y fuera del acumulado cerrado. Los porcentajes disponibles ya usan la base incluida en margen: 111 celdas comprobadas en los doce meses/acumulados, sin nuevas fórmulas financieras.

Google en la foto aceptada de noviembre: ingreso 589,08 €, referencia externa Vola estimada 1.009,40 €, diez contratos y ningún dominio en sus descripciones/sedes/identificadores. La copia local restaurada PR19 no contiene facturas recibidas de Google ni conceptos Workspace. No se inventan dominios, facturas, licencias ni ceros de coste directo para aparentar un casado completo. Un casador condicional probado con evidencia sintética no se presenta como casado real de esas diez cuentas.

Se conserva el motor `2026-12-06.business-blocks-v9-pr18-invoice-classification`, DTO público, claves de caché, lectores, Excel agregado y guardas de permisos/solo lectura. Sin migraciones, cambios de variables, recálculos, escrituras de fuentes o cachés, confirmaciones automáticas, usuarios ni sesiones. Historial PR20 únicamente en staging; no repetir PR18/PR19.

## Comprobaciones y entrega

Build limpio `pnpm build` antes del push a `staging`, baterías financieras y de UI anteriores adaptadas sólo a los nuevos requisitos visuales, pruebas nuevas de formato/umbrales/atribución/null/ambigüedad/no mutación, revisión Chromium escritorio/móvil y paridad completa sobre los DTO aceptados. Humo anónimo de staging sin 5xx tras READY. Entregar SHA y capturas de Resumen y Google Workspace desplegado.

Las capturas locales usan componentes reales y DTO reales verificados, CSS/fuentes del proyecto y rótulo «No es una sesión autenticada». No sustituyen el humo autenticado de Claude/Víctor con la sesión existente. Nunca crear un usuario de pruebas ni una sesión de Víctor.

Fuera: Production, ISP escritura, Brevo, correos, Azure, bancos, cobros, scheduler y nuevas automatizaciones/reintentos. No leer ni modificar `scheduler.env`. Histórico PDF, alarma de licencias y botón de informe siguen aparcados.

## Evidencia efectiva antes del build final

- Paridad y render sobre doce DTO staging congelados: 12/12 meses y 12/12 acumulados idénticos a la foto aceptada; 111 porcentajes comprobados; suma mensual a céntimos igual al acumulado; abril residual cero, junio IO 7.499,00 €, diciembre ABIERTO. El render no muta los DTO.
- Integración UI: 66 casos, 65 PASS, cero FAIL, una prueba de corpus omitida en la batería corta sin variables privadas (se habilita en la batería completa). Las expectativas históricas se adaptan sólo a las clases de fila y formato visual; se mantienen las comprobaciones de coste pendiente, exclusión del margen, privacidad, enlaces, Excel y ausencia de HTTP.
- Atribución: 13/13 casos nuevos; dominios exactos y campos de servicio válidos, duplicados/ambigüedad, conciliación, abonos con signo, estimados no reales, identidad Draxton y DTO congelado. En los doce DTO aceptados no hay casados directos acreditables para estos cuatro productos; no se fabrican.
- Chromium real a 1.440 px y 400 px: siete KPI y siete columnas; sin desbordamiento de página; en móvil el desplazamiento queda dentro de la tabla. Primera columna con el mismo fondo de su fila, detalles y subfilas plegables por React, Google desplegado y saldo estimado visible sin residual cero falso. Cero errores JS y cero solicitudes HTTP del arnés. Las columnas no aplicables de partes del coste Mayorista muestran «—», no un pendiente financiero.
- TypeScript global: deuda preexistente del repositorio (173 diagnósticos, incluidos BigInt en tests con target ES2017); ningún diagnóstico en los archivos de UI/atribución PR20. No se cambia `tsconfig` ni `ignoreBuildErrors`; el build y las baterías finales son pasos separados y obligatorios.
- Primer build limpio: `pnpm build` PASS. La batería completa detectó que el arnés anterior de revisión de costes importaba CSS como JavaScript. Corregido únicamente el mapa cerrado de imports de esa prueba (CSS y helper puro); comprobación aislada PASS, 15 negativos de la guarda, privacidad, inmutabilidad, ausencia de HTTP/DB y tablas idénticas conservados. Se exige otro build limpio y batería completa sobre el commit final antes del push; el fallo previo no se oculta.

El resultado efectivo del build final, batería completa, READY/SHA, humo anónimo e historial se registra en el recibo externo `PR20_staging_2026-12-07.md`, junto a las capturas. Este runbook no anticipa READY ni autoriza Production.

## Ampliación de autorización · 07/12/2026 05:50:54 CET

Víctor da «adelante» a PR20 y autoriza publicar sin otra confirmación únicamente tras build y pruebas verdes, paridad exacta aceptada, copia nueva restaurada/verificada y rollback PR19 preparado. Si falta alguna condición, Production permanece en PR19. La candidata se construye selectivamente desde main PR19, no desde toda staging; conserva lectores, DTO, cachés, permisos y guardas Production, sin pilotos ni migraciones.

La revisión selectiva corrige la cascada CSS: el atenuado de filas cero no anula el ámbar de un porcentaje numérico cero. Regresión explícita añadida. Las pruebas Production conservan sus negativos, lectura sticky, privacidad y Excel de tres hojas; se adaptan exclusivamente a las siete columnas, al formato visual aprobado y a los imports reales nuevos/deferidos del arnés cerrado. Los detalles conservan céntimos.

Copia nueva identificada como `20261207pr20pre`: 257 tablas, 322.236 filas, restauración local con cero diferencias. El primer cotejo local se interrumpió por falta de espacio temporal, no por diferencias de datos; se conservaron el dump, la restauración y los hashes de origen, se limpiaron sólo builds temporales inactivos y se completó el cotejo local con memoria de ordenación acotada, sin reconectar ni escribir en Production. Evidencia final en el recibo externo de publicación; este texto no anticipa READY.
