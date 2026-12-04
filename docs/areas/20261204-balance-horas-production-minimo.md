# 04/12/2026 · Balance horario Draxton · publicación mínima autorizada

## Autorización y alcance

Víctor autoriza a las 23:26 CET llevar a Production exclusivamente el balance de horas de Seguimiento/Contratos, con copia nueva y rollback. PC25-00600 permanece **Por Recurso**, con Jesús Parra 50 % y Alejandro 50 %; no se convierte a horas ni se modifica ningún registro contractual. La autorización es una excepción puntual para candidata desde main, PR normal y `areas/publicacion` verde. Staging continúa como rama de trabajo para todo lo demás.

La revisión de main `262717a0be897003ab14bc1764e22c9a3822ee6f` demuestra que los listados normales y la representación horaria de Contratos ya excluyen recursos. La única fuga pendiente es la recuperación individual de Seguimiento por `contratoId`. Se aplica el mismo filtro existente: `modalidadContrato: 'horas'` y `horasContratadas: { not: null }`. No se cambia cálculo, signo, prorrateo, horas ni multiplicadores. La lectura real previa arroja +15,4 h para 2026 sin PC25-00600: Gonzalo +250,0; Fonolleres +242,1; Pol −476,7. Ese saldo anual no se confunde con fórmulas diferentes de tarjetas mensuales.

## Lista cerrada de cambios

- Una línea funcional en `app/api/admin/clientes/ggcc/draxton/seguimiento/balance-mensual/route.ts`.
- Este registro documental de Área 4/GGCC. Sin nuevos permisos ni rutas.

Quedan expresamente fuera: Rentabilidad, cinco bloques, MAYORISTA, materiales, Personal, Actualizaciones, informes, KPIs, sincronización de facturas y corrección del contador SQL, migraciones, variables, automatizaciones, ISP manda, altas de actuaciones y datos de negocio. No se crean usuarios ni sesiones. El humo autenticado y capturas corresponden a Víctor/Claude con su sesión existente.

## Copia y vuelta atrás

Copia Production `20261204balancepre`: snapshot 2026-12-04 22:31:53 UTC, verificación terminada 22:35:16 UTC, 253 tablas, 317.143 filas, 101.671.313 bytes. SHA-256 `598b38c8d37b92cda6f2b61a3691e13e4b52c7435e796b23ebb22f962201b751`. Restauración en PostgreSQL local y comparación completa: cero diferencias, cero escrituras en origen.

Despliegue de vuelta atrás identificado: `dpl_Bw2HCC1ADmEhwzd649iE8q34wMRs`, READY, main `262717a0be897003ab14bc1764e22c9a3822ee6f`. El parche inverso privado restaura los bytes originales y está probado. No hay migración ni cambio de datos que deshacer. Rollback reservado a fallos del despliegue; nunca por diferencias de simulación ajenas.

## Validaciones requeridas

La batería aislada privada ejecuta diez grupos con dobles sintéticos, sin red/Prisma real: filtro de lista y recuperación por ID, recursos/null, contratos horarios válidos, capacidad cero, conservación de cálculos/signos y saldo, render de Seguimiento y Contratos, permisos/401, cero escrituras y restitución exacta con parche inverso. Los datos sintéticos prueban código; no reemplazan la lectura real del saldo.

Antes del push: `pnpm build` limpio con dependencias propias, mismas versiones y configuración, proveedores ficticios y BD staging forzada READ ONLY, más `pnpm test:areas --local-only`. Sin migrar ni desplegar por fuera de la vía normal. Tras merge: comprobar SHA exacto en Vercel READY y alias Production; humo anónimo sin 5xx. El recibo final externo recogerá SHA/PR/deploy y resultados efectivos; este documento no afirma que la publicación haya concluido.

El commit convencional activa el historial automático. Tras READY se verificará el asiento de `desarrollo_historial`, sin duplicarlo; de faltar se añadirá el registro idempotente exclusivamente de esta publicación.
