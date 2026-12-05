# Rentabilidad · subgrupos de instalaciones y publicación autorizada

## Orden de Víctor · 05/12/2026 13:27 CET

Víctor revisó con su sesión staging `08bef9a7`: agosto ingreso 171.873,44 €, margen antes 25.436,44 €, después 16.848,84 €, acumulado enero–agosto 262.037,38 €. Correcto.

Antes de publicar se separa el bloque Instalaciones y proyectos en **Instalaciones Draxton** y **Instalaciones resto de clientes**. El primero reúne proyectos y facturas no recurrentes de cualquier sociedad del grupo Draxton, incluidas DRAX26/71, DRAX26/96 Atxondo y las INST dirigidas al grupo. No se mueve ninguna cuota recurrente ni venta MAYORISTA por esta separación. Cada subgrupo muestra ingreso, coste, margen y peso, por mes y acumulado; su partición no constituye ingreso adicional. La identidad de sociedad procede de evidencia nativa y no de nombres parecidos ni de la serie por sí sola. Los detalles de proyectos existentes se conservan.

Coste pendiente no equivale a cero. Se mantiene la exclusión prudente del margen y la bolsa pública estimada de 8.587,60 €/mes, con la regla y los límites de la adenda anterior. Dividir un bloque no debe crear margen ni material inexistente. Los costes conocidos parciales y el margen tras material se distinguen del coste y margen completos.

## Production

Tras validar el cambio en staging, Víctor da **ADELANTE** a publicar **Rentabilidad en cinco bloques** con copia **nueva y verificada**, PR normal a main con checks verdes y rollback preparado. Es una excepción específica a la rama habitual staging para la candidata/PR de esta publicación; el resto del trabajo permanece en staging. No se publica mediante merge general de staging ni se debilitan checks, protección ISP o protección de main. Un fallo nuevo detiene la publicación; rollback corresponde a fallos de despliegue, no a una diferencia informativa de datos.

Fuera del alcance: cambios en contratos, nóminas, perfiles, usuarios o sesiones, variables, automatizaciones, cargas ISP repetidas, bancos, cobros, correo, Brevo y Azure. Materiales y vista granular continúan en staging salvo los agregados públicos expresamente autorizados. La copia se conserva privada, sin credenciales en informes. El rollback se prepara contra el despliegue Production actual identificado antes de publicar y se vuelve a comprobar inmediatamente antes del merge.

## Prueba de líneas ISP · sólo GET por el puente

Esta orden sustituye la espera del export manual de Lorena en la adenda anterior: se probará `GET /api/facturas_avanzadas/` con `campos_detalle` para `product_name,id_articulo,cantidad,precio_producto,total_linea,precio_costo,iva`, conforme a la documentación de ISP. Piloto: las quince INST mayores de 2026, sin ampliar el ámbito y excluyendo MAYORISTA. Sin sesiones web, sin escritura ISP y sin despliegue en el VPS. Si la ruta exige cambiar la lista cerrada GET de nginx se informa a Víctor antes de hacerlo.

Un `precio_costo` informado sólo se aplica como coste de material por línea con etiqueta **coste ISP**, conservando la evidencia, unidad/cantidad, signos, fecha y conciliación con la base. Ausente, vacío o no interpretable permanece pendiente. Amazon/Saltoki y otras compras sirven de verificación o cobertura de líneas sin coste; no se suman otra vez al mismo material. Un coste material no acredita automáticamente mano de obra u otros costes completos de instalación. No se alteran las fechas reales de tesorería.

## Evidencia de cierre

Se registrarán SHA y READY de staging y Production, PR/checks, copia nueva con restauración o verificación equivalente, rollback, pruebas de partición mensual/YTD y de no doble cómputo, alcance efectivo de líneas y resultado de la API. Humo autenticado: Víctor/Claude con su sesión existente; ningún usuario ni sesión nuevos. Historial de desarrollos obligatorio al cerrar.

## Adenda de diagnóstico material-v1 · 05/12/2026

El primer piloto real localizó las quince INST objetivo mediante número, fecha y base exactos. No se reconocieron líneas en los ocho contenedores previstos. Eso no demuestra ausencia upstream: el saneado anterior no conservaba tipos de campos planos ni wrappers alternativos. Se añade exclusivamente en staging un catálogo acotado de nombres/rutas/tipos, sin valores, para cerrar ese punto ciego. Los siete campos planos se identifican por tipo; claves desconocidas se representan con hash de nombre y las ramas sensibles se podan. Presupuestos/profundidad incompletos quedan explícitos. `ABSENT` significa «sin contenedor reconocido», nunca coste cero ni ausencia definitiva de líneas. No cambia el query de siete campos, parser monetario, rutas, allowlist nginx ni permisos; ninguna escritura ISP, usuario o sesión.

Las pruebas sintéticas de este añadido y regresión del inspector pasan 139/139. La publicación y la repetición real del diagnóstico requieren build propio y READY nuevos; esta adenda no anticipa su resultado. Se mantiene separado de la candidata Production de cinco bloques.
