# Corrección de margen prudente · orden Víctor 05/12/2026 11:40 CET · STAGING

## Alcance y precedencia

La revisión de Víctor sobre `40e9ac21` autoriza exclusivamente corregir y publicar staging. Sustituye la presentación anterior de margen como límite superior y el uso de bolsas históricas diferentes en la vista pública 2026. No autoriza publicar Production, repetir cargas, cambiar contratos, nóminas, perfiles, sesiones, variables, automatizaciones o datos ISP. La comprobación nocturna de sólo lectura del 06/12 ya está incorporada a la programación existente y no se modifica aquí. Capturas autenticadas: Víctor/Claude, sesión existente.

## Margen separado de ingreso

El libro por emisión sigue siendo el universo único: base sin IVA, documentos canónicos activos, con signos y sin duplicar MAYORISTA, proyectos o cuotas. Todos los ingresos permanecen en su bloque y en los pesos. El margen consolidado suma exclusivamente los márgenes de bloques con ingreso y coste numérico conocido o estimado razonablemente. Un coste completo pendiente excluye el ingreso de ese bloque del margen; los fragmentos de coste conocidos siguen visibles en su fila, no se promueven a coste completo ni se descuentan de otros bloques.

Las filas y el resumen muestran «excluido del margen: coste pendiente» e importe. Se exponen separadamente ingreso total, base de ingreso incluida en margen e ingreso excluido. Los porcentajes antes/después de personal usan la base incluida en margen, no el ingreso total. Esto evita presentar como beneficio Instalaciones e IT sin coste. No equivale a beneficio definitivo o margen cerrado. MAYORISTA mantiene el 92 % firmado por documento, sustituible por coste manual/documental completo, una sola vez.

## Base pública anual común

Seleccionar una foto antigua de enero/agosto no debe eliminar los costes mensuales ya proyectados por Contratos en una foto posterior. El lector busca la última PROYECCION del mismo ejercicio con `businessBlockMonthlyCosts`, proyectando únicamente su mapa público de costes, matriz mensual de productos con fuentes cerradas y clasificación pública mínima de contratos. Se conserva el ID/mes/versión y el hash fuente; las fotos previas no se reescriben.

El mismo mapa de costes y matriz mensual se utilizan al seleccionar enero, agosto o noviembre. Los contratos IT de cada mes se toman de la proyección mensual correspondiente, sin que el mes seleccionado sustituya unilateralmente esa referencia. El agregado de Contratos excluye Internet operativo y bolsa compartida; Internet operativo se añade una sola vez y la comisión comercial ya incluida no se vuelve a sumar.

## Agosto: cuota y venta no recurrente pendiente de detalle

Las trece cabeceras DRAX de agosto suman 52.458,86 €. DRAX26/72–83 son las doce cuotas del 25/08, por 34.858,86 €. DRAX26/71, emitida el 15/08 por 17.600,00 € base y 21.296,00 € total, se separa provisionalmente como «Draxton no recurrente · detalle pendiente» dentro de Instalaciones y proyectos, siguiendo la revisión de Víctor. La regla exige coincidencia exacta de número, serie, fecha, base, total, ISP 53494 y razón social DRAXTON POWERTRAIN & CHASSIS, S.L.; no se aplica por nombre parecido o importe aproximado.

La cabecera API archivada informa contrato 0; no hay líneas ni vínculo nativo en `facturas_contratos_draxton` para la factura nativa 73013. Por tanto no se acredita que sea instalación, varios meses, un proyecto concreto ni Atxondo. No se crea ninguna relación ni se cambia la factura. Su ingreso permanece visible y excluido del margen mientras su coste sea desconocido. Las referencias de confirming BBVA no se convierten en compras de material.

## Bolsa pública estimada 2026

Por orden expresa de Víctor se utiliza **8.587,60 €/mes en todos los meses de 2026**, sólo como estimación analítica pública, sin cambiar el coste de ninguna persona, las versiones de configuración ni las bolsas de las fotos originales. El reparto mantiene 50 % facturación del ámbito y 50 % contratos vigentes, con redondeo entero y residual exacto entre IO telecom e Internet Draxton. Externalización, IT, Instalaciones y MAYORISTA quedan fuera del reparto. El total resta exactamente una bolsa al mes.

El censo de contratos procede de sus versiones nativas más recientes, sin fecha de baja, sin duplicar código y respetando fecha de alta cuando está informada. La clasificación mínima de la foto anual complementa los códigos sin producto nativo. Se usa como **referencia estimada**, no como reconstrucción certificada del censo histórico: no se inventan fechas, horas o empleados. Si un eje no tiene base suficiente no se inventa un reparto; las pruebas reales verifican que el ejercicio observado dispone de ambos ejes para la asignación pública. Se identifica la facturación del ámbito y los recuentos utilizados en las notas.

## Acumulados y comprobaciones

Los acumulados públicos son sumas al céntimo de los valores mensuales firmados: ingreso, coste incluido, margen, bolsa, después de personal, ingreso incluido y excluido. No se recalcula margen como ingreso global menos coste, porque reintroduciría los ingresos excluidos. No se exige crecimiento monótono si hay meses negativos; sí identidad exacta con la suma de meses y la misma matriz anual al cambiar el selector.

Pruebas cubren exclusión, abonos, coste parcial, porcentajes, legado, reparto estimado, tupla provisional, invariancia por selección, lector SELECT paginado y proyección cerrada, UI y Excel. La lectura real se realiza con usuario/BD staging verificados y `default_transaction_read_only=on`, conservando recuentos y huella de fotos antes/después. Build aislado del árbol exacto y dependencias propias antes del push a staging. Sin migraciones ni cambios de controles de áreas; cualquier rechazo histórico ajeno se declara, no se elimina ni se presenta como control global verde.

## Instalaciones

No se hacen más consultas de líneas a ISP. Se espera el export de Lorena de ventas INST 2026 detallado por línea. No se inventan materiales ni se amplía el piloto de quince instalaciones.
