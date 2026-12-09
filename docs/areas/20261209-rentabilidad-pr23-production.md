# PR23 y matriz v4 · publicación selectiva autorizada

## Autorización y candidata

Víctor autorizó el 09/12/2026 a las 09:49:54 CET publicar PR23 y la matriz v4 revisados en staging `9c1052e42dcacbc70092df81564250ae9316af07`. La candidata selectiva parte de Production PR22 `b1112a329c5f93a8dab53045a2698c63efd98aa1`. No se fusiona staging entero ni se incorporan los cambios aplazados de Draxton, Dominios o las diferencias históricas de su motor.

Se conservan las versiones de dependencias, Prisma, configuración, autenticación, guardas ISP y lectura financiera de producción. No hay nuevos usuarios o sesiones, escritura ISP, correos, Brevo, Azure, bancos, variables Vercel, scheduler ni automatizaciones. El despliegue se realizará exclusivamente mediante PR normal con checks verdes y la integración Git de Vercel. No hay bypass ni push directo a main.

## Matriz y continuidad del historial

La configuración de staging v4 contiene 33 filas y vigencia desde enero de 2026. SERVICIOS VARIOS de STE incorpora 1.000 Mb Cogent y peso Templus 1, sin XOC ni RIPE. AP HOTSPOT consume únicamente Templus con peso 0,2. WIFI4EU tiene consumo de red cero acreditado, con «solo coste de personal». MANTENIMIENTO SERVIDOR/DATA permanece fuera de matriz y pendiente de revisión. Interconexión XOC conserva cero IPs.

SHA-256 de su JSON: `5c6bb16576a5ddd6e081c8b9302b1050c9f54ec67cc1d742ccc64a08550781bb`. Su huella canónica nativa `sourceHash` es distinta: `0da86f172ead9187b2e21c4ad88e9341e7033f069f157e28c8d5effee7acb3a5`. El recibo de staging identifica la fila v4 con hash `42b1ba4e2328668828b7cba3cf6070c251775a21c651b0e1f8ced264bab0feb9` y actor existente Víctor, ID 3.

Production conserva su historial propio contiguo. La primera fila Production v1, promovida desde staging v3 en PR22, no se modifica. La configuración nueva se guarda por el SIMULAR/GUARDAR nativo como Production v2, a nombre de Víctor y mediante su instrucción asistida del 09/12 a las 09:49:54. No se renumera como v4 ni se reutiliza la procedencia antigua. El segundo append permite omitir `provenance` sin cambiar SQL, payload, triggers, HMAC, CAS, watermark o guardas.

Un helper cerrado acredita staging v4 únicamente cuando la configuración, ejecución y enlace a la fila Production v1 revisada coinciden. La UI muestra fuente v4 y revisión Production 2 por separado. Una revisión futura o de rollback no acredita automáticamente ese cero de WIFI4EU.

## Presentación y alcance financiero

La candidata porta únicamente la tabla compacta y los filtros de Rentabilidad/Subida aprobados. El reparto nuevo SERVICIOS VARIOS/AP se limita al producto Red propia y conserva los puentes históricos de las demás tarifas.

La decoración pública se aplica al overlay de producción dentro de la misma lectura RepeatableRead/READ ONLY y con la configuración efectiva que produjo el resultado. No añade consultas independientes, recalcula el motor, republica cachés ni importa cifras del motor staging. Los metadatos no modifican importes ni flags financieros.

Ingreso cero muestra «—» y «sin ingreso en el mes», sin color de margen. Un cero acreditado muestra 100 %. Sin matriz queda gris, con margen parcial del cliente y subtotal sobre base conocida. Mb se oculta en servicios no acceso. Subida conserva el censo y divisor originales; el escenario solo modifica contratos seleccionados por categoría y grupo.

## Copia nueva y reversión

La copia `20261209pr23pre` comenzó a las 08:54:12 UTC y terminó a las 08:58:36 UTC del 09/12. Contiene 125.071.466 bytes, 258 tablas y 324.461 filas. SHA-256: `4544acd2ef0c99c8bf330f3d0a53ec06036d6f96b58f3c71eba7021009c713b1`. Se restauró realmente por socket local 5432 y se comprobaron las huellas de todas las tablas: cero diferencias. No se escribió en la fuente remota.

El ensayo pendiente debe aplicar la configuración nueva, verificar huellas, proyecciones y casos, y revertir realmente mediante un nuevo append de la configuración original de Production v1. No se ejecuta el rollback SQL de PR22, no se elimina su namespace y no se desactivan triggers. La reversión remota, si la aplicación o las cifras fallan, requiere ese append nativo con HMAC/CAS frescos y devolver la web a PR22, despliegue `dpl_AobEtrHxEphVKC1PdYEVTkr84sxf`.

## Puertas de publicación

Se exige ensayo restaurado correcto, pruebas, build obligatorio, áreas completas verdes, PR normal y comprobación del SHA/READY exactos. La aplicación remota tendrá una única marca durable antes de su escritura, sin reintentos automáticos. Los fallos propios de lanzador o comprobadores se corrigen; un fallo real del ensayo, huella, reversión, aplicación o cifras obliga a parar y avisar.

La paridad posterior debe conservar Red noviembre: ingreso 7.659,89 €, coste 2.987,53 €, margen 4.672,36 € y 61,0 %. Red enero–noviembre conserva 57.788,10 € por suma mensual; IO después de personal 69.239,28 €. Consolidado antes/después conserva 319.702,57 €/225.238,97 €, ingreso 1.095.847,75 €, junio IO 7.499,00 € y diciembre abierto fuera del acumulado. Draxton y Dominios deben permanecer idénticos.

Los casos exigidos son STE 570 € de coste y 45,1 %, Castillo y Gaspar 90,4 % parcial, Sort 100 % y solo personal, Cinto sin ingreso en el mes, y Subida Red propia con grupos y un censo activo ISP acreditado y explicable. La instrucción de las 10:33 elimina 181 como cifra fija. Su verificación efectiva, SHA final, historial de desarrollo y READY se registrarán tras completarse; esta preparación no los declara publicados.

## Publicación detenida · 09/12, 10:26 CET

PR23 no se ha publicado ni aplicado en Production. GitHub main y el último despliegue Vercel Production, consultados en solo lectura a las 10:24–10:25 CET, siguen en PR22 `b1112a329c5f93a8dab53045a2698c63efd98aa1`, READY `dpl_AobEtrHxEphVKC1PdYEVTkr84sxf`. No hubo escrituras en Production ni cambios en staging.

El ensayo sobre la copia restaurada guardó una vez Production-local v2 con la configuración idéntica de staging v4. El replay local único no añadió otra fila. Pasaron los 24 overlays/HIT, los doce resúmenes byte a byte, los componentes sin saldo en los once meses cerrados y el agregado anual publicado. Red noviembre conserva 7.659,89 € de ingreso, 2.987,53 € de coste y 61,0 %. Red anual conserva 57.788,10 €; IO después de personal, 69.239,28 €. Draxton y Dominios permanecieron idénticos. STE, Castillo, Sort y Cinto pasaron sus comprobaciones numéricas y de presentación sobre el DTO local, sin sesión autenticada.

El comparador inicial de Subida falló al comparar `categoria`, un metadato nuevo. También comparaba contratos por posición. Se diagnosticaron esos errores propios mediante nuevas lecturas locales, sin repetir SAVE ni replay. La comparación correcta por clave registra únicamente coste/costeEstimado en 234 filas comunes y una clave antigua ausente, 3768. Ejecutar PR22 sobre la matriz v4 actual no recupera una preimagen financiera anterior a v4; no se declara paridad de lectores por esa comparación. El cálculo antiguo y nuevo sobre el mismo dataset sí resultó idéntico.

El STOP de las 10:26 usó la antigua condición de 181, revocada expresamente por Víctor a las 10:33. La selección oficial `scopeIndices` devolvió 193 en enero–octubre y 194 en enero–noviembre. Los doce AP HOTSPOT ya estaban presentes y con ingreso positivo en los DTO staging previos; no justifican restar doce del censo. El DTO staging archivado de noviembre–noviembre contiene 195 contratos Red y no identifica la cohorte revisada de 181. Estos datos se conservan como antecedente; la puerta actual es vigencia ISP y diferencias explicadas, no 181.

El STOP de las 10:26 dejó sin ejecutar el append de rollback local, las huellas finales de las otras 257 tablas y el export de rollback. La copia local conserva v1+v2; no reutilizar su checkpoint INITIAL ni repetir el arnés consumido. El rollback remoto PR22 sigue identificado, pero no se ha probado completamente el circuito PR23 y no fue necesario ejecutarlo: Production está intacta. El diagnóstico posterior documenta el bloqueo vigente.

La batería completa previa dio 701 pruebas: 694 correctas, cinco fallos de arnés y dos omitidas. Se corrigieron solo los dos arneses afectados y sus 27 pruebas pasaron. No se repitió la batería completa ni se ejecutaron tipos, áreas o build final tras decidir STOP. No hay commit, push, PR nuevo ni historial de publicación Production. Los asientos de staging ya entregados no se duplican.

Los recibos y la revisión se conservan fuera del repositorio, en el directorio privado de la tarea. La copia verificada `20261209pr23pre` sigue disponible y no se altera.

## Diagnóstico de censo · 09/12, 10:53 CET

La instrucción de Víctor de las 10:33 sustituye el requisito anterior de 181: deja de ser condición fija. Autoriza publicar solo cuando la diferencia se explique y el censo activo ISP quede acreditado, además de backup, rollback PR22 ensayado y paridad. Se realizaron nuevas lecturas GET de diagnóstico de contratos/clientes ISP y transacciones READ ONLY de Production/staging, sin diario ni sincronizaciones.

El dataset nativo de la copia Production devuelve 194 en enero–noviembre y también en noviembre–noviembre. La cohorte staging archivada acreditada contiene 195, no la lista exacta de los 181 revisados. Production no tiene exclusivos frente a esos 195; staging solo añade el mantenimiento 4745 de Castillo y Gaspar, fuera del ámbito Red por la matriz v4, no por baja. Production tiene 181 ingresos positivos y trece ceros; eso no acredita el censo staging revisado.

El cruce actual excluye tres bajas al cierre de noviembre: 971 (31/03/2026), 5672 (30/11/2026) y 5699 (17/11/2026). Acredita 184 activos al cierre, incluido 4229 con baja futura 20/04/2027. Quedan pendientes de identidad 310, 311, 5816, 5841, 5843, 5905 y 5907. Si todos fueran activos, el límite sería 191, no un resultado certificado. El filtro se aplicó solo al análisis, no al panel. El libro de 346 facturas carece de líneas contractuales/FK para certificar factura por contrato.

NO PUBLICAR: falta la cohorte exacta revisada y cerrar los siete enlaces. Production continúa PR22 b1112a329c5f93a8dab53045a2698c63efd98aa1, READY dpl_AobEtrHxEphVKC1PdYEVTkr84sxf, consultados 10:51–10:52. No se repitieron SAVE/replay ni se completó el rollback local pendiente. No hay commit, push, PR nuevo ni historial nuevo de desarrollo. Los CSV y el informe de diagnóstico se conservan fuera del repositorio, en entregas; las fuentes y scripts RO, en privado.

## Autorización vigente · 09/12, 11:18 CET

Víctor cerró la diferencia del 181: eran los contratos con ingreso positivo. Los trece ceros y el mantenimiento 4745 explican el resto. No se requiere la lista exacta de staging ni cerrar los siete enlaces antes de publicar. Esta instrucción sustituye expresamente los bloqueos de censo descritos en los apartados anteriores.

Subida excluirá las bajas acreditadas 971, 5672 y 5699. Los siete pendientes de identidad permanecerán dentro con «por verificar en ISP». Los ceros permanecerán dentro con «sin ingreso en el mes». El censo esperado sobre la foto Production enero–noviembre es 191 contratos reales: 184 acreditados y siete por verificar. Los doce contratos sin ingreso son un subconjunto del censo, no una categoría que deba sumarse a él. El saldo financiero no cuenta como contrato ni recibe subida.

El filtro se aplicará después de asignar los costes. El coste de las bajas excluidas se trasladará al saldo, sin redistribuirlo entre los supervivientes ni modificar los importes de Rentabilidad. La configuración v4 y sus importes no cambian.

La publicación sigue condicionada a una copia fresca o a demostrar que las 258 tablas de `20261209pr23pre` no han cambiado. El rollback PR22 debe ejecutarse realmente sobre la copia restaurada antes de publicar. Continúan las puertas de pruebas, build, PR normal con checks verdes y paridad posterior. Esta actualización autoriza continuar la preparación; no declara todavía el despliegue ni el ensayo final completados.

## Separación de alcance y comprobación final

El censo nuevo se limita al dataset de Subida. Se retiró su aplicación al overlay y al lector de Rentabilidad para conservar todos sus contratos históricos y los cuatro componentes sin saldo sin repartir. En Subida, las asignaciones retiradas a las bajas pasan al saldo, sin redistribuir costes.

Las doce filas llamadas inicialmente «ceros» contienen once ingresos cero y el abono 1319 de −22,16 €. La implementación conserva el abono y muestra el aviso de ausencia de ingreso positivo; no altera su signo ni su importe. El censo de noviembre y sus avisos se comprueban con período cerrado en noviembre. La vista inicial enero–octubre conserva su corte propio y no se cambia para forzar 191.

La comparación de frescura terminó a las 10:23:17 UTC: las 258 tablas y 324.461 filas de Production son idénticas a la copia restaurada `20261209pr23pre`. Se reutiliza esta copia conforme a la autorización. La puerta completa de áreas de la candidata pasó en la validación `census-final-1`, sin modificar SQL, baseline ni guardas. El primer comprobador TypeScript agotó su límite de memoria; su resultado no acredita tipos y se repetirá con más memoria únicamente en el proceso local. Los nueve fallos de tests se localizan en arneses que aún no admiten los helpers puros nuevos y en una aserción de integración de alcance obsoleta. No se declara la batería verde antes de corregirlos y repetirla.

## Validación final previa al PR · 09/12, 12:18 CET

El manifiesto final de código 4348404a13e6706bed8f76ecfdf310d200f79c70341f3456ea2f0d7f5d535ca9 cuenta con build correcto, 704 pruebas correctas y una integración omitida, inventario y puerta completa de áreas correctos. TypeScript completó con salida 2 y sin diagnósticos en archivos modificados o nuevos; permanecen diagnósticos heredados fuera de PR23, no se declara tsc global verde. La última corrección afecta sólo a la anotación de un fixture del arnés. Las fuentes de aplicación del ensayo de rollback permanecen idénticas.

Staging 6c3f40d8841b1fd9dccc9750ecf25e071ab24f1c está READY, sin 5xx en humo anónimo y con historial automático correcto. No se repitió el guardado de matriz ni el diario. El ensayo real sobre copia restaurada completó una reversión nativa append-only a PR22, con 24 detalles HIT, doce resúmenes exactos y 257 tablas ajenas intactas.

Los metadatos next-env.d.ts generados por el build de la candidata se conservan en privado y se retiran del inventario local posterior al ensayo; no pertenecen a Git ni cambian código. Los metadatos PR22 permanecen intactos. La publicación a Production todavía no se ha ejecutado en este cierre. Requiere checks del PR normal, preflight estable, un guardado nativo único y paridad posterior.
