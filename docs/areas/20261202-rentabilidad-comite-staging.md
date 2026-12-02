# Área 3 · Personal y consolidado Draxton para el comité

Encargo de Víctor del 02/12/2026, 17:11 CET. Exclusivamente staging, sobre `3dd62a24c6bc5ba6cb2297321d9fe134866f13d6`, sin volver a la revisión anterior. Production, usuarios, sesiones, permisos, Azure, correos, Brevo, importaciones y escritura ISP quedan fuera. Las capturas autenticadas corresponden a Claude con la sesión existente de Víctor tras READY. La carga inicial de Actuaciones sigue pendiente del Excel y no se retoma en esta entrega.

## Coste mensual y privacidad

Reglas de imputación permanece en Rentabilidad. Campo vacío: coste empresa exacto de Área 5 si hay una nómina única y válida del mes. Sin esa nómina: referencia mensual del mismo ejercicio hasta el mes solicitado, marcada ESTIMADO; nunca nóminas futuras o del año anterior. Las entregas identificadas como coste empresa sólo cubren meses sin nómina, agrupadas y sin anticipos ni duplicación. Duplicados de nómina exacta y ausencia de fuente siguen PENDIENTE. Un override manual explícito SUPER_ADMIN conserva su vigencia y su naturaleza de planificación; no se copia una referencia al campo manual.

La fuente real de staging contiene nóminas enero–septiembre de 2026, ninguna de octubre/noviembre: diez costes mensuales resolubles como referencia estimada, cero exactos en esos dos meses. No se solicitan importes por chat. Los costes individuales y sus metadatos sólo los devuelve la API privada con SUPER_ADMIN vivo, sin Actuar como, comprobado dentro de transacción READ ONLY y con usuario/base exactos `io_staging_finanzas`. Los informes, snapshots, escenario y esta nota contienen sólo bolsas/agregados y huellas opacas completas, nunca nóminas, configuración nominal o costes por empleado.

Valores iniciales conservados: David recibe el resto tras todas sus asignaciones Draxton, incluido el 5 % de nivel 3; Esteve, 100 % a clientes; Lorena, estructura. Bolsa octubre y noviembre: **8.587,60 € por mes, ESTIMADO**. Ámbito de reparto: telecom IO + Internet Draxton, sin externalización. Pesos 50/50, suma 100, vigencia mensual, historial y SIMULAR antes de GUARDAR intactos. No se ha guardado una configuración manual mediante el ejecutor.

## Consolidado mensual

Motor aditivo `2026-12-02.consolidado-personal-v3-partial-known`. IO telecom y otros conserva red propia, SaaS, Otros y el IT ajeno. Draxton grupo reúne sólo IT mensual identificado por cliente/vínculo GGCC Draxton e Internet Draxton canónico. El IT ajeno de 425,48 € no se atribuye a Draxton ni se elimina del ingreso consolidado; su coste desconocido limita la cobertura. Los ingresos se mantienen canónicos de la fuente vigente 299/devengo; no se suma la cuota contratada ni se activa el libro completo de ISP.

El coste externo mensual sustituye únicamente el coste IT Draxton anterior, incluyendo su nómina enlazada, no lo duplica. Fuente: asignaciones efectivas por mes × coste empresa mensual de Personal + proveedores activos vigentes + guardias devengadas por días. Semana con asignación usa el snapshot semanal; sin asignación, la regla existente del módulo de 200 €/semana, como referencia ESTIMADO. Internet queda excluido de este agregado porque ya figura como coste canónico. Las plazas pendientes no se incorporan al histórico ni se asigna automáticamente una persona.

`cost`, `margin` y resultado completo después de personal continúan null/PENDIENTE donde falta cobertura. Se publican por separado `knownCost`, margen provisional y después de personal provisional, con la etiqueta **sobre costes conocidos · incompleto, no REAL** y brechas visibles. Se conservan signos, incluidos abonos negativos. La bolsa se resta una sola vez. Si falta el agregado externo o la atribución IT no se reconcilia, tampoco se acredita el provisional global.

| Mes / ámbito | Ingreso | Coste conocido | Margen sobre costes conocidos | Margen % | Estado |
|---|---:|---:|---:|---:|---|
| Octubre · IO telecom y otros | 32.641,92 € | 21.384,39 € | 11.257,53 € | 34,49 % | PENDIENTE / incompleto |
| Octubre · Draxton grupo | 31.525,53 € | 22.037,82 € | 9.487,71 € | 30,10 % | ESTIMADO |
| Octubre · Consolidado | 64.167,45 € | 43.422,21 € | 20.745,24 € | 32,33 % | PENDIENTE / incompleto |
| Noviembre · IO telecom y otros | 27.096,42 € | 17.970,16 € | 9.126,26 € | 33,68 % | PENDIENTE / incompleto |
| Noviembre · Draxton grupo | 0,00 € | 22.287,82 € | −22.287,82 € | sin denominador | ESTIMADO |
| Noviembre · Consolidado | 27.096,42 € | 40.257,98 € | −13.161,56 € | −48,57 % | PENDIENTE / incompleto |

Después de la bolsa: octubre **12.157,64 € / 18,95 %**; noviembre **−21.749,16 € / −80,27 %**, ambos provisionales e incompletos. No son margen REAL acreditado ni se fuerzan al 23 %. Brechas: octubre Starlink, Otros e IT ajeno; noviembre Otros e IT ajeno. En noviembre la fuente vigente no aporta ingreso canónico Draxton y no se rellena con ingreso firmado del módulo. La falta de cobertura documental/ingresos limita la interpretación para el comité.

## Simulación y comisión

Una edición salarial que afecte al coste Draxton no usa margen anterior menos bolsa nueva. La simulación compara la huella mensual privada de costes/dedicación con la huella opaca del snapshot; mantiene contribución/resultado/% PENDIENTE hasta recalcular el mes. Guardar la versión y volver a simular sin recalcular no desbloquea ese margen. Bolsa, top 10 y totales de ámbito se conservan. Snapshots antiguos sin esa huella no se dan por actualizados; legacy sin consolidado y modo contratado mantienen su comportamiento.

Empresa Consultora = Josep Verdura se muestra como **declarada por Víctor 02/12**, no VERIFIED. Hasta vincular facturas no se infiere identidad fiscal ni cobertura REAL. Comisión comercial es un subtotal de proveedores incluido una vez, `additionalCost = 0`, no un cargo adicional ni ingreso ficticio.

## Evidencia nativa y validación

Ensayo real READ ONLY y aplicación nativa de las mismas cifras, con repetición idempotente. Nuevas PROYECCION: octubre v12, id `375e8c63-b4ac-4fdd-a23c-19d5a227a7a2`; noviembre v10, id `1dcb9b2d-ef66-492d-b197-ac1734e86657`. No se guarda CIERRE. Replay de `saveSnapshot` devuelve el mismo id sin segundo snapshot. Los 22 snapshots anteriores siguen intactos; ahora son 24. Las catorce huellas de fuentes protegidas son idénticas antes/después: empleados, nóminas, asignaciones/contratos/proveedores GGCC, guardias/configuración/tarifas, usuarios, líneas, movimientos, facturas recibidas, versiones privadas y versiones fuente no-excepción. Sólo snapshots/runs y las excepciones nativas del recálculo tienen autorización de escritura.

154/154 pruebas integradas: Área 5, mensual externo, imputaciones, API/roles/tokens/replay, plazas, consolidado y componentes reales con fixtures ficticios. Regresiones motor/report/naturaleza/presentación/comisión PASS; `pnpm test:area4` PASS. TSC mantiene exactamente los 48 diagnósticos previos y cero nuevos; target ES2017 y configuración intactos. Revisión independiente cerrada con regresiones específicas para costes positivos incompletos, IT ajeno, abonos y guardar→simular sin recálculo.

Sin migraciones ni cambios de build, dependencias, fuentes o variables. Publicación sólo a staging después del `pnpm build` del SHA limpio/congelado, SQL staging forzado READ ONLY y proveedores ficticios en loopback. El check global de áreas no se declara verde: conserva la migración antigua `20261202_area3_easy_auto_ventana_20261125` y los requisitos productivos ausentes del entorno local, sin eliminarla ni añadir excepción. No existe autorización para main o Production.

Recibos y logs minimizados se conservan en el directorio privado del encargo; no contienen costes nominales ni credenciales. Historial de desarrollos: deduplicar el commit y los tres desarrollos completados (Personal mensual, consolidado/simulación, declaración de comisión), exclusivamente en staging. Pantallas de aceptación: octubre/noviembre Resumen; Reglas de imputación; Draxton grupo. Autenticación y capturas, sólo Claude/Víctor.
