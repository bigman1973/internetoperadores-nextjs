# M2 · Rapidez en todo el panel

M2 conserva tres optimizaciones locales y ha aprobado 61 pruebas causales sobre el staging actualizado. El candidato sigue sin publicar hasta que WEB abra el sexto turno. Las veinte mediciones reales antes/después y el objetivo de menos de 2 segundos en caliente siguen pendientes.

**Fecha de cierre previo al build final:** 24 de diciembre de 2026, 18:52 CET. **Autor:** Manus AI. **Repositorio:** `bigman1973/internetoperadores-nextjs`. **Rama:** `staging`. **Base actual:** `2053d3d4d45c99620c4be0823a016b33e692165f`. **Base de comparación de las pruebas originales:** `20ec8c09d97877f6327f75a09c16adddf1ebc28e`; los tres archivos originales de ejecución mantienen los mismos blobs en ambas bases.

## Tres cambios, sin modificar permisos ni negocio

| Cambio local | Trabajo evitado | Comprobaciones conservadas |
|---|---|---|
| Estado de cuentas: agrupar movimientos con `push` | Copiar todos los movimientos anteriores de una cuenta en cada fila. La agrupación pasa de crecimiento cuadrático a lineal. | Consultas, selección, orden, continuidad del saldo, cobertura, importaciones y respuesta completa. |
| Conciliar: iniciar juntas las lecturas de movimientos y duplicados marcados | Esperar a que termine una lectura antes de iniciar otra independiente. | Ambas arrancan después de las mismas comprobaciones de cobertura. Mismos filtros, ámbito de cuentas, duplicados y regla de cuadre. |
| Facturas emitidas: cargar el exportador Excel dentro de la rama `formato=xlsx` | Evaluar el módulo Excel al atender el listado JSON. | Autorización, usuario activo, aislamiento de staging, transacción, informe, exportación y cabeceras. |

Los archivos de ejecución modificados son `app/api/admin/finanzas/estado-cuentas/route.ts`, `lib/finanzas/conciliar-cuadre.ts` y `app/api/admin/finanzas/facturas-emitidas/route.ts`. Área 4 cerró su revisión de solo lectura a las 16:53 CET, sin bloqueos estáticos en el parche íntegro. Cotejó los tres blobs originales con su base `8fe3362e`; no revisó el HEAD completo `20ec8c09` ni duplicó pruebas o build. La revisión conserva orden, multiplicidad, ámbito, SQL y guardas. La concurrencia puede cambiar qué error rechaza primero, pero no devuelve un éxito parcial. El rebase y las comprobaciones finales siguen siendo obligatorios en el turno de WEB.

No se han editado el proxy, el registro de permisos, el menú, las rutas de CRM, nóminas ni los archivos reservados por M6. Se mantiene `private, no-store` en las respuestas financieras. No se ha añadido caché de permisos entre personas ni se ha recortado la población contable para acelerar una respuesta.

## Tabla antes/después: veinte páginas

Cada celda debe contener `API/página antes → API/página después`, en milisegundos. **P** significa que ambas mediciones están pendientes; no representa cero ni una prueba aprobada. En páginas con datos de servidor sin API independiente, la parte API se marcará **SSR**, no se inventará una solicitud separada.

La primera muestra se distingue del arranque en frío confirmado. Para confirmar el segundo hace falta la evidencia de inicio de función de Vercel. Una primera petición lenta, por sí sola, no lo demuestra.[1]

| Página | Superadmin: primera A→D | Superadmin: caliente A→D | Técnico: primera A→D | Técnico: caliente A→D |
|---|---|---|---|---|
| Dashboard | P→P | P→P | P→P | P→P |
| CRM resumen | P→P | P→P | P→P | P→P |
| CRM empresas | P→P | P→P | P→P | P→P |
| CRM ficha de empresa visible | P→P | P→P | P→P | P→P |
| CRM contactos | P→P | P→P | P→P | P→P |
| Facturación | P→P | P→P | P→P | P→P |
| Finanzas | P→P | P→P | P→P | P→P |
| Rentabilidad | P→P | P→P | P→P | P→P |
| Conciliar | P→P | P→P | P→P | P→P |
| Facturas que faltan | P→P | P→P | P→P | P→P |
| Usuarios | P→P | P→P | P→P | P→P |
| Draxton inicio | P→P | P→P | P→P | P→P |
| Draxton contratos | P→P | P→P | P→P | P→P |
| Draxton seguimiento | P→P | P→P | P→P | P→P |
| Draxton personal | P→P | P→P | P→P | P→P |
| Draxton actualizaciones | P→P | P→P | P→P | P→P |
| Draxton finanzas | P→P | P→P | P→P | P→P |
| Estado de cuentas | P→P | P→P | P→P | P→P |
| Mi espacio: calendario | P→P | P→P | P→P | P→P |
| Mi espacio: vacaciones | P→P | P→P | P→P | P→P |

Las veinte páginas cubren las áreas del encargo. No hay estadísticas de uso que permitan calificarlas como las veinte más visitadas. Sus rutas y las APIs seleccionadas existen en el repositorio; la ficha de CRM se resuelve con el primer identificador visible para la sesión, sin inventar una empresa.

El técnico debe entrar mediante la pantalla normal «Actuar como». Una denegación, una redirección o un error se registrará como tal, no como una página rápida. Si una página no está autorizada para ese técnico, la comprobación de acceso se conserva y la medición se marca fuera de su ámbito.

## Medición real y captura disponibles

My Browser abre staging con la sesión real de Víctor como Superadmin. En este entorno no permite ejecutar el medidor de consola ni configurar un viewport móvil. Área 4 ha confirmado que tampoco dispone de un canal autenticado de HTTP o Playwright reutilizable para esta tarea. No se han extraído cookies, JWT ni credenciales.

La integradora WEB INTERNET OPERADORES ha recibido un medidor GET-only para ejecutar con Claude en una sesión normal. Exige etiquetar fase, rol y SHA completo del despliegue. Registra una primera muestra y tres repeticiones calientes por página. Guarda tiempos y estados, no cuerpos ni cabeceras de autenticación.

El medidor separa tiempo de API, respuesta inicial de página, carga y una espera aproximada de datos mediante un iframe. Esta última añade una comprobación de estabilidad de 600 ms. La API previa puede calentar la función antes de cargar la página. Por eso la primera muestra queda etiquetada como «frío no acreditado» y el iframe no sustituye una medición de navegación principal o LCP. La aceptación visual se comprueba aparte.

La captura siguiente es real, de escritorio, a 1560 × 729 píxeles. Se obtuvo el 24 de diciembre a las 16:47 CET en `/admin`, antes de enviar el candidato. No acredita un tiempo de carga.

![Staging: Dashboard de Superadmin antes del candidato M2](/home/ubuntu/entregas-m2/capturas/staging-antes-dashboard-escritorio.webp)

Las capturas posteriores y las de iPhone a 390 píxeles siguen pendientes. No se ha reducido una imagen de escritorio para presentarla como prueba móvil.

## Preparación final sobre el staging actualizado

WEB autorizó la preparación final local a las 18:50 CET, no el commit, el push, la QA de staging ni la escritura de historial. El `fetch` confirmó `2053d3d4`. Se avanzó la base local por fast-forward y se reaplicaron únicamente los ocho archivos de M2. Sus ocho hashes se conservaron, sin solapamientos. Las 19 referencias de dependencias directas comprobadas tampoco cambiaron.

| Prueba ejecutada de nuevo sobre `2053d3d4` | Resultado real |
|---|---:|
| Estado de cuentas, comparación y errores de acceso | 14/14 |
| Conciliar, equivalencia y concurrencia | 7/7 |
| Facturas emitidas, equivalencia y carga diferida | 8/8 |
| GET de facturas emitidas, batería existente | 12/12 |
| Exportación Excel, batería existente | 20/20 |

Son **61 comprobaciones aprobadas**, ejecutadas a las 18:51 CET. Las pruebas, los exportadores y las dependencias permanecen intactos. Los resultados históricos de 173 comprobaciones no se atribuyen por inercia a esta nueva base.

Este documento se cierra antes del `pnpm build` final. El resultado del build, su inventario y el árbol exacto se registrarán en un recibo externo, sin modificar el candidato después de compilarlo. El build utilizará la base vacía local; no se publicarán sus archivos generados ni se presentará como QA de datos reales.

La integración conserva íntegros M5, M6, M4, M3 y M1, incluidos el contenedor móvil y las hojas de estilo, Renovaciones en Dinero, los cambios previos del proxy y los registros de superficies. No se han modificado paquete, lockfile, esquema, SQL ni autoridad. Se mantienen las clasificaciones previas `FAIL`, referencia `703695`, `SOURCE foreign` y `skipglobal`: no se repara ni se reescribe ninguna referencia para convertirlas en aprobaciones. La batería global no se ha ejecutado como parte de M2.

## Pruebas iniciales y build provisional

| Prueba local | Resultado |
|---|---:|
| Estado de cuentas: comparación completa con la base y errores de acceso | 14/14 |
| Conciliar: equivalencia y concurrencia con promesas controladas | 7/7 |
| Facturas emitidas: equivalencia y carga diferida, prueba nueva | 8/8 |
| Batería existente de GET, parámetros HTTP, informe, evidencia de cobro y Excel | 112/112 |
| Cuadre bancario por día | 18/18 |
| Orden bancario por saldo | 14/14 |
| Inventario de superficies incluido en `pnpm build` | 11/11 |
| `git diff --check` | Aprobado |

Las seis primeras filas suman **173 comprobaciones distintas**. Las veinte pruebas de Excel están incluidas en la batería de 112 y no se vuelven a sumar. El inventario es una comprobación adicional del build.

Las pruebas nuevas ejecutan código real con dependencias simuladas. Comparan respuestas completas, filtros, guardas y errores con la base `20ec8c09`. La prueba de concurrencia utiliza promesas controladas, no cronómetros. Son pruebas sintéticas locales, separadas de los tiempos reales de staging.

El primer `pnpm build` compiló, pero falló al generar `/internet` porque faltaba `DATABASE_URL`. El segundo terminó con **exit 0** a las 16:47:26 CET. Compiló Next y generó las 202 páginas estáticas contra una base PostgreSQL vacía local, sólo en `127.0.0.1`. Se cargó el esquema únicamente en esa base; tiene cero usuarios administrativos. No se usaron datos ni secretos de Railway o Vercel. El artefacto local con tarifas vacías no se publicará: Vercel deberá construir el commit con su entorno de staging habitual.

El repositorio resuelve Next 16.2.4 y Prisma 5.22.0. No se han cambiado las dependencias ni el lockfile para hacerlos coincidir con la ficha histórica del proyecto. La configuración existente omite la comprobación TypeScript durante el build; el éxito de compilación no es un resultado separado de `tsc`.

## Índices y arranque: propuestas sin aplicar

El esquema ya declara índices de movimientos por cuenta y fecha, de contratos por cliente y por activo, y de facturas emitidas por fecha. También existe una migración con índice parcial de duplicados marcados. El catálogo efectivo de Railway y sus planes de ejecución siguen pendientes de revisión autorizada.

| Candidato de revisión | Motivo concreto | Condición antes de proponer su creación |
|---|---|---|
| Movimientos: `(cuenta_id, fecha_operacion, created_at)` | Coincide con el orden de lectura de Estado de cuentas y Conciliar; el índice declarado no incluye el último criterio. | Verificar el catálogo real y si el plan usa un ordenamiento costoso. Comparar un índice completo con uno parcial para `duplicado_de_id IS NULL`, sin crear ambos a ciegas. |
| Contratos: índice parcial por `cliente_id` con `activo = true` | Candidato para el cómputo de clientes activos del Dashboard. | Revisar selectividad y plan de la consulta actual. El cambio de JOIN a EXISTS necesita revisión de Área 4 y equivalencia antes de editar su lector. |
| Facturas: mantener los índices existentes hasta ver el plan | El lector conserva una población financiera completa dentro de una transacción. | No atribuir el coste de lectura completa a un índice ausente ni introducir paginación antes del cálculo financiero. |

No se ha ejecutado ninguna migración o DDL en staging. La eventual creación de un índice debe tramitarse como cambio separado, no destructivo, con su coste de escritura y mantenimiento comprobado.

La región de función debe elegirse cerca de la base de datos, no por la ubicación de la persona que navega.[2] Aquí faltan la ubicación efectiva de Railway y la región de ejecución medida. No se han cambiado región, memoria, Fluid Compute ni variables de Vercel.

Diferir Excel evita su evaluación inicial para JSON. No acredita una reducción del paquete total de la función, ya que el módulo puede permanecer en el archivo de dependencias. Cualquier cambio adicional de importaciones pesadas en OneDrive, confirming o exportaciones se coordinará primero con sus propietarios.

## Turno de staging y cierre

La reserva de los tres archivos y de las pruebas, scripts y documentos propios sigue vigente. A las 17:22 CET WEB comunicó el nuevo orden indicado por Víctor: M5 → M6 → M4 → M3 → M1 → M2. M2 es sexto y último; el push continúa cerrado. WEB enviará la apertura con el SHA actual de staging y los desarrollos previos.

La preparación inicial, la revisión estática de Área 4 y el build provisional están aceptados. WEB activó el ajuste final local sobre `2053d3d4` a las 18:50 CET. M1 ha publicado ese SHA, pero su nuevo READY, CI, QA e historial aún estaban pendientes al recibir la instrucción. M2 no adelantará su publicación. La copia fresca corresponde exclusivamente a staging y a la coordinación de Área 4; M2 no realizará ninguna captura de Production ni SQL manual.

La integradora autoriza publicar la optimización validada cuando abra el turno aunque las mediciones de Claude sigan pendientes. En ese caso se mantendrá visible «objetivo de 2 segundos no comprobado» y no se bloqueará toda la cola. El rol y SHA aportados al medidor son etiquetas; la identidad y el despliegue se verifican por sus canales normales.

El despliegue `dpl_2uyjosFK9EiLVRnvnfJB69wJGQ5B`, consultado a las 16:43 CET, era READY del baseline inicial, no del candidato M2. El nuevo `fetch` de preparación final confirmó la base `2053d3d4`; no acredita READY de M1 ni un despliegue M2.

El cierre requiere estos pasos en orden:

1. Registrar las medidas **antes** con el SHA real visible y los dos perfiles si Claude las ha obtenido. Si siguen pendientes, conservar ese estado y continuar la publicación en el turno autorizado.
2. Recibir la apertura del turno de la integradora. La revisión del parche de Área 4 ya está cerrada.
3. Comprobar que el remoto sigue siendo la base del candidato final. Si el árbol coincide con el ya probado y compilado, conservar ese build exacto sin una segunda compilación de trámite. Si cambia, revisar el impacto antes de integrar.
4. Crear el commit convencional `perf:` y hacer push sólo a `staging`.
5. Verificar el SHA del despliegue, su estado READY y el alias de staging.
6. Repetir las medidas **después** con las mismas condiciones. Comprobar páginas y APIs autorizadas por debajo de 2 segundos en caliente, además de los errores y denegaciones esperados.
7. Capturar escritorio e iPhone de 390 píxeles en ambos perfiles. Revisar Estado de cuentas, cuadre y exportación Excel sin modificar datos reales.
8. Verificar la entrada automática en `desarrollo_historial`. Área 4 registrará sólo omisiones reales, con deduplicación por SHA y título, sin actualizar registros previos. Cerrar FIN y liberar el turno únicamente después del cierre real.

**Estado al cerrar este documento:** candidato final local sobre `2053d3d4`, 61 pruebas causales aprobadas, build final acreditable en recibo externo; commit y push M2 cerrados hasta apertura de WEB. Sin veinte medidas reales antes/después, sin READY de M2 y sin escritura de historial por esta tarea.

## Referencias

[1]: https://vercel.com/docs/functions/debug-slow-functions "Vercel: depurar funciones lentas y distinguir tipos de inicio"
[2]: https://vercel.com/docs/functions/configuring-functions/region "Vercel: configurar la región de ejecución de las funciones"
