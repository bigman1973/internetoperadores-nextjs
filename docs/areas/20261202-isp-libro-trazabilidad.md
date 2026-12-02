# Área 1/3: trazabilidad del inspector de libro ISP — 02/12/2026

Continuación autorizada por Víctor, exclusivamente staging. La entrega de imputaciones/plazas 60ccc5b3 permanece implementada; no se crean usuarios/sesiones y Claude realiza las capturas autenticadas con la sesión existente de Víctor tras READY.

Corrección mínima: el catálogo `campos` observado por `projectBookInspection` sobrescribía el preset solicitado `campos=detalle-v1` en el DTO de diagnóstico. La respuesta añade `camposSolicitados` cuando se solicitó preset y conserva `campos` para el catálogo observado. No cambia el request enviado a ISP, campos permitidos, endpoint, paginación, huella de registros, autenticación o tenant. No se ha ejecutado la ruta de cron/diario ni una consulta real.

Pruebas nuevas con transporte y datos ficticios: con y sin preset, se preservan página, mes solicitado, catálogo, estructuras y cobertura PAGINA_NO_TOTAL, con importaciones/recálculos/escrituras cero. El cliente ya conserva detalle anidado cuando llega; no se amplían aliases ni gramáticas por conjetura.

La especificación recibida enumera campos_cabecera/campos_detalle como strings, pero no acredita separador, catálogo ni shape/semántica de factura/línea/contrato/periodo. Los ensayos existentes no aportan líneas: misma huella y cabeceras sin contenedores observados. Esta corrección sólo mejora la evidencia y NO desbloquea la fuente completa. FUENTE_ACTUAL_299 se conserva; no se fabrican líneas ni periodos a partir del mes solicitado o de la fecha de emisión. Ninguna migración, escritura de negocio, variable Vercel, producción, proveedor real, correo, Brevo o Azure.
