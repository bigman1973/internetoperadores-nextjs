# CRM · candidato para el 29 de diciembre

Actualizado el 17/12/2026. La ficha y la revisión de vínculos están en preparación para staging. **El libro completo de facturación todavía no tiene cobertura real acreditada.** Production no se publica en esta tanda.

## Qué incluye

La ficha muestra cuatro datos principales, una frase de orientación, avisos con acción y detalle plegado. El resumen organiza clientes, ventas y tareas con el mismo criterio. Los borradores de IA sólo se solicitan al pulsar el botón; abrir una ficha no los genera.

El facturado de doce meses procede exclusivamente de una captura preparada del libro de ISP. No usa el listado 299, el Excel ni Rentabilidad como sustitutos. Los meses sin cobertura y los importes desconocidos se muestran como «sin dato». Los abonos negativos y el cero acreditado se conservan. El saldo de las facturas queda separado; la emisión de una factura no acredita un cobro bancario.

Los vínculos seguros se revisan antes de confirmar. El servidor compara el NIF vivo y el nombre de ambas empresas, excluye cuentas compartidas y vuelve a comprobar la revisión en la transacción. Si cambian las propuestas o se recorta la lectura, no confirma. Sólo el propietario vivo puede confirmar; no hay creación automática de fichas ni confirmación ejecutada por esta entrega.

Correo y reuniones externas del CRM quedan cerrados en Production, incluso con el interruptor legacy activado. El registro de actividades locales y las lecturas personales de Outlook se conservan.

## Estado de aceptación

| Comprobación | Estado |
|---|---|
| Adaptador del libro y mapeo preparado | 27 pruebas sintéticas correctas; sin BD ni HTTP |
| Identidad y confirmación en bloque | 23 pruebas correctas; sin confirmaciones reales |
| Ficha sencilla | 20 pruebas de SSR y callbacks correctas |
| Compatibilidad y controles de la ficha | 40 pruebas de ficha y 34 de UI correctas |
| Revisión de empresas y helper de permisos | 78 pruebas correctas con fuentes reales en memoria; sin escrituras ni sesión real de Lorena |
| Resumen sencillo | 14 pruebas de roles y CSS y 10 estáticas correctas; no aceptación visual |
| Cierre de comunicaciones | 88 pruebas legacy y 79 de puerta única correctas |
| Regresión de vínculos en Production | 20 pruebas correctas con proxy y helpers reales en memoria |
| Build | Correcto sobre c16 a las 23:48 y sobre `7b621c35` + CRM a las 23:56; repetir tras el fix mínimo de Área 4 |
| Batería de Área 4 | Correcta sobre `7b621c35` + CRM; fix documental integrado, sin rebajar negativas |
| Despliegue propio de Área 1 | Pendiente de turno y SHA acordados con la integradora |
| Revisión de Lorena | Helper publicado e integrado en GET, HEAD y página; sólo V. Su adopción y permiso personal todavía no están aplicados |
| Libro real completo | Pendiente de manifiesto, estados, identidad de origen y frescura acreditados |
| Caché aditiva `area1_crm_facturacion_libro` | Preparada, no aplicada ni cargada |
| Historial de desarrollos | Registros preparados; no insertados aún |

La batería detectó una incompatibilidad real entre los estados de cobertura del loader y la interfaz. Se corrigió sin cambiar el fixture para fingir cobertura. Las pruebas ahora reconocen doce estados `COMPLETA` y rechazan la representación antigua de meses como cobertura.

La comprobación de CSS distingue ahora el contexto de cada regla móvil. No confunde un ajuste a 700 px con otro del kit a 1.000 px. Las pruebas de permisos no cambiaron.

TypeScript sobre c16 conservó 100 errores globales ajenos a los archivos modificados. La comprobación dirigida no mostró errores en los cambios propios. Las baterías antiguas de render con imports no admitidos se identifican por separado; no acreditan el nuevo lector.

La revisión de empresas fuerza su ámbito en el servidor, aunque se manipule el filtro de tipo. Los HEAD sólo comprueban acceso y no consultan propuestas. La página conserva los parámetros repetidos y las cabeceras al comprobar la autorización. Los POST siguen reservados al propietario.

El arnés de Production se actualizó para cargar las nuevas dependencias reales del proxy. Su fallo inicial era la ausencia del módulo salarial en la VM. Se conservaron todas las negativas y se recuperó el 20/20 sin editar piezas comunes.

## Cinco cosas que Víctor debe mirar

1. **Ficha de una empresa vinculada:** nombre y contratos correctos; facturado «sin dato» mientras falte libro acreditado. Con una futura captura válida, comprobar doce meses, abonos y fecha de corte. Cobros y saldo deben seguir separados.
2. **Vínculos:** revisar las coincidencias sin cambiar datos. Las diferencias de NIF, nombre o cuentas compartidas deben quedar fuera. Una propuesta modificada después de revisar debe impedir confirmar. La confirmación real queda para Víctor.
3. **Revisión de Lorena:** cuando Víctor aplique su permiso personal mediante Área 4, comprobar que puede consultar empresas y filtrar motivos, pero no confirmar, importar, crear fichas ni acceder mediante actuación.
4. **Actividad y comunicaciones:** poder registrar una nota o reunión local; ver «pendiente de activar» para envíos externos. No mandar correo ni crear eventos externos de Production durante la prueba.
5. **Uso diario y móvil:** abrir ficha, resumen y vínculos; entender la acción siguiente sin explicación. Comprobar plegables, tabla y botones a 400 px. Medir el tiempo real de apertura y guardar dos o tres capturas; no dar por probado el objetivo de dos segundos.

## Copia previa y vuelta atrás

La integradora debe obtener el OK de Víctor antes de publicar Production. Justo antes, debe fijar el SHA real de Production, la versión de la base de datos y los interruptores efectivos. La referencia consultada el 17/12 es `d55a92ab7c0cb23d63e844b33b74786e472f6e41`; hay que volver a comprobarla el día de la publicación.

Se requiere una copia completa y privada de la base de datos y una restauración verificada en un destino aislado. Registrar hora, integridad, tamaños y comprobaciones de tablas críticas. Una copia sin ensayo de restauración no cierra este paso. **Esta tanda no ha realizado copia ni restauración de Production.**

Si la aceptación falla, volver al despliegue correspondiente al SHA previo y mantener cerradas las comunicaciones externas. La caché nueva es aditiva: no borrar tablas ni restaurar toda la base de datos automáticamente. Las confirmaciones humanas comprometidas no se deshacen con un rollback de código; requerirían una revisión de auditoría y una decisión expresa.

## Coordinación pendiente

La integradora publica por turnos. Área 1 no hará push hasta acordar el SHA, traer la última rama staging, resolver el rebase y repetir el build exacto. Área 4 entrega la capacidad personal de lectura de vínculos y registra el contrato sin ampliar el permiso general del CRM.

El libro preparado offline es una pieza disponible, no una facturación real certificada. No se fabricará un manifiesto ni una captura completa. La baja de HubSpot y el trabajo de Brevo quedan para enero.
