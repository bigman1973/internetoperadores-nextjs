# M6 · PDF de horas y actuaciones de Draxton

Este recorte publica sólo el PDF de Draxton por periodo. El histórico OneDrive queda fuera: no se muestra su panel ni se incluye código de archivo, subida, versiones, creación de carpetas o llamadas Graph.

## Alcance

La rama propia parte de MAIN `5e6d0cd2327c6bb42fe628e224d8e464f1954ae6`, con M5, M3 y M4 preservados. La fuente PDF aprobada es staging `1c12b57e7b2998d971c505b6fa6156dec201b0ad`. Son doce archivos de ejecución, cinco de pruebas y este documento; no se promueve staging entero.

Los módulos `report-core.ts`, `report-reader.ts`, `report-pdf.tsx`, `hours-http.ts` y `ReportsPanel.tsx` proceden de esa fuente. El núcleo común se reduce al error propio, el límite de ocho MiB y el gate del PDF. No se trasladan funciones históricas.

La página añade el panel PDF sólo si lo autorizan las guardas de servidor. `LegacyMonthlyReports.tsx` conserva la página mensual anterior de MAIN con el único cambio del nombre de su función. El nuevo gate no estrecha sus permisos ni altera su CRUD.

No se modifican proxy, registro, política o autorización nativa de Área 4, usuarios, roles, Prisma, migraciones, dependencias ni variables de Vercel. Tampoco se trasladan el motor de staging o su excepción de proxy para subidas.

## Acceso y lectura

El PDF admite las identidades de despliegue existentes `production/main` y `preview/staging`. Utiliza las funciones nativas de MAIN y exige un principal vivo activo, con rol primario GERENTE o propietario nativo. Actuar como se rechaza por sesión y por presencia de cabeceras de actuación o `next-action`.

El panel exige lectura en la página registrada. La generación exige exportar en su API exacta. La identidad canónica debe coincidir con el principal vivo. Después de renderizar se revalida el acceso y el mismo actor antes de devolver bytes; una revocación o cambio de actor impide entregar el PDF. No se crean concesiones para superar pruebas.

Las fuentes se leen bajo RepeatableRead y `SET TRANSACTION READ ONLY`, con campos públicos y límites de resultados. Los eventos de actuaciones usan una proyección SQL cerrada. Las fuentes obligatorias ausentes fallan cerradas con 409/503, sin PDF parcial.

## Periodo, contenido y exclusión histórica

```text
GET /api/admin/clientes/ggcc/draxton/informes/generar?formato=horas&desde=2026-01&hasta=2026-12
```

Se exige un único `formato=horas`, un `desde` y un `hasta` válidos y únicos. El periodo es inclusivo y admite hasta 24 meses. Extras, duplicados, inversión y valores inválidos se rechazan. La presencia de `formato` siempre despacha al PDF, incluso si está vacío o es inválido; nunca cae al HTML mensual. Sin esa clave se conserva el generador legacy.

En `/api/admin/clientes/ggcc/draxton/informes`, los cuatro handlers GET, POST, PUT y DELETE rechazan cualquier presencia de `modo`, `cuenta`, `informeId`, `download`, `limit` u `offset`, así como `multipart/*`. Devuelven 403 privado, sin caché y con `nosniff`, antes de sesión, cuerpo o Prisma. El CRUD mensual JSON con `anio` o `id` se conserva. No hay implementación alternativa del histórico.

El documento incluye balance por contrato y mes, actualizaciones imputadas, guardias, actuaciones y pendientes actuales. Excluye márgenes, comisiones, sueldos, descuentos y campos económicos internos. Las descripciones se depuran antes del DTO público y del PDF.

La cobertura se identifica como estimada. Sólo las actualizaciones explícitamente imputadas consumen balance; guardias y actuaciones no se suman artificialmente. No se inventan saldos previos, duraciones desconocidas ni un histórico de pendientes. Los datos insuficientes se distinguen de cero.

## Pruebas y límites

```bash
NODE_OPTIONS='--max-old-space-size=8192' ./node_modules/.bin/tsx --test tests/grandesCuentasInformesReport.test.ts tests/grandesCuentasInformesHoursHttp.test.ts tests/grandesCuentasInformesPdfUI.test.tsx tests/grandesCuentasInformesAnnualPdf.test.ts tests/grandesCuentasInformesProduction.test.ts
```

Las pruebas cubren cálculos, vigencias, conversiones, no duplicación, privacidad del DTO y texto extraído del PDF, paginación, periodo anual 2026, límite 24 meses, actor y capacidades V/X. La matriz histórica usa los cuatro handlers reales con contadores de sesión, cuerpo, Prisma y red. Se mantienen todas las negativas de acceso y los casos positivos del CRUD mensual.

El render PDF es real con datos sintéticos; identidad, DB y SSR son fixtures. No se equiparan a aceptación real en producción. Las antiguas huellas por archivo se sustituyen por contratos funcionales e invariantes nativas; no se regeneran baselines para aparentar un verde.

Se ejecuta `pnpm build` con PostgreSQL local vacío, entorno aislado y valores ficticios para inicializar SDK ajenos. No se usan credenciales reales ni se cambian variables de producción. Next hereda `ignoreBuildErrors`; en la preparación anterior no hubo diagnósticos M6 y el TypeScript global conservó los de MAIN intacto. La batería central anterior conservó un fallo ajeno `27 !== 26`; no se corrige ni se oculta en este recorte.

## Publicación, copia e historial

Rigen las normas v2 de Víctor de 25/12/2026 01:30. Se reutiliza la copia reciente y restaurable M3 PG17 comunicada por WEB. No se hace otro dump, restauración, fases, pins ni nueva autorización general.

M6 fusiona mediante PR normal revisada y checks correctos después del FIN de M4. Se anota el despliegue READY de M4 como anterior para rollback. Tras publicar se verifica READY en `www` y se hace QA breve de sólo lectura con la sesión existente, al relevar M4: histórico ausente y solicitud del PDF. Sin nuevos logins, Graph, acciones ISP, importaciones, variables, Azure o usuarios.

La reversión es selectiva: revertir M6 o volver al despliegue anterior de M4. No implica restaurar SQL u OneDrive ni perder las publicaciones previas.

WEB recibe el payload funcional completo del historial con el SHA final, CI, READY y el resultado honesto del QA. Área 4 conserva la escritura única, deduplicación por SHA/título, sólo faltantes, cero actualizaciones y relectura separada. Se registra el PDF publicado y el histórico desactivado, nunca un archivo OneDrive operativo.
