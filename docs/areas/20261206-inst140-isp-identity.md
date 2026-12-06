# INST26/140 · identidad de factura según ISP

## Autorización y límites

Víctor autorizó por escrito el 06/12/2026 a las 13:03, 13:17 y 13:27 CET corregir INST26/140 después de la publicación de Instalaciones, mediante cambio y PR separados. ISP manda para la identidad de las facturas emitidas.

Esta entrega añade únicamente un servicio interno controlado, su núcleo puro y pruebas. No añade rutas, botones, automatizaciones, variables, migraciones ni aperturas de permisos. No ejecuta una reparación al importarse o al desplegarse.

El destino exacto de Production es factura local 91495, ID ISP 54712 y factura emitida b7f1037f-f43a-4756-a0a2-93b1bfa3b6f2. La identidad acreditada es cliente ISP 2022, código 000168, GRUP PICBER, S.L.; el NIF se obtiene de la fuente real, no se incorpora al código. La lectura RO del 06/12 a las 14:23 CET encontró ambas representaciones aún como SANTBER 2020 SL, cliente 1985/código 000008. No se exige crear ni enlazar una ficha de CRM.

## Cambios permitidos

En `Factura` cambian exclusivamente `idCliente`, `codigoCliente`, `nombreCompleto` y `nifCif`. En `FacturaEmitida` cambian semánticamente sólo `cliente` y `cif`. El escritor nativo exige reenviar diez campos fiscales; los otros ocho deben ser exactamente iguales antes y después. `updatedAt` avanza de forma legítima mediante Prisma.

No cambian IDs de factura, ID externo, FK entre representaciones, número, serie, fechas, importes, impuestos, cobros, remesas, bancos, líneas, clasificación ni vínculos. No se borra ni duplica la factura y no se fusionan clientes. No se escribe en ISP, Brevo, Azure o correo. No se modifica `scheduler.env` ni se lanza la sincronización nocturna.

## Transacción y auditoría

El módulo importa el singleton Prisma instrumentado original. Usa una transacción Serializable real, el fence de origen ISP existente y locks sobre ambas filas. Revalida al propietario activo SUPER_ADMIN id3 y respeta los bloqueos globales. No fabrica sesiones ni contexto ALS.

La preparación es RepeatableRead/READ ONLY. Su huella CAS cubre todos los escalares de ambas representaciones. La fuente acreditada incluye referencia y momento reales de extracción y se valida con el normalizador ISP existente. Los datos se actualizan mediante `runWithIspSourceWriteTx('isp-facturas', ...)` sin modificar sus guardas.

La misma transacción añade una sola auditoría en `rentabilidad_auditoria`, usuario3, motivo «ISP manda», fuente54712, preimagen/postimagen completas y campos modificados. El ID determinista de auditoría permite repetir la misma petición con cero escrituras; un cambio posterior invalida ese replay. Un error de SQL, auditoría, CAS o postcondición revierte el conjunto y se propaga, sin reintento automático.

Los triggers históricos B7 no se modifican y no se escribe en sus eventos. No se envía `facturaISPId` como cambio. Los triggers existentes de invalidación de Conciliar y de revisión de caché siguen funcionando: sus efectos derivados no son cambios de cobro o de bancos y se incluyen en la verificación del ensayo.

## Validación y reversión

Ejecutar `pnpm exec tsx --test tests/isp-identity-repair.synthetic.test.ts`, los tests de guardas ISP, la batería de áreas y `pnpm build` antes del push. Las pruebas sintéticas no acreditan una aplicación real.

Antes de Production: copia nueva 20261206inst140pre (256 tablas), restauración real y huellas completas sin diferencias; ensayo con el mismo singleton/escritor sobre una copia local. Comprobar aplicación durable, repetición con cero escrituras y reversión auditada de identidad. La reversión en copia usa la preimagen real acreditada, otro motivo y otra auditoría: conserva la original y no restaura artificialmente `updatedAt`.

La función genérica `prepareIspIdentityRepair` / `applyIspIdentityRepair` admite una pareja explícita, fuente y motivo para ese ensayo; la entrada `applyInst140IdentityRepair` fija los IDs Production y el motivo «ISP manda». No hay selección comodín por cliente, lote ni operación.

Punto de retorno del despliegue: main 7e122b86c73393d7f0e999c13e9241c30ef6b231, Vercel dpl_7mx8UiRK2yv6S6maTdBJqDEVTg25. No se revierte una BD completa para deshacer esta identidad: se usa la preimagen exacta con auditoría nueva y sólo ante el supuesto de retorno autorizado.

## Caché e histórico

La modificación de identidad invalida de forma nativa la revisión de caché y cambia la huella histórica de fuentes pin18. Tras la aplicación deben prepararse y publicarse de nuevo las doce cachés contra la fuente actual, verificando paridad monetaria con la publicación de Instalaciones. No se modifica el ledger ni se reescriben las publicaciones/fotos históricas. Los 3.457,71 € siguen fuera.

## Próxima sincronización

No se modifica el proveedor automático general ni se amplía su permiso `finance-p2`. Tras corregir ambas representaciones, el comparador nativo debe reconocer la fuente como exacta. Los jobs REVISAR anteriores se conservan como historia. No se afirma que una ejecución nocturna futura haya terminado bien antes de observarla.
