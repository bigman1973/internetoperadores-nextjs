# M14 · Pruebas automáticas antes de publicar

## Estado de entrega

M14 añade una batería Playwright, pruebas sintéticas de reglas reales y un informe legible. No modifica páginas, autenticación, Azure, usuarios, ISP ni variables de producción. Con las normas v2 trabaja en `feat/m14-playwright` y su Preview: build, pruebas propias y revisión rápida. La integradora revisa conflictos y CI y fusiona en staging cuando corresponda, después de M13; M14 no hace push directo a staging.

La comprobación real está bloqueada por dos requisitos del entorno. `/login` redirige a `/acceso-staging`, anterior al login del panel. Tampoco hay cinco sesiones sintéticas preexistentes disponibles para ejecutar la matriz de roles. El ejecutor devuelve error y `publishAllowed: false`; no reemplaza estos casos por mocks verdes.

El build completo `pnpm build` ha pasado con un PostgreSQL local vacío y el esquema vigente. La base fue efímera, exclusiva del sandbox y sin contraseña. La compilación sin base de datos falla previamente en `/mas-vendido`, que consulta el catálogo al prerenderizar.

## Qué prueba cada modo

| Modo | Datos y acceso | Qué acredita | ¿Acredita E2E real M14? |
|---|---|---|---|
| `synthetic` | Componentes y funciones reales con fixtures locales | Presentación, móvil y reglas puras | No |
| `public` | Staging sin sesión, solo GET/HEAD | Formulario y acceso público cuando la barrera permite llegar al panel | No |
| `full` | Cinco sesiones sintéticas ya existentes, exclusivas de staging | Matriz real de páginas, menú, respuestas y pertenencia | Solo si todos los casos pasan y no hay omisiones |

El modo completo no inicia sesión ni crea cuentas. No empieza ni termina «Actuar como». Prueba una sesión efectiva de actuación ya existente. El ciclo real de inicio/fin requiere una acción que escribe en el registro de actuación; queda fuera de esta batería de solo lectura.

## Matriz de pantallas

El informe completo exige 170 casos correctos. Un fallo marcado como esperado por Playwright, una omisión o una matriz parcial mantienen bloqueada la aceptación E2E completa de M14. Las pruebas del agregador verifican estas condiciones con recibos sintéticos locales. Esto no añade una regla global de producción ni impide publicar la herramienta probada en staging con su limitación explícita.

La matriz sigue los permisos actuales del código. Renovaciones y Estado del panel son exclusivos del propietario en staging. Los perfiles técnicos comprobados son el contrato restringido de cuatro pantallas, no una concesión nueva de permisos.

| Pantalla | Superadmin propietario | Técnico Jesús/Alejandro | Contabilidad | Actuación técnica |
|---|---|---|---|---|
| Dashboard | Carga | Denegado o redirigido | Carga | Denegado o redirigido |
| Actuar como | Carga, sin ejecutar cambios | Oculto/denegado | Oculto/denegado | Oculto/denegado |
| CRM | Carga | Oculto/denegado | Oculto/denegado | Oculto/denegado |
| Facturación | Carga | Oculto/denegado | Carga | Oculto/denegado |
| Tesorería | Carga | Oculto/denegado | Carga | Oculto/denegado |
| Renovaciones | Carga | Oculto/denegado | Oculto/denegado | Oculto/denegado |
| Estado del panel | Carga | Oculto/denegado | Oculto/denegado | Oculto/denegado |
| Draxton · Actualizaciones | Carga | Carga | Oculto/denegado | Carga |
| Draxton · Contrato de guardias | Carga | Carga | Oculto/denegado | Carga |
| Draxton · Organigrama | Carga | Carga | Oculto/denegado | Carga |
| Draxton · Personal | Carga | Carga | Oculto/denegado | Carga |
| Draxton · Finanzas | Carga | Oculto/denegado | Oculto/denegado | Oculto/denegado |
| Mis nóminas | Solo propias | Solo propias | Solo propias | Solo del usuario efectivo |
| Rentabilidad | Carga | Oculto/denegado | Oculto/denegado | Oculto/denegado |

La batería usa vistas de 1440 y 390 px. Una ruta denegada debe devolver una denegación verificable o redirigir fuera de la pantalla. No basta con que falte un título. El menú no debe contener enlaces privados, aunque estén ocultos por CSS.

En una pantalla autorizada comprueba título/contenido listo, errores JavaScript, peticiones fallidas y respuestas 5xx. Las respuestas API de técnicos y contabilidad no deben incluir campos salariales ni márgenes. Las nóminas propias son la única excepción salarial personal.

## Nóminas propias

Cada perfil declara un marcador sintético propio y uno ajeno. El marcador ajeno debe ser el propio de otro perfil de la misma batería. Esto evita validar seguridad con un documento que nunca existió en el conjunto de pruebas.

El listado propio debe contener el marcador correcto y excluir el ajeno. Los selectores de identidad y el documento ajeno deben ser rechazados sin contenido privado. Las pruebas sintéticas adicionales cubren pertenencia moderna y legacy, selección mínima, formatos estrictos y ausencia de fallback contradictorio.

## Móvil y rendimiento

Se comprueba el ancho del documento y los elementos visibles. Una tabla dentro de un contenedor de desplazamiento horizontal no se considera un desborde de la página. El cajón del menú debe abrirse y cerrarse en 390 px sin perder el contenido.

Después de una primera carga correcta se recarga cada pantalla autorizada tres veces. El informe guarda las muestras y la mediana hasta que aparece el contenido listo y desaparece `aria-busy`. Una mediana de 2000 ms o más genera un aviso. Los fallos de carga, permisos o móvil sí bloquean. Esta medida no exige que toda petición de fondo haya terminado.

## Ejecución local

Instalar las dependencias desde el lock existente. Se fija `@playwright/test` en `1.66.1`. Se usa el CLI de esa dependencia directamente para evitar el conflicto con el ejecutable `playwright` que puede aportar Next.

```bash
pnpm install --frozen-lockfile
node node_modules/@playwright/test/cli.js install chromium
node --test tests/m14/safety.test.mjs
node node_modules/tsx/dist/cli.mjs --test tests/m14/policy.synthetic.test.ts tests/m14/reporter.synthetic.test.ts tests/m14/network.synthetic.test.ts
node scripts/m14/run.mjs --synthetic --output /ruta/fuera-del-repo/m14-sintetico
node scripts/m14/run.mjs --public --output /ruta/fuera-del-repo/m14-publico
```

El servidor de componentes sintéticos escucha exclusivamente en `127.0.0.1:4174`. Sus archivos se generan en un directorio temporal. No es una ruta de la aplicación ni un bypass desplegable.

Para el modo completo se necesitan un archivo de perfil privado y cinco estados de navegador privados, suministrados expresamente por el entorno de pruebas autorizado. No se buscan archivos de credenciales. Todos deben estar fuera del repositorio, ser archivos regulares sin symlinks y tener permisos `0600`.

```bash
M14_PROFILE_FILE=/ruta/privada/perfil-sintetico.json \
M14_DEPLOYED_SHA=<SHA-del-despliegue-staging-acreditado> \
node scripts/m14/run.mjs --full --output /ruta/fuera-del-repo/m14-completo
```

El perfil usa `schema: io.m14.synthetic-stage.v1`, el origen exacto de staging y las declaraciones `syntheticDataOnly: true` y `noExternalIntegrations: true`. Los roles son `superadmin`, `tecnico-jesus`, `tecnico-alejandro`, `contabilidad` y `actuando-tecnico`. Cada uno aporta `userId`, email `m14-…@example.invalid`, rol nativo, estado de actuación, ruta del estado de navegador, marcadores propio/ajeno y APIs negativas adicionales.

Las declaraciones sobre el dataset y las integraciones deben corresponder al entorno sintético real. El archivo no crea ese entorno. M14 compara la sesión nativa con la identidad declarada antes de probar permisos. Requiere árbol Git limpio, rama `staging`, SHA desplegado acreditado y SHA remoto de staging sin cambios al empezar y al terminar.

## Lectura segura e informes

Las peticiones de navegador solo pueden ir a `https://staging.internetoperadores.com`. Se bloquean métodos de escritura, producción, Azure, ISP, callbacks de autenticación, crons, sincronizaciones y exportaciones. El proceso hijo no hereda URLs de base de datos, variables Azure ni secretos de despliegue.

Cada salto HTTP se consulta con `maxRedirects: 0`. Antes de entregar una redirección al navegador se valida su destino. Las pruebas negativas verifican que una redirección a producción, Azure o un cron no se siga.

No se guardan cookies ni respuestas privadas. Capturas, vídeo y trazas están desactivados. También se sustituye la API de snapshot accesible que Playwright usa automáticamente al fallar; el informe no incluye el árbol de una página privada. Los errores propios usan códigos estables, sin imprimir el contenido comparado.

Cada ejecución produce `INFORME-M14.md`, `resumen.json` y un informe HTML. Los archivos quedan fuera del repositorio. CI adjunta el resumen y el HTML incluso cuando la comprobación falla. El log técnico local no se sube como artefacto.

## CI y publicación

El workflow propio `m14-validacion.yml` ejecuta las pruebas sintéticas en los pushes de la rama M14 y staging, y en PR hacia staging. Puede ejecutar lectura pública después de un despliegue de la URL canónica. El modo completo solo corre por `workflow_dispatch` explícito sobre staging, como `m14/completo-manual`, y falla si faltan las sesiones o el SHA acreditado. No se ejecuta automáticamente en PR a `main`. Los paths y SHA declarados en configuración no provisionan archivos ni sesiones en un runner alojado.

La protección actual de `main` solo exige `areas/publicacion`. El workflow independiente no equivale a enforcement. El parche aditivo de 58 líneas sigue pendiente de revisión de WEB y no se aplica a Áreas ni bloquea su cola. Esta tarea no modifica `main`, la protección de ramas ni producción. Producción conserva el adelante de Víctor, una copia proveedor o pg_dump de versión correcta comprobando restauración, PR revisado, CI y pruebas verdes y despliegue anterior anotado; sin fases o pins añadidos. M14 no impone por inercia un requisito imposible de cinco perfiles.

`with-publication-gate.sh` es una herramienta opcional, no conectada automáticamente a Áreas ni a la cola. Si se invoca expresamente, conserva el wrapper de Áreas, su lock y su validación de la orden; dentro del mismo lock exige M14 completo antes del comando autorizado. No acepta recibos viejos, resultados sintéticos ni omisiones. No publica por sí mismo ni sustituye el adelante de Víctor transmitido por Claude.

## Comprobación de Víctor y Claude

En escritorio, revisar que el informe distinga pruebas correctas, bloqueos y avisos de tiempo. Con los perfiles sintéticos autorizados, comprobar que los técnicos solo vean sus cuatro pantallas Draxton y su portal. Contabilidad no debe ver nóminas administrativas, márgenes ni herramientas del propietario.

En 390 px, abrir y cerrar el menú, recorrer cada pantalla autorizada y confirmar que la página no se desplaza lateralmente. En Mis nóminas debe aparecer solo el documento sintético propio. En la sesión efectiva de actuación debe verse el aviso y conservarse la restricción técnica.

## Historial y turno

Las unidades de desarrollo son la matriz y las reglas M14, el informe/CI modular/gate explícito, y la interfaz sintética/guardas de seguridad. Se entregan tres commits convencionales y sus títulos a la integradora. El historial funcional se registra tras la fusión y publicación en staging; M9 conserva su canal exclusivo mientras WEB no cambie esa asignación. No se usan credenciales compartidas ni una conexión de producción como alternativa.

La rama y el Preview pueden desarrollarse y probarse sin turno. Solo la fusión en staging espera a la integradora. El Preview no amplía el destino permitido de la batería: las lecturas reales siguen limitadas a staging. Si el modo completo sigue bloqueado, se entrega la herramienta probada con la limitación explícita y enforcement pendiente; no se afirma E2E real completo. M15 ya no depende del cierre M14. No se crean usuarios, se inicia login, se refresca actuación ni se inventan tokens para conseguir un verde.
