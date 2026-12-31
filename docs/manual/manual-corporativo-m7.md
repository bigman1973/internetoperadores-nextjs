![Internet Operadores](assets/logo.png)

# Manual corporativo de la web y del panel

*Continuidad, uso y desarrollo de Internet Operadores*

**M7 · Borrador completo para revisión de Claude**

| Control documental | Edición |
|---|---|
| Versión | 0.9 · primer borrador |
| Fecha | 24 de diciembre de 2026 |
| Destinatario principal | Programador que se incorpora al proyecto |
| Otros destinatarios | Dirección, responsables de área y usuarios autorizados |
| Elaboración | Manus AI · encargo de Dirección |
| Aprobación | Por confirmar tras revisión de Claude y Dirección |
| Clasificación | Manual técnico corporativo; sin secretos ni datos económicos reales |
| Referencia visual | Guía de Conectividad Empresarial 2026 |

> «Como si Claude, Manus y yo desapareciéramos». El objetivo es que otra persona pueda entender el sistema, incorporarse y mantenerlo sin depender de conversaciones anteriores.

<!-- INDICE -->

# Índice de contenidos

1. Resumen para dirección — dos páginas.
2. Mapa de sistemas y configuración real.
3. Guía del programador: empezar el primer día.
4. Arquitectura del código y áreas de negocio.
5. Manual de uso: los siete grupos del panel.
6. Usuarios, grupos, permisos y Actuar como.
7. Operación, publicación y recuperación.
8. Seguridad, datos y RGPD.
9. Estado actual y hoja de ruta 2027.
10. Anexos: glosario, rutas, tablas, crons, configuración y responsables.

En PDF y Word, el índice incorpora la paginación de su propia edición. En Markdown, busque el título o el nombre de una ruta. El Word es editable; la fuente común de contenido es este Markdown.

<!-- CONTENIDO -->

# 1. Resumen para dirección

## 1.1. Qué tenemos y para qué sirve

Internet Operadores reúne la web comercial, el panel administrativo, el portal del cliente y el portal del empleado en una aplicación. La web presenta servicios y recoge solicitudes. El panel coordina clientes, contratos, finanzas, proyectos, personas y administración. Los portales limitan la información al ámbito del cliente o empleado. [1] [2]

ISP conserva la autoridad sobre sus datos de clientes, contratos, tarifas, facturas y remesas. El panel consulta ese origen y mantiene copias y decisiones locales. Microsoft proporciona identidad, documentos y canales de correo y agenda. PostgreSQL conserva las relaciones, decisiones, estados y registros de la aplicación. Los documentos bancarios se importan; el confirming revisado no ordena pagos al banco. [3] [4]

La dirección dispone de consultas y seguimiento, según sus permisos. Comercial trabaja en CRM, leads y contratos. Contabilidad revisa facturación, documentos, banco y conciliación. Coordinación gestiona proyectos y grandes cuentas. RRHH y revisores autorizados operan personal y gastos. Cada empleado consulta y registra lo suyo. Un rol no equivale a acceso universal: hay restricciones por apartado, acción, entorno e identidad.

La producción observada está en `www.internetoperadores.com`. El dominio raíz redirige a ella. Staging está en `staging.internetoperadores.com`, asociado a la rama `staging` como Preview de Vercel. Su puerta precede al acceso administrativo. El panel de producción redirige al login si no hay sesión. No se ha cambiado producción, Azure, usuarios, secretos ni información de negocio para redactar este manual. [5] [6]

El corte de código de staging es `20ec8c09d97877f6327f75a09c16adddf1ebc28e`. Producción sirve `e538a0a10f3dcfb4e7fca8bd17489140d82e0071`, de `main`. Son árboles distintos. La diferencia es amplia y obliga a preparar entregas selectivas: no debe promoverse staging entero como si fuera una pequeña actualización.

El menú de staging observado tiene siete grupos: Inicio, Clientes, Dinero, Proyectos, Equipo, Mi espacio y Herramientas. Sus enlaces se filtran por permisos y disponibilidad. Las capturas de este manual muestran navegación real recortada, sin personas ni cifras. Los pasos se apoyan en el código; no se han confirmado operaciones de negocio para obtener imágenes.

**La continuidad exige cuatro custodias:** repositorio y publicación, base de datos, documentos privados y credenciales/consentimientos. Tener el código no recupera por sí solo los otros tres recursos. El manual identifica dónde comprobarlos y qué cargo debe asumirlos; las custodias reales pendientes se señalan «por confirmar».

<!-- PAGEBREAK -->

## 1.2. Dónde estamos y qué decisiones hacen falta

El repositorio contiene módulos comerciales, financieros, de permisos y de personas con pruebas y guardas específicas. Conserva también caminos antiguos, SQL manual y documentación de distintas fechas. La versión técnica actual es Next.js 16 y React 19, aunque las instrucciones históricas hablaban de Next.js 14. El build local pasó con una base vacía de prueba. La comprobación independiente de tipos y el comando de lint presentan deuda; el build omite errores de TypeScript.

M1–M6 son encargos en curso al corte: adaptación móvil, rapidez, estado y avisos, tesorería, renovaciones e informes de grandes cuentas. Se documentan sus objetivos, no como entregas terminadas. M7 aporta el manual y una rama documental con PR hacia staging; no publica funcionalidad ni cambia el negocio.

| Decisión de dirección | Motivo y responsable propuesto |
|---|---|
| Nombrar titular y suplente de continuidad | Dirección debe asignar responsabilidad sobre Vercel/GitHub, Railway y Microsoft 365. Las personas y accesos actuales están por confirmar. |
| Aprobar una política de copias y recuperación | Deben quedar fijados frecuencia, retención, cifrado, última restauración ensayada y pérdida de datos admisible. Responsable de plataforma con Contabilidad y RRHH. |
| Cerrar la matriz de permisos | El código distingue roles, permisos adoptados y compatibilidad antigua. El propietario del panel debe validar accesos reales y revocaciones, con cada responsable de área. |
| Revisar la puerta de staging y autorizaciones legacy | Hay una barrera heredada y rutas que no comparten la revalidación viva del panel. Responsable técnico y seguridad, sin reproducir sus credenciales. |
| Validar el calendario de procesos | Los crons Vercel apuntan a producción; Rentabilidad requiere un invocador externo de staging. Su registro y últimas ejecuciones están por confirmar. |
| Priorizar la estabilización técnica | Resolver lint, tipos, versiones Node y compatibilidades antes de ampliar funciones. Mantener pruebas de permisos, datos y regresión. |

Para 2027 se propone cerrar primero seguridad y recuperación; después aceptar M1–M6 con evidencias por entorno y perfil. El objetivo funcional es que dirección pueda confiar en cobertura y estados, y que usuarios encuentren un recorrido único para cada tarea. «Sin dato» debe conservarse cuando falta evidencia: una cifra incompleta no se convierte en cero.

Las prioridades no autorizan nuevas salidas a ISP, bancos, correo o proveedores de IA. Una publicación exige alcance aprobado, pruebas, build, copia restaurada y retorno compatible. La guía del programador explica cómo trabajar desde el primer día sin tocar esos recursos.

# 2. Mapa de sistemas y configuración real

## 2.1. Sistemas y fronteras

![Mapa de sistemas: entrega de código, aplicación y servicios externos](assets/mapa-sistemas.png)

El diagrama describe relaciones implementadas y el alojamiento verificado. Las flechas a integraciones describen capacidad de código; su apertura efectiva depende de permisos y configuración. Staging necesita recursos aislados, no una copia de los secretos productivos.

| Sistema | Función y frontera |
|---|---|
| Web pública | Selector empresa/particular, productos, soluciones, sectores, recursos, formularios, contratación y resultados de pago. Algunas tarifas se leen de PostgreSQL. |
| Panel `/admin` | Aplicación administrativa con sesión, menú filtrado, permisos de servidor y handlers de negocio. |
| Portal `/cliente` | Servicios, facturación, datos, soporte y seguimiento del alta para la identidad cliente. |
| Portal `/empleado` | Horas, gastos, solicitudes y documentos propios; tiene navegación y guardias propias. |
| GitHub | Fuente de código, PR, revisiones y checks. No almacena los respaldos privados ni las credenciales en esta entrega. |
| Vercel | Despliegues Next.js, dominios y funciones; producción y Preview asociados a referencias distintas. |
| Railway PostgreSQL | Persistencia principal. El código combina Prisma y SQL adicional. Roles y esquema efectivos: por confirmar con el administrador DB. |
| Microsoft Entra | Inicio de sesión y autorizaciones OAuth; no sincroniza automáticamente grupos locales según los callbacks revisados. |
| OneDrive/SharePoint | Documentos de facturas, nóminas, confirming y espacios documentales seleccionados. No se recuperan con un rollback de código. |
| ISP | Fuente maestra de datos de origen; conectores de negocio de lectura, con persistencia local controlada. |
| CaixaBank/BBVA | Fuentes documentales de confirming y extractos. Registrar una liquidación no ejecuta una transferencia. |
| Brevo | Lecturas de listas/cuenta y comunicaciones condicionadas; cuenta y aislamiento efectivos por confirmar. |
| HubSpot | Importación histórica y rutas de creación/actualización aún presentes. La salida del proveedor está en transición; no eliminar referencias sin plan. |
| Otros | Stripe, Vivid, Triple-A, IA/OCR, HRLog, Supabase Storage, Metricool y enlaces WhatsApp. Presencia de código no acredita contrato o servicio activo. |

![Portada real de la web pública, sin interacción con formularios](assets/web-publica.png)

La web ofrece selección de segmento y recorridos de consulta antes de contratar. `/contratar` usa la familia `payments`; `/alta-servicio` usa la familia `altas` y su documentación. Los checkout JavaScript antiguos siguen en el árbol. Su entrada comercial recomendada está por confirmar; no intercambiar recorridos ni ejecutar pagos de comprobación. [1] [3]

## 2.2. Vercel: equipo, proyecto, entornos y límites

| Elemento observado el 24/12/2026 | Configuración comprobada |
|---|---|
| Equipo | Internet Operadores · slug `internet-operadores` · ID `team_2NvuPFVP8bTyaAeSj4Bs4Q8f` |
| Proyecto | `internetoperadores-nextjs` · ID `prj_ON4XbAFLifMywPe2jArLJYax2kKb` |
| Framework y Node | Next.js · Node 22.x |
| Production | Rama `main`, deployment READY `dpl_37681up6hqR9cqHZRLUkMNPaKeyT` |
| Preview de staging | Rama `staging`, deployment READY `dpl_2uyjosFK9EiLVRnvnfJB69wJGQ5B` |
| Custom environments | No se encontraron; staging es rama Preview con dominio asignado. |
| Funciones predeterminadas | Fluid activado; región `sfo1`; timeout 300 segundos; memoria `standard`; elasticConcurrency desactivado. Revisar overrides por ruta. |
| Protección de Vercel | Password protection, SSO protection y trusted IPs desactivados en la configuración consultada; la aplicación conserva sus propias barreras. |
| Web Analytics | Sin activación registrada en el campo consultado. |
| Cuotas del plan y memoria en MB | Por confirmar. Los defaults no describen cuotas contractuales ni todos los límites de subida. |

Para comprobarlo, entrar con cuenta autorizada en el equipo y proyecto. **Deployments** muestra target, rama, SHA, estado, logs y aliases. **Settings → General** permite revisar framework, comandos y Node; **Functions** o el apartado equivalente muestra región y duración. **Settings → Environment Variables** muestra nombres y alcance; no copiar ni fotografiar valores. **Settings → Domains** contiene las asociaciones. **Cron Jobs/Schedules** permite revisar registros y logs. Los cambios corresponden al responsable de plataforma, con autorización y despliegue posterior cuando proceda. La interfaz puede cambiar de etiqueta. [5]

![Puerta real de staging: formulario vacío, sin credenciales](assets/puerta-staging.png)

Sin sesión, `/admin` de staging redirigió a `/acceso-staging?next=%2Fadmin`. Es una puerta de aplicación con formulario, no el antiguo desafío Basic HTTP. Superarla no concede una sesión administrativa ni permisos de negocio. Su custodia y sustitución segura están por confirmar; no se publica su credencial.

| Dominio | Asociación verificada |
|---|---|
| `internetoperadores.com` | Redirección al dominio `www.internetoperadores.com`. |
| `www.internetoperadores.com` | Producción, alias del deployment de main indicado. |
| `staging.internetoperadores.com` | Rama `staging`, alias del deployment Preview indicado. |
| `internetoperadores-nextjs.vercel.app` | Dominio del proyecto. Su existencia no sustituye la verificación del alias de negocio. |

El DNS es externo: servidores `ns1.dns-es.com` a `ns4.dns-es.com`. Las consultas públicas de www y staging devolvieron el CNAME `101fc02034e903fd.vercel-dns-017.com.`. Vercel informó ausencia de conflicto y configuración válida. El registrador, titular y acceso de gestión DNS están por confirmar. Cambiar un alias o un DNS es una operación distinta de fusionar código.

## 2.3. GitHub: ramas, protección y CI

El repositorio público es [bigman1973/internetoperadores-nextjs](https://github.com/bigman1973/internetoperadores-nextjs). La rama por defecto es `main`. `staging` no tiene protección al corte. `main` exige el check `areas/publicacion`, actualización estricta respecto a la base y reglas aplicadas a administradores. No admite force push ni borrado. La configuración de revisiones existe con cero aprobaciones requeridas; no garantiza una revisión humana efectiva. [6]

En **Settings → Branches/Rules**, revisar reglas vigentes. En **Actions**, abrir cada ejecución y sus logs. En **Settings → Secrets and variables → Actions**, revisar nombres y custodio sin extraer valores. Un status verde de Vercel verifica su deployment, no toda la aceptación funcional.

Solo hay dos workflows examinados: `areas-publication-gate.yml` y `update-historial.yml`. El primero ejecuta una batería local en PR/push a main; su despacho manual valida recibos y no despliega. El segundo escucha push a staging y usa `STAGING_DATABASE_URL` para el historial aislado. Una ejecución con éxito puede haber omitido la inserción si falta ese secreto. [7]

## 2.4. Base de datos, Microsoft y archivos

La conexión corporativa declarada es Railway PostgreSQL. La configuración de proyecto identifica el endpoint público y la base; este manual no publica una cadena de conexión. La identidad esperada por las guardas de staging es `io_staging_finanzas`, diferente del principal que el código espera para producción. La existencia, grants y segregación reales están **por confirmar**; un flag de solo lectura no crea un rol DB de solo lectura. [2] [3]

| Recurso | Dónde comprobarlo y quién debe hacerlo |
|---|---|
| Railway | Proyecto/servicio PostgreSQL: Variables, Settings, Backups y logs; administrador de base de datos. Proyecto exacto, plan, propietario y backup reciente por confirmar. |
| Referencia declarada de DB | Endpoint `yamanote.proxy.rlwy.net`, puerto 34880, base `railway`, usuario declarado `postgres`. Información del proyecto; no se ha conectado ni comprobado que estos parámetros sigan vigentes. La conexión completa y su secreto se custodian fuera de Git. |
| Esquema | `prisma/schema.prisma`, `prisma/migrations`, `prisma/manual` y SQL asociado; contrastar con `_prisma_migrations`, catálogo y grants de la base autorizada. |
| Entra | Tenant corporativo → App registrations y Enterprise applications; administrador Microsoft 365. Revisar nombre visible, redirect URIs, API permissions, consentimiento, certificados/secrets y expiración sin copiar sus valores. |
| Bibliotecas | SharePoint/OneDrive y permisos por recurso; administrador documental con Contabilidad o RRHH. Revisar sitio, drive, carpeta, propietarios y originales. |
| Credenciales | Vercel y GitHub Secrets; almacén corporativo y copias cifradas fuera de Git, por confirmar. Custodia por plataforma/M365/integraciones, no por una persona asumida. |

Las aplicaciones se identifican por **familia de código**, no por un nombre visible Entra inventado:

| Familia | Identificación nominal y permisos de código |
|---|---|
| Login | `AzureADProvider`, variables `AZURE_AD_*`; solicita `openid`, `profile`, `email`. Retorno de NextAuth: `/api/auth/callback/azure-ad` en el origen autorizado. |
| Outlook propio | `AZURE_AD_*` con aliases `AZURE_*`; `offline_access`, `User.Read`, `Mail.Read`, `Calendars.Read`, PKCE. Retorno `/api/admin/integraciones/outlook/callback`. |
| Correo corporativo | `lib/email.ts`, familia `AZURE_*` con respaldo `AZURE_AD_*`; token de aplicación `.default` y envío por Graph. Permiso concedido y ámbito de buzones: por confirmar. |
| Graph documental genérico | `MICROSOFT_GRAPH_*`; `.default`, con lectura y algunas operaciones de subida/movimiento. No es globalmente solo lectura. |
| Documentos destino | `FINANCE_DOCUMENTOS_GRAPH_*`; exige exclusivamente `Files.SelectedOperations.Selected` y recursos fijados por pins. |
| Documentos comparación | `FINANCE_DOCUMENTOS_COMPARACION_GRAPH_*`; aplicación separada de lectura legacy, GET-only y raíces exactas; sin fallback al cliente genérico. |

Los escritores M365 heredados conservan scopes de envío/escritura. Una nueva conexión Outlook de lectura no les añade permisos. Los consentimientos antiguos y actuales deben revisarse por separado. `.default` tampoco revela los roles realmente concedidos al service principal. Nombres visibles de apps, tenants, client IDs y grants reales: **por confirmar**; solo se publican los nombres de variables. [8]

| Ruta documental definida en código | Uso y comprobación necesaria |
|---|---|
| `2. Contabilidad y finanzas/2. Facturas recibidas/1. Facturas recibidas- Internet Operadores/2026` | Raíz heredada de facturas en `lib/finanzas/microsoft-graph.ts`. Confirmar biblioteca y continuidad de año; no asumir adaptación automática a 2027. |
| `4. Recursos Humanos/3. Nóminas` | Raíz del lector de nóminas de `lib/microsoft-graph.ts`, con subcarpetas mensuales. Confirmar acceso privado y correspondencia persona/período. |
| `STAGING_FINANZAS_NO_CONTABILIZAR/DocumentosPanel` | Namespace documental de pruebas definido en `documentos-panel-core.ts`. No mover originales de negocio aquí. |
| `10. Panel IO` | Raíz de destino documental de producción; Pendientes y Archivadas se resuelven por pins. Confirmar grants exactos y SQL manual de adjuntos. |

# 3. Guía del programador: empezar el primer día

## 3.1. Accesos que debe pedir y qué no tocar

Pida al responsable técnico acceso de lectura al repo y permisos para ramas/PR. Pida a plataforma acceso de lectura a Vercel y a un entorno de pruebas aislado. Pida al propietario del panel una cuenta de pruebas con permisos mínimos. El acceso Railway debe limitarse a la base de prueba. M365, ISP, correo y pagos solo se solicitan si el alcance lo necesita. No comparta cuentas ni use la sesión de otra persona como cuenta de desarrollo.

**Nunca sin autorización:** producción; main; variables o DNS; registros y consentimientos Entra; usuarios/ACL reales; credenciales; movimientos de documentos originales; SQL de corrección; conciliaciones/cierres; importaciones/sincronizaciones; correos/comunicados; pagos/webhooks; scripts de backfill o borrado. Los scripts `scripts/ejecutar-conciliacion.ts` y las migraciones no son comandos de incorporación.

## 3.2. Requisitos y versiones

| Herramienta/capa | Referencia comprobada |
|---|---|
| Node.js | `engines` y Vercel: 22.x. La prueba local usó 22.23.4. `.nvmrc` y `.node-version` conservan 20: resolver la discrepancia, no obedecerla automáticamente. |
| pnpm | Prueba local 11.25.0; CI fija su versión en el workflow. `package.json` no declara `packageManager`. No cambiar el lock durante la incorporación. |
| Next.js / React | Declarados `^16.1.4` / `^19.0.0`; resueltos por el lock instalado: 16.2.4 / 19.2.5. |
| Prisma / TypeScript / Tailwind | Resueltos: 5.22.0 / 5.9.3 / 3.4.19. NextAuth declarado `^4.24.10`. |
| Git y PostgreSQL | Git con acceso al repositorio; PostgreSQL local compatible. La prueba desechable de M7 utilizó PostgreSQL 16. Versión Railway real: por confirmar. |
| Dependencias nativas | Algunas rutas de PDF/imagen usan librerías y binarios; revisar `package.json`, documentación del módulo y fallos locales. No sustituir parsers por servicios externos para arrancar. |

## 3.3. Clonar e instalar sin cambiar el árbol

```bash
git clone --branch staging https://github.com/bigman1973/internetoperadores-nextjs.git
cd internetoperadores-nextjs
git status --short
git rev-parse HEAD
node --version
pnpm --version
pnpm install --frozen-lockfile
```

Compruebe la versión Node antes de instalar. `postinstall` genera el cliente Prisma; no aplica migraciones. Si el lock no es compatible, contraste la versión de pnpm usada en CI y pida una decisión al responsable. No regenere el lock para evitar un error local. `.npmrc` contiene compatibilidad heredada de peers; no la retire como parte de una tarea ajena.

## 3.4. Configuración local sin secretos en Git

`docs/manual/.env.example` es el catálogo documental completo con nombres vacíos y comentarios de propósito/origen. **No es una configuración para arrancar ni debe cargarse entero**: incluye variables automáticas del host, CI, herramientas, pruebas y compatibilidad histórica. El `.env.example` de la raíz no se modifica en M7.

Cree un `.env.local` privado con los nombres que necesita el alcance. Verifique que Git lo ignora antes de introducir material. El responsable entrega por canal seguro la configuración de prueba, no la de producción. Nunca incluya valores en capturas, PR, manual o incidencias.

```bash
git check-ignore .env.local
```

| Conjunto | Requisito práctico |
|---|---|
| `DATABASE_URL` | Solo una base desechable/aislada. Revisar host, base y usuario en privado antes de comandos Prisma. |
| `NEXTAUTH_URL`, `NEXTAUTH_SECRET` | Origen local y material local generado/custodiado; no recuperar el secreto productivo para desarrollar. |
| `AZURE_AD_*` | Solo si se prueba Microsoft; requiere app de pruebas, retorno autorizado y cuenta corporativa habilitada. |
| `OPENAI_API_KEY` | Hay constructores evaluados durante build. M7 usó un marcador local no funcional sin llamadas al proveedor. Una credencial real solo corresponde a una prueba de IA autorizada. |
| `FINANCE_*`, `AREA1_*`, `AREA4_*`, `RENTABILIDAD_*` | Configurar únicamente según el contrato del módulo y aislamiento demostrado. No abrir puertas para superar un error de acceso. |
| `MICROSOFT_GRAPH_*`, Selected, ISP, Brevo, HubSpot y pagos | Opcionales según alcance; no copiarlas desde producción. La ausencia puede hacer que un módulo falle cerrado. |
| `VERCEL_*`, `NODE_ENV`, `PATH`, `HOME`, `GITHUB_*` | Entorno automático o CI; no rellenar indiscriminadamente en `.env.local`. |

La aplicación no tiene un «modo demo completo» acreditado. Una base vacía permite parte del arranque y el build, no pruebas funcionales de todos los módulos. No ejecutar scripts de seed sin inspeccionar sus efectos y su procedencia.

## 3.5. Base de pruebas y arranque

Cree una base y un usuario locales, separados de Railway. Guarde su conexión solo en el archivo privado. Confirme su identidad con el administrador o cliente SQL de pruebas. Para un prototipo local vacío, `db push` crea el esquema modelado en Prisma; **no instala todos los objetos SQL** ni prepara un clon completo del negocio.

```bash
pnpm exec prisma validate
pnpm exec prisma generate
# Únicamente con DATABASE_URL comprobada como local/desechable:
pnpm exec prisma db push
pnpm dev
```

Abra el origen local que informe Next. El inicio de sesión corporativo puede necesitar un registro de pruebas de Entra. No añadir un bypass de autenticación ni crear cuentas privilegiadas reales para resolverlo. Para pruebas sintéticas, use los dobles previstos por la batería correspondiente.

Si se requiere fidelidad financiera o de permisos, el administrador debe restaurar una copia autorizada en una base aislada, aplicar únicamente el plan acordado y verificar triggers, funciones y grants. `prisma migrate deploy` no es una instrucción universal para una base antigua: existe SQL manual y un baseline histórico por confirmar. **Nunca `migrate reset`, `db push` o down SQL sobre Railway de negocio.**

## 3.6. Pruebas, lint, tipos y build

```bash
pnpm test:area4:inventory
pnpm test:areas:infra
pnpm lint
pnpm exec tsc --noEmit
pnpm build
```

Ejecute las baterías dirigidas al cambio después de revisar sus opt-ins y destinos: `test:area4`, `test:area4:usuarios`, `test:area4:registry`, `test:area4:dashboard`, `test:area4:performance`, `test:area5`, `test:isp:manda` y `test:draxton:actuaciones`. Algunas incluyen fases DB o HTTP opt-in; no activarlas por defecto. `test:areas` tiene un modo local separado de la evidencia de release. Los comandos exactos están en `package.json`; no existe un `pnpm test` general declarado.

| Comprobación propia de M7 en el corte | Resultado y límite |
|---|---|
| Instalación congelada | PASS. |
| `test:area4:inventory` | 11/11 PASS. Verifica inventario y contratos de registro, no todas las páginas HTTP. |
| Infraestructura básica aislada | 7/7 PASS mediante `pnpm exec node --test scripts/areas/infrastructure.test.mjs`. |
| `test:areas:infra` | 8/9 PASS. Falló la comprobación de batería local: seis suplementos de Conciliar. La batería interna informó 11/17; no acredita release. |
| `pnpm lint` | FAIL. Ejecuta `next lint`, retirado en la versión instalada; Next interpreta `lint` como directorio. Migración a ESLint CLI pendiente, no arreglada por M7. |
| `pnpm exec tsc --noEmit` | FAIL. Entre los errores hay handlers con params sin Promise incompatibles con Next 16. Detalle en el log local; no se modifica código en esta entrega. |
| `pnpm build` | PASS con DB local vacía y marcador no funcional de IA. Antes falló por falta de DB y después por constructor IA sin credencial. No se consultó Railway ni se probó red externa. |
| Garantía TypeScript del build | Limitada: `next.config.mjs` activa `ignoreBuildErrors`. Build verde no equivale a tipos correctos. |

Antes de **cada push** debe repetirse `pnpm build` en el árbol que se entrega. Si falla por entorno, documentar causa y resolverla en local sin abrir producción. Un build con DB vacía no valida importaciones, cuentas reales, correo o pagos.

## 3.7. Flujo de cambios y PR

La referencia de trabajo del proyecto es `staging`. Para evitar pisar trabajos simultáneos, coordine el alcance y siga la convención de ramas de área vigente. M7 tiene autorización específica para una rama documental nacida de staging y PR hacia staging; no hace push directo ni merge a main.

```bash
git fetch origin
# Verificar que la base aprobada es staging antes de abrir una rama:
git switch staging
git pull --ff-only origin staging
git switch -c docs/manual-corporativo-m7-20261224
```

Antes de editar, revise `git status`, archivos afectados y tareas activas. Los commits deben usar `feat:`, `fix:`, `refactor:`, `perf:`, `style:` o `ui:`. El prefijo alimenta el historial, pero no prueba que un cambio esté publicado. Incluya propósito, pruebas, riesgos, migraciones/variables necesarias y rollback en el PR. El revisor comprueba permisos y datos, además de UI.

La integración en staging y cualquier promoción a producción la realiza el responsable autorizado. Para producción se prepara un candidato selectivo sobre main vigente. No fusionar staging completo: al corte difiere de main en 764 archivos. El procedimiento de aceptación y recuperación está en el capítulo 7.

## 3.8. Añadir página, menú, permiso, API, cron o variable

| Cambio | Secuencia que debe seguir el desarrollador |
|---|---|
| Página administrativa | Crear `app/admin/.../page.tsx`; decidir servidor/cliente; autorizar antes de consultar datos; definir carga/error cuando proceda; registrar la superficie y disponibilidad; pruebas de sesión, denegación y minimización. |
| Entrada del menú | Actualizar `lib/area4/section-registry.ts` y, si afecta al ordenado, `components/admin/sidebar-navigation.ts`. Conservar queries, padres y aliases. No crear una segunda lista de permisos. |
| Permiso | Definir V/E/C/X y ámbito exacto; intersectar guardias nativas y restricciones de propietario; registrar API/página. Una nueva sección no hereda grants antiguos sin adopción prevista. |
| API | Crear `app/api/.../route.ts`; revalidar identidad y permiso dentro del handler; validación de cuerpo/query, origen e idempotencia para efectos; selección positiva de campos; errores sin secretos. |
| Cron | Handler con autenticación obligatoria y comparación segura, guardas de entorno/actor, idempotencia/lease y recibos; pruebas de cierre. Declarar calendario UTC solo si corresponde a producción. Para staging, invocador externo autorizado y documentado. No activar en esta entrega. |
| Variable | Añadir consumo server-only cuando sea sensible; nombre, finalidad, precedencia, alcance y falta de configuración en el catálogo; provisionar fuera de Git por plataforma. `NEXT_PUBLIC_*` llega al navegador y nunca contiene secretos. |
| Tabla/migración | Plan de esquema y datos, ensayo sobre restauración aislada, migración aditiva aprobada y retorno compatible; actualizar inventario y comprobar SQL fuera de Prisma. |
| Integración | Separar lectura de origen, persistencia local y salida externa. Guardar evidencia completa, límites/paginación y fallo cerrado; jamás convertir ausencia en cero o éxito. |

## 3.9. Archivos que debe conocer

| Archivo o carpeta | Para qué consultarlo |
|---|---|
| `package.json`, `pnpm-lock.yaml` | Scripts y versiones declaradas/resueltas. |
| `next.config.mjs`, `tsconfig.json` | Caché, límites, compilación y alias `@/*`. |
| `app/layout.js`, `components/RootRuntimeSurface.tsx` | Superficie pública/administrativa y cambio de runtime. |
| `app/admin/layout.tsx`, `app/admin/page.tsx` | Sesión, permisos iniciales, shell y dashboard. |
| `proxy.js` | Puerta staging, actuación, matriz de rutas y cortes de permisos/entorno. No es `middleware.ts` ni un microservicio. |
| `lib/auth.ts` | Providers, dominios permitidos, creación VISOR y callbacks JWT. |
| `lib/area4/section-registry.ts`, `policy.ts`, `live-admin.ts` | Catálogo, propietario, ACL viva y adopción. |
| `lib/prisma.ts`, `prisma/schema.prisma` | Cliente DB, guardas ISP/delegación y modelos. |
| `lib/finanzas/`, `lib/rentabilidad/`, `lib/area5/` | Lectores, comandos, runtime y reglas de negocio. |
| `lib/ispgestion/`, `lib/isp-origen-policy.ts` | Lectura ISP y propiedad de campos. |
| `lib/outlook-user-connection.ts`, `lib/area1-m365*`, `lib/microsoft-graph.ts` | Consentimiento, cifrado, correo/agenda y documentos. |
| `vercel.json`, `.github/workflows/`, `config/areas.json` | Crons, CI, turnos y puertas de release. |
| `docs/areas/FASE_0.md`, runbooks de cada módulo | Procedimientos; contrastarlos con código actual, porque algunos ejemplos están desactualizados. |

![Petición administrativa: navegador, proxy, permiso, handler y datos](assets/peticion.png)

Una petición atraviesa el proxy y los controles del handler. La autorización precede a SQL y Graph. El layout SSR entrega una foto inicial del menú, no una autoridad persistente. El cliente no puede inventar una identidad mediante una cabecera o un selector visual. [9]

## 3.10. Checklist de incorporación

| Comprobación del primer día | Evidencia que debe dejar |
|---|---|
| Identificar repo, rama y SHA | Registro del checkout y del alcance aprobado. |
| Verificar Node/pnpm y lock | Versiones locales, instalación congelada y sin diffs imprevistos. |
| Disponer de prueba aislada | Identidad de base revisada en privado; sin conexión de negocio. |
| Preparar configuración mínima | Archivo privado ignorado; solo nombres necesarios y custodia conocida. |
| Arrancar y conocer límites | Origen local, pantallas disponibles y módulos cerrados por falta de integración. |
| Ejecutar pruebas y build | Resultados separados de lint/tipos y de aceptación real; no ocultar fallos heredados. |
| Recorrer una página y una API | Identificar permiso de servidor, lector y campos devueltos. |
| Entender publicación y retorno | PR, check exigido, candidato selectivo, backup y artefacto compatible. |
| Saber a quién escalar | Responsable técnico, propietario del panel, plataforma, DB, M365 y negocio. |
| Entregar sin secretos | Diff limitado; manual/historial actualizados; revisión y build previos al push. |

# 4. Arquitectura del código y áreas de negocio

## 4.1. Una aplicación con varias superficies

El árbol operativo está en `app/`, no `src/app/`. `components/` contiene UI y contextos; `lib/` contiene servicios, reglas y acceso a datos. `hooks/`, `types/`, `config/`, `data/`, `public/`, `prisma/`, `scripts/`, `tests/` y `docs/` completan el repositorio. Hay JavaScript y TypeScript; `strict` está desactivado. [1]

`app/layout.js` declara español y monta el runtime compartido. `RootRuntimeSurface` distingue `/admin` del resto; al cruzar esa frontera hace una recarga completa. Los portales de cliente y empleado añaden layouts propios. El panel usa contexto de rol, sidebar de servidor/interactivo y dashboard dinámico. Las grandes cuentas y la conciliación tienen layouts anidados.

Las APIs viven en el mismo App Router. El inventario contiene 202 páginas TSX y 400 handlers TS, más 12 páginas JS y 11 handlers JS. Son archivos, no URLs únicas ni servicios separados. Los segmentos dinámicos son patrones; los permisos y puertas determinan disponibilidad.

## 4.2. Correspondencia de áreas

| Área o capa | Responsabilidad y límites |
|---|---|
| Área 1 | CRM/comercial, captación, empresas/contactos/listas/negocios, vínculo ISP y M365. Finanzas vinculada a CRM no convierte todo Dinero en Área 1. |
| Área 2 | El inventario funcional agrupa Finanzas, facturación, banco, costes y fiscalidad. La numeración corporativa exacta está por confirmar: hay también SQL `area2_subida_*`, y el registro no equivale a cinco aplicaciones. |
| Área 3 | Rentabilidad, documentos y proyecciones de conciliación según módulos/runbooks; usa SQL y entregas propias. Confirmar titularidad de módulos compartidos. |
| Área 4 | Usuarios, permisos, propietario, registro de superficies, menú, dashboard y controles transversales. No es un dominio exclusivo que absorba CRM o Finanzas. |
| Área 5 | Personal, gastos, cierres, nóminas propias/ajenas, horas y portal empleado; guardias salariales y de revisión específicas. |
| Módulos adicionales | Draxton/Exagrid, proyectos, sistemas, AAPP, certificaciones, asistente y peticiones. Algunos metadatos usan otros códigos de área. |

Los siete grupos del menú son presentación. El registro conserva agrupaciones históricas distintas. El ordenado depende del contexto financiero resuelto como staging, no solo del nombre Git. Fue observado en la sesión de staging de esta revisión. [10]

## 4.3. Datos, comandos y trabajo durable

Prisma usa `DATABASE_URL`, instancia compartida y middleware para propiedad ISP y mutaciones delegadas. Hay SQL raw, transacciones de solo lectura y tablas que no son modelos Prisma. El anexo enumera 235 modelos, 78 enums y 57 tablas adicionales solo SQL. No es un catálogo de tablas live; las migraciones aplicadas siguen por confirmar. [2] [3]

Una lectura consulta estado o proyección. Una propuesta calcula candidatos sin confirmar. Un comando crea una decisión duradera, con guardas, idempotencia y auditoría según el circuito. P2 guarda trabajos, leases, checkpoints, elementos y recibos para continuar entre invocaciones; cancelar no revierte lo comprometido.

En conciliación se conserva la relación movimiento–documento y la operación que la originó. En ISP se distinguen campos de origen, locales y mixtos. Las cargas autorizadas pueden actualizar la copia local de origen; no habilitan escrituras remotas. Un snapshot incompleto debe rechazarse y no cerrar clientes por ausencia accidental.

## 4.4. Caché, API y límites

Las reglas de headers declaran no caché para `/admin`, `/api`, `/login` y `/cliente`. Las páginas públicas y assets tienen reglas propias; tarifas usan revalidación. El portal empleado tiene layout dinámico, pero coincide con una regla genérica pública: revisar headers finales antes de certificar su caché efectiva. [1]

El límite configurado de Server Actions es 50 MB; no describe todos los uploads HTTP ni cuotas de Vercel. P2 limita duración y elementos por turno. El inventario de rutas registra métodos explícitos; exports indirectos deben comprobarse en su destino.

## 4.5. Interruptores de producción y precedencias

| Nombre o familia | Condición y alcance de código |
|---|---|
| `AREA1_FICHA_NUEVA_PRODUCCION` | Fuera de producción habilita la ficha nueva. En producción exige habilitación explícita tras recortar espacios y limita disponibilidad a los roles previstos. No concede permisos de empresa. Fuente: `lib/area1-puertas-produccion.ts:9–18`. |
| `AREA1_IMPORTACIONES_PRODUCCION` | Cierra las importaciones CRM en producción salvo opt-in explícito. La excepción ISP de importación exige además runtime productivo exacto, ausencia de sandbox/solo lectura, ruta y cuerpo limitados, archivo con huella autorizada y guardas de propietario/origen. Fuente: `lib/area1-puertas-produccion.ts:20–22`; `lib/area4/crm-isp-production-import.ts:13–59`. |
| `AREA1_VINCULOS_BLOQUE_PRODUCCION` | Puerta independiente y literal para el bloque local. Se intersecta con identidad financiera y ausencia de solo lectura; solo superficies registradas y métodos concretos. No abre importador ni sincronización general. Fuente: `lib/area1-puertas-produccion.ts:24–28`; `lib/area4/crm-vinculos-production.ts:12–62`. |
| `AREA1_ISP_MANDA_PRODUCCION` | Excepción independiente para la regla ISP manda. Requiere producción, opt-in literal, identidad exacta y ausencia de sandbox/solo lectura. No abre HubSpot, importador ni vínculos manuales vecinos. Fuente: `lib/area4/crm-isp-manda.ts:10–27`. |
| `AREA1_M365_PRODUCCION`, `AREA1_M365_SOLO_LECTURA` | La puerta general de ficha se habilita fuera de producción o mediante opt-in productivo. La lectura tiene una puerta independiente, literal, disponible en ambos entornos. Su excepción es un GET exacto, sin cuerpo/server action y con origen controlado; no autoriza enviar ni crear. Fuente: `lib/area1-m365.ts:16–51`. |
| `M365_STAGING_SANDBOX`, `M365_STAGING_TEST_EMAIL` | El modo aislado de M365 depende del entorno. La cabecera documenta desvío a buzón de prueba o no envío y agenda propia sin invitados. No deben confundirse con la puerta específica de lectura de Outlook. Fuente: `lib/area1-m365.ts:1–11`. Valores y consentimientos efectivos **por confirmar**. |
| `AREA4_STAGING_USER_APPLY`, `AREA4_STAGING_PREVIEW_HOST` | Aplicar propuestas requiere sandbox, runtime no productivo, URL de base aislada y ausencia de ambos bloqueos de solo lectura. Origen HTTPS y, para previews, host configurado exacto. Fuente: `lib/area4/users-proposals.ts:91–112`. |
| `AREA4_STAGING_SECTION_ASSIGN` | Asignación de secciones exige su opt-in propio y las guardas de entorno del aplicador de usuarios. La implementación reutiliza ese comprobador con habilitación interna de la puerta de usuarios; no se debe describir como requisito de activar ambas variables reales. Fuente: `lib/area4/section-assignments.ts:83–86`. |
| `AREA4_OWNER_USER_ID` | Identidad de propietario utilizada por políticas vivas; no es un interruptor genérico ni concede autorización por aparecer en el entorno. Fuente: Referencias de uso en `lib/rentabilidad/auth.ts:16–20` y política invocada `isArea4Owner`; configuración efectiva **por confirmar**. |
| `FINANCE_STAGING_SANDBOX`, `FINANCE_MODEL_PRODUCTION_ENABLED`, `FINANCE_AUTOMATIC_LINKS_DISABLED` | Identifican el runtime financiero y su separación. La identidad SQL se comprueba además de la configuración. La guarda de enlaces automáticos permanece separada de importar facturas. Fuente: `lib/finanzas/finance-runtime-safety.ts:15–29`; `docs/finanzas-publicacion-produccion-20261022.md:5–9`. |
| `FINANCE_BACKGROUND_SYNC_ENABLED`, `FINANCE_ONEDRIVE_SYNC_ENABLED`, `FINANCE_ISP_SYNC_ENABLED`, `FINANCE_SYNC_SYSTEM_ACTOR_ID` | P2 productivo exige puerta global, fuente habilitada y actor de sistema activo con escritura viva para ambas fuentes. Sandbox prevalece en el clasificador. Las rutas cron no quedan habilitadas por el modo manual de staging. Fuente: `lib/finanzas/sync-jobs/runtime.ts:11–34`; `lib/finanzas/sync-jobs/assembly.ts:63–96,139–163,488–562`. |
| `FINANCE_STAGING_ISP_READONLY` | Permite proveedor ISP de staging restringido a lectura cuando el aislamiento está verificado. No habilita el cron P2. Fuente: `lib/finanzas/sync-jobs/runtime.ts:42–68`. |
| `FINANCE_EXTERNAL_ACTIONS_DISABLED`, `FINANCE_DEPLOYMENT_READ_ONLY`, `IO_PRODUCTION_READ_ONLY` | Son controles distintos: el primero bloquea sincronizaciones/comunicaciones salvo excepciones exactas; los otros limitan escrituras. El proxy contiene excepciones concretas, no permiso general para todos los crons. Fuente: `proxy.js:1051–1070,1128–1166`; `lib/finanzas/sync-jobs/assembly.ts:488–562`; guardas de Área 1 anteriores. |
| `FINANCE_EASY_PRODUCTION_ENABLED`, `FINANCE_CONCILIAR_PRODUCTION_ENABLED`, `NEXT_PUBLIC_FINANCE_CONCILIAR_PRODUCTION_ENABLED` | Conciliar productivo requiere acuerdo entre runtime/modelo, puerta server, presentación pública e identidad exacta; la puerta de cliente solo oculta/muestra y nunca autoriza la API. Fuente: `lib/finanzas/conciliar-runtime.ts:30–104`; `lib/finanzas/easy-access-core.ts:4–26`. |
| `RENTABILIDAD_ENABLED`, `RENTABILIDAD_STAGING_ONLY`, `RENTABILIDAD_SYNC_APPROVED`, `RENTABILIDAD_SYSTEM_ACTOR_ID`, `RENTABILIDAD_STAGING_CRON_SECRET` | Diario analítico de staging: disponibilidad, excepción estrecha del proxy, aprobación de fuentes, actor y Bearer separados. El store verifica base/usuario aislados y actor activo. Una fuente bloqueada no detiene necesariamente las reconstrucciones analíticas disponibles. Fuente: `proxy.js:1150–1155`; `lib/rentabilidad/store.ts:16–33`; `lib/rentabilidad/automation.ts:7–10,60–115`; handler diario:19–29,78–84. |
| `RENTABILIDAD_SCHEDULER`, `RENTABILIDAD_SCHEDULE_ID`, `RENTABILIDAD_SCHEDULER_TARGET` | Metadatos/selección del invocador externo. La pantalla puede declarar registro según entorno e identificador; esto no prueba entrega futura o ejecución real. Fuente: `lib/rentabilidad/status.ts:6–31`; `scripts/run-rentabilidad-staging-daily.cjs:55–60`. |
| `ASSISTANT_CRON_ENABLED`, `ASSISTANT_MODE`, `ASSISTANT_DAILY_REPORT_HOUR`, `ASSISTANT_RETENTION_CRON_ENABLED`, `CRON_SECRET` | Informe: modo extractivo, producción, hora local, guardas financieras y Bearer obligatorios. Retención: ruta de ensayo separada, sin cron declarado y sin borrado. Fuente: `lib/asistente/cron.ts:20–33`; handlers de informe:9–22 y retención:15–24. |
| `AREA5_GESTORIA_EMAIL`, `AREA5_OCR_MODEL`, `AREA5_REVISORES` | Configuración funcional de borrador, OCR y revisión. No son activadores de un cierre cron; no sustituyen las guardas vivas de datos salariales. Fuente: `app/api/admin/area5-gastos/cierres/route.ts:35–55`; `lib/area5/server.ts` símbolo `AREA5_OCR_MODEL`; `lib/area5/core.ts` símbolo `AREA5_REVISORES`; `docs/area5-candidato-20261217.md:53–60`. |


Los valores no se publican. Lea la comparación exacta del código antes de configurar un interruptor: las familias no usan una sintaxis uniforme. Una puerta pública cambia presentación, no permisos; una puerta de módulo se intersecta con identidad DB, permiso vivo, origen y acción.

# 5. Manual de uso: los siete grupos del panel

## 5.1. Navegación y acciones

![Siete grupos reales del panel de staging](assets/menu-general.png)

Abra un grupo y después su apartado. Una flecha despliega hijos; cuando el contenedor tiene página, aparece «Abrir…». El menú resalta la ruta y abre sus antecesores. Los contenedores `#menu-*` no son URLs. Un grupo vacío puede desaparecer y una persona puede ver un menú reducido financiero o Draxton.

Las tablas describen **entradas implementadas**, no permisos concedidos a cualquier cuenta. El perfil es orientativo. Ver, Editar, Confirmar y Exportar son capacidades diferentes. Antes de una operación, compruebe entorno, persona efectiva, registro y período. Buscar, filtrar y abrir no es lo mismo que importar, sincronizar, aprobar, enviar o borrar.

**Capturas:** recortes reales del lateral de staging del 24/12/2026. Excluyen identidades y cifras. Algunos muestran solo el tramo superior del grupo; las tablas cubren los hijos completos revisados. No son una aceptación funcional de cada pantalla.

## 5.2. Inicio


![Inicio: recorte de navegación real de staging](assets/menu-inicio.png)


| Entrada y perfil orientativo | Pasos y controles |
|---|---|
| **Dashboard** — `/admin` — Punto de entrada con bloques y accesos autorizados. Usuario del panel; supervisión según sus permisos. | Abrir Inicio → Dashboard. Revisar avisos y bloques disponibles. Entrar a la pantalla origen para investigar un caso. Si se dispone del selector de persona, comprobar qué vista se está mostrando. **Control:** Los bloques dependen de permisos y lectores específicos. El registro distingue lectores con datos de otros marcados `soon`; no todos los bloques deben describirse como funcionalidad completa. La selección de persona del dashboard no debe confundirse con «Actuar como». |
| **Estadísticas** — `/admin/estadisticas` — Consulta de evolución mensual, clientes y segmentos. Gerencia o perfil autorizado de análisis. | Elegir el período y cambiar entre Evolución Mensual, Por Cliente y Por Segmento. Comparar siempre períodos equivalentes. **Control:** La página exige autenticación. El código de UI no acredita actualidad o integridad de las cifras. No incorporar al manual ejemplos de importes o datos reales. |


**Uso de continuidad.** Dashboard ayuda a decidir dónde entrar, pero el registro origen es la referencia para actuar. Un bloque ausente puede deberse a permisos; no justifica probar una URL administrativa que no corresponde al perfil.

Fuentes de navegación: `components/admin/sidebar-navigation.ts`, `lib/area4/section-registry.ts` y páginas/componentes de las rutas indicadas; referencias del corte. [10]


## 5.3. Clientes


![Clientes: recorte de navegación real de staging](assets/menu-clientes.png)


### Entradas principales

En este grupo, **Resumen CRM** conserva el enlace `/admin/crm` y agrupa **Todos los clientes**. Empresas, Particulares, Contactos, Leads y el resto se acercan al primer nivel. Los contenedores sintéticos **Leads** y **Grandes cuentas** solo organizan las páginas existentes. Fuente de esta transformación: `components/admin/sidebar-navigation.ts:75–96,128–191`.

| Entrada y perfil orientativo | Pasos y controles |
|---|---|
| **Resumen CRM** — `/admin/crm` — Agenda, tareas, clientes a cuidar, ventas en curso y calidad de la base. Comercial / gerencia con permiso CRM. | Desplegar Resumen CRM y abrir su enlace. Usar la búsqueda global; revisar Mi día y tareas. Seguir el enlace a contacto, empresa o negocio antes de actualizar información. **Control:** La agenda M365 y el alcance de la vista tienen condiciones propias. Un bloque de newsletter o limpieza no equivale a autorización para enviar o fusionar datos. |
| **Resumen CRM → Todos los clientes** — `/admin/clientes` — Listado general de clientes y sus filtros. Atención al cliente / comercial. | Abrir la hoja dentro de Resumen CRM. Buscar por nombre o identificador; ajustar estado, segmento, tipo de persona, facturación y suscripción. Abrir la ficha de la fila correcta; para alta usar Nuevo cliente. **Control:** «Activo», «activo con facturación» y «sin contratos» son filtros distintos. La sincronización no es una búsqueda. Alta y edición cambian registros; no inventar IDs en las rutas. |
| **Empresas** — `/admin/crm/empresas` — Directorio CRM de empresas y autónomos. Comercial B2B. | Buscar la empresa, revisar la fila y entrar a su ficha `/admin/crm/empresas/[id]`. Contrastar identidad y vinculaciones antes de cambios. **Control:** No es el mismo listado que Todos los clientes con segmento EMPRESA. La página incorpora un componente de migración: esas operaciones necesitan control separado. |
| **Particulares** — `/admin/clientes?segmento=PARTICULAR` — Acceso al listado de clientes prefiltrado para particulares. Atención al cliente. | Abrir Particulares, comprobar que el segmento sigue seleccionado y aplicar búsqueda/estado. Acceder al registro correcto. **Control:** La query forma parte de la entrada real. No reemplazar esta ruta por una supuesta `/admin/crm/particulares`. Otros filtros pueden reducir más la lista. |
| **Contactos** — `/admin/crm/contactos` — Directorio de personas CRM con filtros de estado, área, unidad, lista y negocio. Comercial / marketing autorizado. | Buscar contacto. Ajustar filtros si hay homónimos o duplicados. Abrir `/admin/crm/contactos/[id]` y verificar contexto antes de editar o contactar. **Control:** Un correo duplicado o ausente es una señal de calidad, no una autorización para deduplicar automáticamente. Mantener separadas identidad, pertenencia a lista y situación del negocio. |
| **Leads** — contenedor `#menu-leads` — Despliega los tres circuitos siguientes. Comercial. | Desplegar y elegir Generales, Soluciones o Mantenimiento según origen y servicio. **Control:** No es una página ni un cuarto tipo de lead. El ordenado elimina apariciones duplicadas, no URLs. |
| **Leads → Generales** — `/admin/leads` — Workspace de leads con formulario de migración web y vista ASISTENTE. Comercial / marketing. | Abrir Generales; elegir la vista de trabajo y revisar los leads de ese origen. Seguir el detalle `/admin/leads/[id]` cuando corresponda. **Control:** No confundir la vista ASISTENTE de este workspace con el módulo Asistente IA en Herramientas. Operaciones internas exactas del componente hijo: **por confirmar**. |
| **Leads → Soluciones** — `/admin/leads-soluciones` — Seguimiento de oportunidades por solución y estado. Comercial de soluciones. | Filtrar por solución y estado; revisar oportunidad; abrir el detalle `/admin/leads-soluciones/[id]` antes de actualizar seguimiento. **Control:** Ganado, perdido y descartado son estados diferentes. No suponer que cambiar estado crea un contrato o alta ISP. |
| **Leads → Mantenimiento** — `/admin/leads-mantenimiento` — Oportunidades de mantenimiento IT por tipo de cliente, estado y existencia de oferta. Comercial de mantenimiento. | Ajustar tipo/estado/oferta; buscar nombre o empresa. Abrir `/admin/leads-mantenimiento/[id]` y usar el vínculo CRM cuando esté disponible. **Control:** Eliminar pide confirmación y se describe en UI como irreversible. No usar eliminación para dar por perdida una oportunidad. |
| **Contratos** — `/admin/contratos` — Consulta de contratos con agrupaciones por cliente/producto. Comercial / atención al cliente. | Buscar contrato o cliente; ajustar filtros; desplegar cliente y producto hasta ver la fila concreta. Verificar fechas, estado y producto. **Control:** Una fila de contrato no acredita por sí sola cobro bancario. No confundir número de contrato con ID interno o factura. |
| **Altas pendientes** — `/admin/altas-pendientes` — Seguimiento de contratos firmados aún no incorporados a ISP. Comercial / operaciones autorizadas. | Filtrar estado y tipo Particular/Empresa. Abrir `/admin/altas-pendientes/[id]` y revisar qué queda pendiente. **Control:** El resumen define pendientes de ISP; no equivale a una lista de servicios ya activos. Pasos exactos de cierre del detalle: **por confirmar**. |
| **Grandes cuentas** — contenedor `#menu-grandes-cuentas` — Acceso a Draxton y Exagrid. Responsable de grandes cuentas. | Desplegar y seleccionar la cuenta y después su apartado. **Control:** No es una nueva autorización. Finanzas Draxton permanece en Clientes aunque su función sea financiera. |
| **Tarifas** — `/admin/tarifas` — Catálogo comercial y su presentación en web. Comercial / administración autorizada. | Localizar tarifa por categoría. Revisar sus opciones y visibilidad. Usar `/admin/tarifas/nueva` o `/admin/tarifas/[id]/editar` solo para altas/cambios aprobados. **Control:** Los controles Particular/Empresa de publicación afectan presentación web. Eliminar y reordenar no son consultas. Comprobar precio, coste y cuota de alta sin divulgar datos reales. |
| **Subida de precios** — `/admin/subida-precios` — Simulación de escenarios por ámbito/producto/cliente y decisiones autorizadas. Gerencia o propietario real habilitado. | Elegir período y ámbito. Revisar escenario en Resumen, Por producto y Por clientes; comparar efecto antes de guardar o aprobar, si procede. **Control:** Acceso especial del rol principal y del runtime/dataset. Simular o exportar un escenario no acredita que el cambio se haya aplicado en ISP ni que se haya comunicado al cliente. |
| **Listas** — `/admin/crm/listas` — Listas y segmentos CRM. Marketing / comercial autorizado. | Buscar lista; filtrar tipo Activa, Estática o Instantánea, área y uso. Abrir `/admin/crm/listas/[id]`; comprobar miembros y última sincronización. **Control:** Una instantánea y una lista activa no se actualizan del mismo modo. Pertenencia a lista no equivale a consentimiento de envío. |
| **Partners** — `/admin/crm/partners` — Consulta del contexto comercial de partners. Comercial responsable del canal. | Abrir listado, identificar el partner y seguir el enlace CRM de la oportunidad cuando corresponda. **Control:** No sustituye a Todos los clientes filtrado por PARTNER. La página usa `LeadCrmLink`; un vínculo no acredita que los registros se hayan fusionado. |
| **Migración Adamo** — `/admin/clientes/migracion-adamo` — Seguimiento de clientes en migración, alternativas, respuestas y comunicaciones. Responsable de migración / atención al cliente. | Filtrar cliente/estado/prioridad; revisar alternativa y notas; decidir comunicación y comprobar destinatarios antes de enviar. **Control:** Enviar email tiene efecto externo. Resetear borra email enviado, respuesta, alternativa y notas según el diálogo de confirmación. No resetear como método de refresco. |


En las referencias abreviadas `Registro :n–m` de esta sección y las siguientes, el archivo es siempre **`lib/area4/section-registry.ts`**. Las líneas del registro verifican la entrada y su ruta; las páginas/componentes verifican las señales de uso. Los números de línea corresponden al commit indicado, no a versiones futuras.

### Grandes cuentas → Draxton

**Draxton** — `/admin/clientes/ggcc/draxton` — es una entrada desplegable con hijos. Su página raíz busca una pestaña accesible; el código deriva a Finanzas para SUPER_ADMIN sin simulación. La autorización efectiva del destino sigue siendo independiente. Fuentes: registro `:2692–2696`; `app/admin/clientes/ggcc/draxton/page.tsx:7–42`.

El menú mantiene los nombres siguientes. **Draxton · Contratos**, **Draxton · Finanzas** y **Draxton · Proyectos singulares** conservan ese prefijo en el árbol. Los perfiles operativos restringidos pueden ver solo una parte y disponer de componentes de consulta o circuitos específicos; no heredan las acciones del propietario.

| Entrada y perfil orientativo | Pasos y controles |
|---|---|
| **Actualizaciones** — `/admin/clientes/ggcc/draxton/actualizaciones` — Registro de ejecuciones, planificación, imputación a contratos y tarifas de conversión. Coordinación técnica Draxton. | Elegir pestaña. Identificar técnico/nivel, modalidad remota o presencial y planificación. Revisar el contrato antes de imputar. **Control:** Hay eliminaciones diferenciadas de imputación, tarifa, planificación y ejecución. La variante restringida usa un componente operativo distinto; no asumir el mismo conjunto de acciones. |
| **Contrato de guardias** — `/admin/clientes/ggcc/draxton/contrato-guardias` — Incidencias, calendario de guardias y dashboard/informes. Responsable de guardias y técnicos autorizados. | Elegir la vista; revisar semana, técnico y asignación. Registrar o revisar incidencia y su urgencia conforme al procedimiento interno. **Control:** Quitar una asignación, dar de baja un técnico y eliminar una incidencia son acciones distintas. La variante operativa restringida no debe documentarse como administración completa. |
| **Informes** — `/admin/clientes/ggcc/draxton/informes` — Elaboración y seguimiento de informes y su entrega. Coordinación de cuenta. | Revisar listado; abrir nuevo o editar; guardar; actualizar estado/entregado solo cuando proceda. **Control:** Marcar «entregado» cambia seguimiento, no demuestra envío por un canal externo. Eliminar requiere confirmación. |
| **KPIs** — `/admin/clientes/ggcc/draxton/kpis` — Indicadores mensuales por planta y año; importación de tickets e informe ejecutivo. Coordinación / gerencia autorizada. | Seleccionar Lleida, Barcelona o Todas; elegir año/mes. Revisar indicadores. Si se autoriza, importar tickets o registrar KPIs; abrir informe ejecutivo. **Control:** Importar tickets y guardar KPIs escriben. Verificar período y planta para evitar duplicados o comparaciones mezcladas. Una exportación contiene información de cuenta. |
| **Organigrama** — `/admin/clientes/ggcc/draxton/organigrama` — Relaciones y responsabilidades de la cuenta por ubicación. Coordinación / consulta operativa. | Filtrar ubicación y revisar jerarquía. En perfil editable, comprobar entidad y dependencia antes de guardar un nodo. **Control:** La UI restringida tiene «vista de consulta». Eliminar nodos o cambiar dependencia puede alterar lectura operativa; no hacerlo para ocultar un error. |
| **Personal** — `/admin/clientes/ggcc/draxton/personal` — Personal asignado al contrato y dedicaciones/niveles. Coordinación de recursos Draxton. | Revisar las asignaciones y su interpretación en horas o porcentaje. Contrastar contrato y período antes de solicitar cambios. **Control:** No es la ficha de RRHH general. El componente contiene lectura restringida (`parseReadonlyPersonal`); no inferir permiso para editar condiciones laborales. |
| **Proyectos** — `/admin/clientes/ggcc/draxton/proyectos` — Proyectos activos, mejoras ejecutadas y propuestas futuras vinculadas a contratos. Coordinación de cuenta. | Filtrar contrato, categoría, estado y responsable. Abrir o editar proyecto; revisar prioridad, responsable y vinculación antes de guardar. **Control:** «Propuesta futura» no es «proyecto completado». Eliminar pide confirmación. No confundir estos registros con proyectos generales de `/admin/proyectos`. |
| **Seguimiento** — `/admin/clientes/ggcc/draxton/seguimiento` — Balance mensual de la cuenta. Coordinación / consulta de seguimiento. | Seleccionar año y revisar balances y desgloses mensuales. Investigar diferencias en el apartado origen. **Control:** La lectura viene de `seguimiento/balance-mensual`; no usar una cifra agregada para cambiar contratos o asignaciones sin revisar detalle. |
| **Draxton · Contratos** — `/admin/clientes/ggcc/draxton/contratos` — Contratos y recursos/documentación asociados a Draxton. Responsable contractual autorizado. | Localizar contrato, revisar vigencia y los apartados de personal, guardias, actualizaciones y proyectos asociados. Verificar la sociedad y el contrato antes de vincular recursos. **Control:** Contiene gestión y vínculos con efecto, además de consulta. No atribuir acceso financiero por tener permiso de contratos. |
| **Draxton · Finanzas** — `/admin/clientes/ggcc/draxton/finanzas` — Facturado, cobrado nominal, sin confirmar y confirming de sociedades de la cuenta. Propietario real habilitado. | Abrir la pestaña autorizada; revisar período/agrupaciones y evidencias de cobro. Usar las funciones de adjunto/importación de confirming únicamente con autorización específica. **Control:** El sidebar restringe esta área al propietario real. Cobrado nominal y cobro bancario no deben confundirse. Los adjuntos contienen documentos financieros. |
| **Draxton · Proyectos singulares** — `/admin/clientes/ggcc/draxton/proyectos-singulares` — Gestión de proyectos singulares con proveedores, personal, documentos y facturas vinculadas. Responsable de proyectos de cuenta. | Elegir proyecto; revisar las pestañas de proveedores, personal, documentación y facturas. Adjuntar documentación y vincular elementos solo tras comprobar el proyecto destino. **Control:** Subidas/OCR, asignaciones, vínculos y eliminaciones tienen efectos. La OCR no valida por sí sola un documento. No usar desvinculación para corregir una factura sin revisar su origen. |


**Actuaciones facturables**, ruta `/admin/clientes/ggcc/draxton/actuaciones-facturables`, figura en `lib/area4/section-registry.ts:768` como página de vista V, solo staging, con apariciones de menú `agrupado` e `historico`. La captura no acredita su visibilidad efectiva para todos los perfiles. Para trabajar en ella, verificar primero el permiso de vista y la navegación en staging; el procedimiento operativo aprobado de la cuenta y su enlace efectivo quedan **por confirmar**. No inferir permiso de edición o disponibilidad en producción.

### Grandes cuentas → Exagrid

| Entrada y perfil orientativo | Pasos y controles |
|---|---|
| **Exagrid** — `/admin/clientes/ggcc/exagrid` — Acceso a finanzas de Exagrid. Responsable de cuenta autorizado. | Abrir Grandes cuentas → Exagrid; la raíz redirige a `/admin/clientes/ggcc/exagrid/finanzas`. Revisar factura y estados de cobro/pago; usar edición o adjuntos solo si corresponde. **Control:** Finanzas es el destino de la entrada, no un hijo independiente añadido al sidebar. Guardar y subir archivo cambian información. Pendiente, parcial y cobrado no son intercambiables. |


Fuentes de navegación: `components/admin/sidebar-navigation.ts`, `lib/area4/section-registry.ts` y páginas/componentes de las rutas indicadas; referencias del corte. [10]


La convención del proyecto mantiene siete categorías principales de tarifas: INTERNET, TELEFONÍA MÓVIL, TELEFONÍA FIJA, HOSTING, BACKUP Y CLOUD, COMUNICACIONES UNIFICADAS y EQUIPOS Y HARDWARE. Use las subcategorías predefinidas de cada una; su inventario activo se revisa en Configuración, sin crearlas como prueba.

## 5.4. Dinero


![Dinero: recorte de navegación real de staging](assets/menu-dinero.png)


### Resúmenes, facturación y proveedores

| Entrada y perfil orientativo | Pasos y controles |
|---|---|
| **Resumen financiero** — `/admin/finanzas` — Resumen de entradas/salidas, períodos y categorías. Contabilidad / gerencia autorizada. | Elegir período; revisar resumen y categorías. Abrir desglose de salidas cuando se necesite identificar movimientos. **Control:** Los agregados dependen de clasificación y cobertura bancaria. Consultar aviso de cobertura; no dar por cerrado un mes solo porque se ve el resumen. |
| **Facturación** — `/admin/facturacion` — Facturación emitida, evolución y seguimiento de cobros. Contabilidad / comercial autorizado. | Elegir año; revisar resumen y Facturas emitidas. Buscar factura/cliente. Pasar a cobros o Conciliar para casos «Por confirmar». Exportar solo con permiso. **Control:** La UI distingue Cobrada (banco), Por confirmar y Sin extracto. No marcar por interpretación propia una factura como cobrada. El CSV puede contener información de clientes. |
| **Cobros pendientes** — `/admin/finanzas/cobros-pendientes` — Listado de importes pendientes por cliente/factura y antigüedad. Administración de cobros. | Buscar cliente, factura o CIF. Filtrar forma de cobro y antigüedad; recorrer páginas. Investigar la factura y su evidencia bancaria antes de reclamar. **Control:** Transferencia y confirming son formas distintas. Un filtro de antigüedad no acredita que el cobro no exista en otro período o esté sin conciliar. |
| **Gastos del equipo** — `/admin/gastos-extras` — Gastos y horas extra del equipo con estados y sincronización. Revisor / administración autorizada. | Elegir Gastos u Horas Extra. Filtrar año/mes, empleado, estado y tipo. Revisar la fila antes de una acción o sincronización. **Control:** Sincronizar y actuar no son refrescos inocuos. Esta ruta no es el circuito nuevo Revisar gastos de `/admin/gastos-nominas`. |
| **Facturas de proveedores** — `/admin/finanzas/facturas` — Facturas recibidas, estado, documentos, calidad y conciliación. Contabilidad. | Filtrar proveedor y fecha; localizar factura; abrir `/admin/finanzas/facturas/[id]`. Revisar antes de cambiar estado, clasificar reparto o vincular movimiento candidato. **Control:** Actualizar estado y conciliar escriben. Los paneles de calidad, estimación fiscal y sincronización no equivalen a aceptación contable definitiva. Evitar vínculos solo por importe. |
| **Banco** — contenedor `#menu-banco` — Despliega Movimientos, Conciliar, Remesas, Conciliar tickets e Importar. Contabilidad. | Desplegar y elegir la tarea. Para el cierre, comenzar por cobertura de extractos antes de confirmar asociaciones. **Control:** No es una pantalla ni un permiso financiero nuevo. Las entradas disponibles cambian con la puerta Conciliar. |
| **Rentabilidad** — `/admin/rentabilidad` — Análisis económico con versiones/períodos y estado de fuentes. Propietario real habilitado en staging. | Revisar el período y el estado de cobertura/calidad; abrir los desgloses autorizados para explicar una diferencia. **Control:** Solo staging en disponibilidad del menú y propietario real en evaluador. No divulgar márgenes de clientes ni copiar resultados reales a capturas/manual. La página contiene varios modos de lectura; el modo activo depende de runtime/query. |
| **Presupuesto** — `/admin/finanzas/presupuesto` — Versiones del presupuesto y sus líneas. Contabilidad / gerencia con permisos específicos. | Seleccionar versión; revisar líneas. Crear versión o añadir/editar líneas si se permite; separar preparación de aprobación. **Control:** La página recibe `puedeEditar` y `puedeAprobar`. Borrar una línea pide confirmación. Un presupuesto aprobado no acredita una ejecución de gasto o pago. |
| **Costes** — contenedor `#menu-costes` — Agrupa Analítica de costes y Operadoras. Contabilidad / análisis autorizado. | Desplegar y elegir vista; Red propia permanece dentro de Analítica de costes. **Control:** Mantener el subnivel real; no convertir Red propia en una entrada superior independiente. |
| **Reparto por cliente** — `/admin/finanzas/reparto-clientes` — Asignación de costes de una fuente entre contratos/clientes. Contabilidad con autorización de escritura del área. | Elegir fuente válida y contratos; fijar pesos; preparar la factura cuando proceda; previsualizar; confirmar solo tras revisar el reparto y sus totales. **Control:** La propia página verifica escritura. Hay recuperación de confirmación pendiente y conflicto conocido: no generar una nueva operación hasta aclarar el resultado anterior. |
| **Analítica por cliente** — `/admin/finanzas/analitica-cliente` — Analítica de ingresos/costes de telefonía por cliente. Análisis financiero autorizado. | Abrir workspace; usar sus filtros y revisar estado/motivos de cada fila antes de interpretar resultados. **Control:** Entrada staging; el componente diferencia estados como propuesta parcial. No divulgar márgenes ni tratar costes desconocidos como cero. |
| **Centros de coste** — `/admin/finanzas/centros-coste` — Catálogo y asignación de líneas a centros. Contabilidad autorizada. | Revisar catálogo; abrir línea; elegir centro y comprobar la confirmación de aplicación. Para catálogo, crear/editar o desactivar según necesidad. **Control:** Desactivar conserva historia y evita nuevas imputaciones. Aplicar una línea requiere confirmación; no es una etiqueta visual sin efecto. |
| **Impuestos y A3** — contenedor `#menu-impuestos-a3` — Agrupa Impuestos, Datos fiscales y Exportar A3. Contabilidad. | Elegir la función concreta. Revisar origen y período antes de generar o registrar documentos. **Control:** Las tres funciones tienen objetivos diferentes. Exportar un borrador no equivale a presentar un impuesto ni a contabilizar en A3. |


### Banco: tareas y cierre

| Entrada y perfil orientativo | Pasos y controles |
|---|---|
| **Movimientos** — `/admin/finanzas/movimientos` — Consulta de apuntes bancarios y clasificación. Contabilidad. | Filtrar cuenta, categoría y estado de conciliación. Localizar el apunte y revisar advertencias de continuidad. Cambiar categoría únicamente con criterio validado. **Control:** Cambiar categoría envía PATCH y afecta clasificación. «Pendientes existentes» y «conciliados existentes» son filtros, no una reconciliación nueva. |
| **Conciliar** — `/admin/finanzas/conciliar` — Pantalla unificada de banco y facturas. Contabilidad / perfil financiero admitido. | Revisar cuentas/cobertura. Usar Bandeja, Cobros, Pagos, Remesas, Para pedir o Cuentas. Seleccionar movimiento; revisar propuesta y evidencia; confirmar la operación autorizada. **Control:** Runtime cerrado puede dar 404. Una propuesta segura sigue siendo propuesta. Hay reglas con previsualización, auditoría/deshacer y recuperación de resultado incierto. Los documentos tienen puerta y permiso propios. |
| **Remesas** — `/admin/finanzas/conciliacion-remesas` — Acceso a remesas, devoluciones y confirming dentro de Conciliar. Contabilidad. | Abrir Remesas; seguir la redirección a `/admin/finanzas/conciliar?vista=remesas`. Revisar composición, facturas, importe, devoluciones y estado; abrir herramienta completa si procede. **Control:** Una remesa no se casa solo por importe. Su confirmación afecta a varias facturas; devoluciones se tratan aparte. |
| **Conciliar tickets** — `/admin/finanzas/tickets` — Tickets/gastos con archivo, OCR y búsqueda de conciliación. Contabilidad. | Localizar o subir ticket; revisar extracción OCR; buscar conciliación y contrastar candidato antes de asociar. **Control:** Subir, ejecutar OCR, conciliar y eliminar son operaciones con efecto. La búsqueda automática indica coincidencia de importe y ventana de días; no demuestra identidad económica. |
| **Importar** — `/admin/finanzas/importar` — Carga de extractos bancarios y consulta de estado/historial. Contabilidad responsable del banco. | Revisar primero estado de cuentas. Elegir banco y cuenta cuando se requiera. Seleccionar archivo correcto y revisar advertencias; importar solo el extracto aprobado. **Control:** Envía POST a importación de movimientos. Formato, cuenta, intervalo y continuidad son controles esenciales. No repetir una importación solo porque tarda; comprobar resultado/historial. |


La pantalla **Conciliar** sustituye varias pantallas anteriores, pero el sidebar puede conservar enlaces compatibles como Remesas. Las seis vistas internas son `bandeja`, `cobros`, `pagos`, `remesas`, `pedir` y `cuentas` (`lib/finanzas/conciliar-unificado.ts:8`). Son vistas de una pantalla, no seis nuevas entradas principales del grupo Dinero.

Para un cierre habitual: comprobar cobertura de cuentas y extractos; revisar propuestas y movimientos sin documento; contrastar facturas emitidas sin cobro y recibidas sin pago; revisar remesas y devoluciones; pedir documentación pendiente; revisar auditoría y lo que sigue sin resolver. La UI presenta cinco pasos en orden (`ConciliarUnificado.tsx:335–337`); esta secuencia editorial no sustituye sus títulos ni un procedimiento contable aprobado.

Cuando aparezca **Resultado sin comprobar**, detener otras acciones y utilizar **Reintentar la misma acción** o actualizar para aclarar el resultado. La UI conserva la operación pendiente; repetir con un nuevo identificador puede producir una duplicidad. Fuente: `ConciliarUnificado.tsx:346`. La exportación Excel de ese componente se limita a **5.000 filas**; si se supera, hay que acotar búsqueda o cuenta (`:280–291`).

### Costes: estructura interna real

| Entrada y perfil orientativo | Pasos y controles |
|---|---|
| **Analítica de costes** — `/admin/finanzas/analitica-costes` — Árbol de categorías/proveedores/facturas y vistas de costes, pendientes y rentabilidad. Contabilidad / análisis autorizado. | Elegir año, mes, trimestre, acumulado o intervalo. Filtrar categoría/estado/búsqueda. Desplegar categoría y proveedor; recorrer páginas de facturas. **Control:** Sin clasificar, sin asignar, parcial, imputada e incidencia son estados diferentes. Revisar cobertura; no asumir que una pestaña pendiente es gasto inexistente. |
| **Analítica de costes → Red propia** — `/admin/finanzas/analitica-costes/red-propia` — Costes por componentes y versiones de configuración. Propietario / perfil específicamente habilitado. | Seleccionar mes; revisar parámetros y vigencia. Simular sin guardar. Guardar versión solo después de comparar la simulación y confirmar la vigencia. **Control:** Es hijo de Analítica de costes. Dispone de guardas/runtime adicionales; no promete acceso a todo el que vea Costes. Simular y guardar son acciones separadas. |
| **Operadoras** — `/admin/finanzas/analitica-costes/costes-operadora` — Fuentes/costes de operadora, facturas originales y refacturas, artículos y grupos. Contabilidad autorizada. | Seleccionar fuente; comprobar factura original/refactura; revisar líneas y grupos; guardar solo tras validar asignaciones. **Control:** Subida de PDF y guardado tienen efectos. Un PDF cargado no acredita asignación completa. La página tiene comprobación de lectura independiente. |


### Impuestos y A3

| Entrada y perfil orientativo | Pasos y controles |
|---|---|
| **Impuestos** — `/admin/finanzas/impuestos` — Cálculos/avisos y registro manual de modelos presentados. Contabilidad fiscal autorizada. | Elegir ejercicio/trimestre; revisar avisos que afectan al cálculo. Si se autoriza, subir el modelo presentado y sus datos. **Control:** La pantalla recibe `puedeEditar`. Anular conserva historial. Registrar un modelo presentado no es presentarlo telemáticamente ante Hacienda. |
| **Datos fiscales** — `/admin/finanzas/datos-fiscales` — Entidades de proveedor, cliente, personal y AAPP con datos contables/fiscales. Contabilidad. | Elegir tipo; buscar nombre, NIF o cuenta contable; abrir detalle; revisar identidad antes de guardar. **Control:** Poblar desde facturas/empleados crea entidades. Eliminar pide confirmación. Evitar entidades duplicadas y no usar datos ficticios con apariencia real. |
| **Exportar A3** — `/admin/finanzas/exportar-a3` — Preparación de borrador paralelo para prueba externa y mapeos contables. Contabilidad. | Elegir período/origen y perfil o mapeo manual. Revisar cuentas, contrapartidas y vista previa; descargar solo el resultado revisado. **Control:** El título «Borrador paralelo para prueba externa» delimita este workspace. No acredita importación en A3 ni contabilización definitiva. La salida puede contener información financiera/personal. |


### Entradas alternativas y enlaces antiguos de Dinero

| Entrada y perfil orientativo | Pasos y controles |
|---|---|
| **Banco → Pendientes** — `/admin/finanzas/pendientes` | Tiene aparición agrupada, pero `replacedByConciliar` la oculta cuando Conciliar está habilitada. Su página redirige a la Bandeja de Conciliar. Entrada **condicional**, no adicional en el árbol habitual con Conciliar. Usar para revisar pendientes si aparece; no documentar una gestión independiente. |
| **Banco → Para pedir · staging** — `/admin/finanzas/para-pedir` | Necesita contexto financiero y se oculta cuando Conciliar está habilitada. El sufijo se aplica en staging y no tiene renombrado posterior para esta ruta. Redirige a `?vista=pedir`. Entrada **condicional**. Revisar documentos pendientes y efectuar una petición autorizada; no asumir envío externo sin comprobar el resultado. |
| `/admin/finanzas/conciliacion-v2` y `/admin/finanzas/modo-facil` | Páginas antiguas que redirigen a Conciliar. No tienen aparición agrupada en el inventario revisado. No añadirlas como entradas de los siete grupos. |
| `/admin/finanzas/conciliacion` y `/admin/finanzas/conciliacion/manual` | Hay páginas físicas antiguas. La primera contiene actuaciones de conciliación; no es la entrada actual Conciliar. No usar sus formularios como instrucciones del menú nuevo. Su acceso por enlaces internos queda **por confirmar**. |
| `/admin/finanzas/costes-operadora` | Redirige a `/admin/finanzas/analitica-costes/costes-operadora`. Documentar Operadoras con su ruta canónica. |
| `/admin/finanzas/clientes/ggcc-draxton` | La página exige propietario real y redirige a `/admin/clientes/ggcc/draxton/finanzas`. No apareció como hoja agrupada revisada. Mantener como compatibilidad; Finanzas Draxton se explica en Clientes. |
| `/admin/finanzas/facturas-emitidas`, `/admin/finanzas/estado-cuentas`, `/admin/rentabilidad/conciliacion`, `/admin/rentabilidad/facturas-faltantes` | Existen páginas/componentes, pero no apariciones agrupadas en el inventario revisado. No convertirlas en nuevas entradas del sidebar. Enlaces y uso interno concretos: **por confirmar**. |


Fuentes: registro `:1103–1117,1339–1351`; `components/admin/sidebar-navigation.ts:249–255`; `lib/finanzas/conciliar-unificado.ts:17–25`; las respectivas `app/admin/finanzas/.../page.tsx`, especialmente redirecciones `conciliacion-v2`, `modo-facil`, `pendientes`, `para-pedir`, `costes-operadora`, `clientes/ggcc-draxton`.

Fuentes de navegación: `components/admin/sidebar-navigation.ts`, `lib/area4/section-registry.ts` y páginas/componentes de las rutas indicadas; referencias del corte. [10]


## 5.5. Proyectos


![Proyectos: recorte de navegación real de staging](assets/menu-proyectos.png)


| Entrada y perfil orientativo | Pasos y controles |
|---|---|
| **Proyectos** — `/admin/proyectos` — Proyectos de cliente y gestión de recursos. Responsable de proyectos. | Localizar proyecto; abrir detalle. Revisar fechas/estado y recursos. Crear/editar proyecto o asignar recurso solo con autorización. **Control:** Guardar, asignar, editar y eliminar recursos envían operaciones con efecto. Eliminar proyecto o recurso exige confirmación. No mezclar con proyectos de contrato Draxton. |
| **Proyectos internos** — `/admin/proyectos-internos` — Acceso a los proyectos internos en el workspace general. Responsable de proyectos internos. | Abrir la entrada y comprobar que la redirección termina en `/admin/proyectos?tipo=interno`. Trabajar sobre el proyecto interno seleccionado. **Control:** No es un sistema separado. Cambiar/quitar el filtro puede mostrar otros tipos; verificar tipo antes de guardar. |
| **Administraciones públicas** — `/admin/aapp` — Contenedor con CNMC, Hacienda y Seguridad Social. Responsable de obligaciones/documentación. | Desplegar para elegir organismo. Abrir el enlace raíz deriva a CNMC. **Control:** No es una integración automática con organismos. Un registro interno no acredita presentación, pago o aceptación. |
| **Administraciones públicas → CNMC** — `/admin/aapp/cnmc` — Documentos y obligaciones de CNMC. Responsable regulatorio autorizado. | Filtrar ejercicio y estado. Revisar documento/obligación; crear o actualizar solo según evidencia interna aprobada. **Control:** Crear obligación y eliminar/actualizar documento escriben. No confundir estado interno con estado oficial del organismo. |
| **Administraciones públicas → Hacienda** — `/admin/aapp/hacienda` — Seguimiento documental y estados de Hacienda. Administración fiscal. | Seleccionar ejercicio/estado, identificar documento y revisar su detalle antes de modificar seguimiento. **Control:** Distinguir este seguimiento de Impuestos del grupo Dinero. Presentación oficial y comunicación externa: **por confirmar**. |
| **Administraciones públicas → Seguridad Social** — `/admin/aapp/seguridad-social` — Documentación y seguimiento de Seguridad Social. RRHH / administración autorizada. | Abrir organismo; revisar documentos y estado; contrastar período antes de cualquier actualización. **Control:** No acredita cotización presentada o pagada. Botones y circuito exacto de actualización: **por confirmar**. |
| **Certificaciones** — `/admin/certificaciones` — Workspace de certificaciones y acceso a normas/cuestionarios. Responsable de seguridad/calidad. | Desplegar Certificaciones; elegir norma o abrir workspace general. Revisar documentación y estado en la norma correcta. **Control:** Las páginas tienen guardas de lectura independientes. Una pantalla o estado interno no demuestra una certificación vigente expedida por tercero. |
| **Certificaciones → ISO 27001** — `/admin/certificaciones/iso-27001` — Vista de la norma ISO 27001. Responsable de seguridad. | Elegir ISO 27001 y comprobar norma seleccionada en el workspace. Revisar su evidencia sin mezclarla con TISAX. **Control:** Usa página dinámica `[norma]`, pero la ruta concreta del menú es `iso-27001`. No atribuir reconocimiento externo por el contenido interno. |
| **Certificaciones → TISAX** — `/admin/certificaciones/tisax` — Vista TISAX del mismo workspace. Responsable de seguridad/calidad. | Elegir TISAX y trabajar solo con su documentación/alcance. **Control:** La selección de norma no comparte automáticamente evidencias ni autorización de ISO 27001. Validación externa: **por confirmar**. |
| **Certificaciones → Cuestionarios** — `/admin/certificaciones/cuestionarios` — Workspace de cuestionarios de seguridad. Responsable de seguridad / comercial autorizado. | Abrir Cuestionarios, identificar cuestionario y revisar las respuestas/evidencias del caso. **Control:** No enviar respuestas sin revisión competente. Edición, exportación y validación del componente: **por confirmar**. |


Fuentes de navegación: `components/admin/sidebar-navigation.ts`, `lib/area4/section-registry.ts` y páginas/componentes de las rutas indicadas; referencias del corte. [10]


## 5.6. Equipo


![Equipo: recorte de navegación real de staging](assets/menu-equipo.png)


**Personal** conserva su página raíz y el alias hijo **Costes de personal**, ambos con `/admin/empleados`. Los demás hijos históricos de Personal se presentan directamente bajo Equipo. **Gastos del equipo** se mueve a Dinero. Es una reorganización visual, no una migración de datos ni de permisos. Fuente: `components/admin/sidebar-navigation.ts:125–126,145–152`; registro `:1599–1636`.

| Entrada y perfil orientativo | Pasos y controles |
|---|---|
| **Personal** — `/admin/empleados` — Listado de personal y períodos de consulta. RRHH / responsable autorizado. | Desplegar Personal; abrir su enlace. Filtrar período y estado Activo/Baja/Todos; localizar empleado; abrir `/admin/empleados/[id]` cuando corresponda. **Control:** Información laboral sensible. No incorporar capturas con importes ni datos de personas reales. La página distingue respuestas/perfiles de lectura. |
| **Personal → Costes de personal** — `/admin/empleados` — Alias de la misma pantalla orientado a costes. RRHH / gerencia específicamente autorizada. | Abrir el alias y seleccionar período comparable. Revisar condiciones y cobertura sin copiar importes al manual. **Control:** No es una segunda base de personal. Eliminar una condición salarial es una operación distinta de cambiar un filtro. |
| **Organigrama** — `/admin/empleados/organigrama` — Organigrama del equipo. RRHH / consulta de responsabilidades. | Abrir Organigrama; identificar la relación/posición requerida. Cambios de estructura solo por el circuito autorizado. **Control:** El destino carga un panel específico; no es el organigrama de Draxton. Operaciones de edición exactas: **por confirmar**. |
| **Vacaciones** — `/admin/empleados/vacaciones` — Consulta anual de vacaciones y sincronización de calendario. RRHH / coordinación. | Elegir año; revisar listado/calendario. Si se necesita sincronización, comprobar alcance antes de ejecutarla. **Control:** La sincronización envía POST a `/api/admin/calendario/sync`. No es una consulta pasiva; resultado efectivo y calendario destinatario: **por confirmar**. |
| **Calendario** — `/admin/empleados/calendario` — Calendario de personal. RRHH / coordinación de equipo. | Abrir calendario y situarse en período requerido. Contrastar ausencias/planificación con los apartados origen. **Control:** No confundir con agenda personal CRM o calendario de guardias Draxton. Edición y efectos externos concretos: **por confirmar**. |
| **Nóminas** — `/admin/empleados/nominas` — Comprobación e importación de documentos de nómina. Gestor específicamente habilitado. | Elegir año/mes. Usar **Comprobar** para lectura/conciliación previa de PDF; revisar incidencias y empleados no encontrados. Usar **Importar** solo después de validar el mes. Para carga manual, comprobar archivo y período. **Control:** La UI distingue comprobación sin guardar de importación. Identifica empleados por NIF y verifica bruto/neto/deducciones. Se conserva fila mensual y conciliación según la ayuda, pero debe revisarse el resultado. Acceso especial; no disponible durante actuación según filtro del sidebar. |
| **Plan de carrera** — `/admin/empleados/plan-carrera` — Objetivos, evaluaciones, formación y evolución salarial. RRHH / responsable autorizado. | Elegir empleado. Cambiar entre Objetivos, Evaluaciones, Formación y Evolución Salarial. Registrar o actualizar el elemento correspondiente; comprobar fechas y categoría. **Control:** Guarda tipos de registro diferentes y puede eliminar elementos. No copiar condiciones económicas reales ni convertir una propuesta de desarrollo en condición laboral aprobada. |
| **Imputaciones** — `/admin/imputaciones` — Supervisión de tiempo por empleado/categoría y períodos; altas/gestión autorizadas. Responsable de equipo. | Elegir Semana, Mes o Año; filtrar empleado/categoría; revisar detalle. Para alta, seleccionar persona, cliente/proyecto y contexto correcto. **Control:** Crear/eliminar categorías y eliminar imputaciones afecta seguimiento. No confundir con registro personal de horas. El contexto comercial tiene campos específicos. |
| **Peticiones** — `/admin/peticiones` — Bandeja administrativa de solicitudes, notas, comentarios y validación por solicitante. Gestor de peticiones. | Filtrar estado/tipo; abrir detalle; revisar contexto; guardar notas o comentar. Explicar qué se ha realizado antes de enviar a validación. **Control:** Un fallo de correo no revierte necesariamente el cambio de estado: la UI informa de petición pendiente de validación aunque el email falle. «Enviar a validación» no equivale a aceptación del solicitante. |


`/admin/empleados/escenarios-salariales` existe y restringe el acceso en su página (`app/admin/empleados/escenarios-salariales/page.tsx:10–13`), pero no figura como aparición agrupada del menú revisado. No añadir «Escenarios salariales» como entrada de Equipo sin confirmación de su enlace interno.

Fuentes de navegación: `components/admin/sidebar-navigation.ts`, `lib/area4/section-registry.ts` y páginas/componentes de las rutas indicadas; referencias del corte. [10]


## 5.7. Mi espacio


![Mi espacio: recorte de navegación real de staging](assets/menu-mi-espacio.png)


| Entrada y perfil orientativo | Pasos y controles |
|---|---|
| **Mi portal** — `/empleado` — Inicio personal con avisos, resumen de horas y accesos personales. Empleado. | Abrir Mi portal; revisar avisos de gastos y peticiones pendientes de validación. Usar Revisar ahora o Imputar ahora; entrar al acceso personal necesario. **Control:** El layout cambia al portal del empleado; no se mantiene obligatoriamente el sidebar administrativo. La variante restringida Draxton muestra otro conjunto de accesos. Las tarjetas de futuras secciones no son módulos operativos. |
| **Mis peticiones** — `/peticiones` — Solicitudes propias de mejora, error/incidencia o sugerencia, con comentarios y feedback. Empleado / solicitante. | Filtrar estado/tipo. Crear con título y descripción; adjuntar captura depurada si hace falta. Seguir comentarios. Cuando se solicite validación, confirmar satisfacción o detallar ajustes necesarios. **Control:** Título y descripción son obligatorios. Captura limitada a 5 MB por la UI; eliminar pide confirmación. No adjuntar secretos, datos de terceros o importes sensibles. La validación del solicitante es distinta de la gestión administrativa. |
| **Mis gastos** — `/empleado/gastos` — Circuito de tickets de gasto del portal existente. Empleado; perfiles especiales pueden tener capacidades adicionales. | Abrir la ruta del menú; revisar listado. Seleccionar archivo y completar cliente, proyecto opcional y descripción antes de enviar. En variante restringida, identificar cliente por nombre según el formulario. **Control:** Esta entrada apunta a `/empleado/gastos`, **no** a `/empleado/mis-gastos`. El componente cambia comportamiento en ámbito Draxton. No usar ambos circuitos para el mismo gasto sin procedimiento confirmado. |
| **Mis nóminas** — `/empleado/nominas` — Consulta y descarga de documentos propios. Empleado. | Abrir, comprobar año/período del documento, cargar más resultados si procede y descargar únicamente el documento propio necesario. **Control:** Documento personal sensible. No compartir enlaces/archivos ni incluir valores en capturas. No equivale al workspace de importación administrativa de Nóminas. |


### Destinos del portal personal que no son nuevas entradas de los siete grupos

Al pasar a `/empleado`, el sidebar del portal normal incluye **Inicio**, **Mis Nóminas**, **Imputación de Horas**, **Mis Tickets de Gasto**, **Mis gastos** y **Peticiones y Mejoras**. También puede incluir **Aprobar Tickets** y **Revisar gastos** con comprobaciones específicas. No sustituir por estos nombres los cuatro del grupo administrativo Mi espacio.

| Entrada y perfil orientativo | Pasos y controles |
|---|---|
| **Imputación de Horas** — `/empleado/imputaciones` | Situarse en semana; seleccionar categoría, cliente/proyecto y contexto; registrar horas. Revisar lo guardado antes de continuar. Eliminar pide confirmación. Circuito personal distinto de `/admin/imputaciones`. `components/empleado/EmpleadoSidebar.tsx:160–166`; `app/empleado/imputaciones/page.tsx:87,116–226,311,604–702`. |
| **Mis Tickets de Gasto** — `/empleado/gastos` | Es el mismo destino que la entrada administrativa Mis gastos descrita arriba. El nombre varía durante consulta de otro empleado. `components/empleado/EmpleadoSidebar.tsx:162–166`. |
| **Mis gastos** — `/empleado/mis-gastos` | Circuito nuevo: foto, galería/PDF, kilometraje, borrador, revisión y envío; respuesta a aclaración cuando proceda. No es la URL de Mis gastos del sidebar ordenado administrativo. Guardar borrador y Confirmar revisión y enviar son acciones distintas. `app/empleado/mis-gastos/page.tsx:62–94,147–174,187–204,230`; `components/empleado/EmpleadoSidebar.tsx:165`. |
| **Aprobar Tickets** — `/empleado/gastos/aprobar` | Revisar ticket y aprobar o rechazar; para rechazo indicar motivo. Solo aparece si la comprobación de aprobador lo permite. No generalizar por el mero rol. `components/empleado/EmpleadoSidebar.tsx:142–174`; `app/empleado/gastos/aprobar/page.tsx:59–83`. |
| **Revisar gastos** — `/admin/gastos-nominas` | Entrada del circuito nuevo de revisión de gastos. Solo revisor habilitado y sin actuación en las comprobaciones revisadas. No es Gastos del equipo. `components/empleado/EmpleadoSidebar.tsx:177–178`; `app/admin/gastos-nominas/page.tsx:10–14`. El procedimiento detallado del componente revisor queda **por confirmar**. |


El portal restringido Draxton utiliza hojas personales y superficies Draxton expresamente permitidas. Si falta un destino, no intentar forzarlo con la URL. Fuentes: `components/empleado/EmpleadoSidebar.tsx:55–110`; `components/admin/sidebar-navigation.ts:308–323`; `app/empleado/page.tsx:29–60`.

Fuentes de navegación: `components/admin/sidebar-navigation.ts`, `lib/area4/section-registry.ts` y páginas/componentes de las rutas indicadas; referencias del corte. [10]


## 5.8. Herramientas


![Herramientas: recorte de navegación real de staging](assets/menu-herramientas.png)


Este grupo contiene herramientas administrativas reales. No es la página pública `/recursos/herramientas` ni una colección teórica de utilidades técnicas.

### Entradas principales

| Entrada y perfil orientativo | Pasos y controles |
|---|---|
| **Gestión ISP** — `/admin/crm/isp` — Importación/vinculación y herramientas del vínculo CRM–ISP. Responsable de integración autorizado. | Si la entrada está disponible, abrir el panel y revisar el modo/herramienta antes de cualquier importación. Identificar exactamente el lote y objetivo. **Control:** Está en Herramientas aunque su ruta sea CRM. La puerta `crmImportaciones` puede ocultarla. Importar/vincular no son consultas; no realizar como paso de diagnóstico. |
| **Asistente IA** — `/admin/asistente` — Resumen del asistente y acceso a sus apartados administrativos. Responsable del asistente autorizado. | Desplegar Asistente IA; abrir resumen o apartado concreto. Revisar estado del runtime y datos del apartado antes de cambios. **Control:** No sustituye revisión humana ni procedimientos de negocio. Autorización de cada página por `exigirPaginaAsistente`; escritura separada. |
| **Comunicados** — `/admin/comunicados` — Preparación y envío de comunicaciones a clientes. Comercial / marketing autorizado. | Revisar contenido y destinatarios; comprobar total/segmentación; enviar únicamente con autorización y revisar resultado. **Control:** Envío con efecto externo; confirmación advierte que no se puede deshacer. No usar un comunicado real para comprobar que funciona el correo. |
| **Sistemas y servicios** — `/admin/sistemas` — Inventario, estado, costes e incidencias de sistemas/servicios. Propietario real habilitado. | Revisar la vista necesaria; identificar servicio y responsable. Consultar estado o costes; actualizar una ficha/incidencia solo con autorización operativa. **Control:** El sidebar restringe al propietario real. La vista de variables muestra nombres, nunca valores. El manual no debe enseñar a modificar variables ni usar las funciones operativas para una prueba. |
| **Usuarios y permisos** — `/admin/usuarios` — Gestión de usuarios, propuestas y permisos del área. Propietario real del área administrativa. | Abrir la vista requerida; revisar persona, roles, permisos y cambios propuestos. Mantener separados borrador, revisión y aplicación. **Control:** Página exige propietario y rechaza actuación. Invitaciones, altas y aplicación de permisos cambian acceso real; nunca realizarlas durante una revisión de lectura. No se prescribe ningún cambio de usuario en este manual. |
| **Auditoría** — `/admin/auditoria` — Consulta de eventos administrativos por cuándo, quién, acción, persona y área. Propietario autorizado. | Revisar evento y contexto; contrastar con operación original. Si se necesita evidencia, conservar referencia de evento sin divulgar datos personales. **Control:** La tabla contiene identidades y acciones. No es el mismo historial que «Auditoría y deshacer» de Conciliar; no asumir que aquí existe un botón universal de reversión. |
| **Actuar como** — `/admin/actuar-como` — Inicio real de una actuación como otra persona con motivo y registro. Propietario habilitado. | Solo bajo autorización específica: elegir persona y motivo, revisar confirmación y banda de sesión; finalizar desde la banda naranja. **Control:** La UI dice explícitamente «Esto no es una previsualización». No requiere ni usa contraseña ajena. Si inicio no se confirmó, el reintento conserva persona, motivo e identificador. No iniciar para comprobar permisos durante revisión de lectura. |
| **Historial** — `/admin/historial` — Historial de desarrollos/registros de evolución. Usuario autorizado de seguimiento. | Revisar listado y registro de interés; contrastar su fecha y descripción con la necesidad de continuidad. **Control:** No es auditoría de seguridad ni registro de despliegues live. El componente permite eliminación con confirmación; no borrar para corregir documentación sin procedimiento. |
| **Configuración** — `/admin/configuracion` — Categorías/subcategorías y estrategias comerciales. Administración autorizada. | Revisar qué catálogo alimenta la pantalla destino. Editar solo el elemento aprobado; comprobar dependencias antes de borrar. **Control:** Eliminar una categoría puede eliminar todas sus subcategorías según el diálogo. No es acceso a variables del despliegue ni autorización para cambiarlas. |


### Asistente IA: todos sus hijos

Las descripciones siguientes se apoyan en las páginas y sus componentes delegados. El funcionamiento de servicios externos, los datos actuales y sus costes quedan **por confirmar**. No introducir secretos, nóminas ni información financiera de clientes en prompts, notas o pruebas del asistente.

| Entrada y perfil orientativo | Pasos y controles |
|---|---|
| **Chat interno** — `/admin/asistente/chat` — Conversación interna con el asistente. Usuario autorizado del apartado. | Abrir chat; formular consulta acotada con contexto no sensible; revisar respuesta y contrastar con la fuente del negocio antes de actuar. **Control:** `puedeEscribir` se calcula en servidor. Una respuesta generada no confirma una operación ejecutada ni sustituye evidencia. |
| **Conocimiento** — `/admin/asistente/conocimiento` — Administración de conocimiento del asistente. Responsable de contenidos autorizado. | Localizar contenido y comprobar vigencia; modificar solo material aprobado cuando se permita. **Control:** La página separa escritura de acceso. Incluir información errónea o secreta puede afectar respuestas futuras. Flujo exacto de alta/publicación del componente: **por confirmar**. |
| **Conversaciones** — `/admin/asistente/conversaciones` — Exploración de conversaciones y bandeja de escalados. Supervisor del asistente. | Abrir explorador; revisar conversación relevante y el escalado correspondiente. Identificar contexto antes de derivar el caso al circuito de negocio. **Control:** Conversaciones pueden contener datos de clientes. No copiar texto íntegro a incidencias o capturas. Acciones de resolución del escalado: **por confirmar**. |
| **Leads del asistente** — `/admin/asistente/leads` — Bandeja de leads del asistente. Comercial / supervisor autorizado. | Revisar bandeja y contexto del lead; confirmar circuito de atención antes de cambiar estado o trasladarlo. **Control:** La página calcula `puedeEscribir`; no suponer traspaso automático al CRM. Distinguir este destino de Generales/Soluciones/Mantenimiento. |
| **Aprendizaje** — `/admin/asistente/aprendizaje` — Workspace de aprendizaje/revisión del asistente. Responsable autorizado. | Identificar elemento de revisión; comprobar evidencia; efectuar cambios solo en perfil con escritura. **Control:** No describir como aprendizaje automático sin intervención humana ni como aplicación inmediata de decisiones. Comandos exactos del componente: **por confirmar**. |
| **Analítica** — `/admin/asistente/analitica` — Analítica del uso/resultados del asistente. Supervisor autorizado. | Abrir analítica; revisar período/filtros disponibles y contrastar métricas con conversaciones/casos concretos. **Control:** No confundir con Analítica por cliente del grupo Dinero. Definiciones y cobertura de métricas del componente: **por confirmar**. |
| **Informes y propuestas** — `/admin/asistente/informes` — Workspace de informes/propuestas con un informe inicial leído en servidor. Responsable autorizado. | Abrir, revisar informe y contexto; preparar cambios solo si se dispone de escritura; validar antes de compartir externamente. **Control:** Una propuesta no es una decisión aprobada. Exportación/envío y pasos internos exactos: **por confirmar**. |
| **Configuración** — `/admin/asistente/configuracion` — Configuración funcional del asistente. Responsable específicamente autorizado. | Revisar ajuste y alcance; modificar únicamente con escritura y procedimiento aprobado. **Control:** No es Configuración general de Herramientas. Cambios pueden alterar comportamiento del asistente. No documentar valores privados ni cambiar credenciales/variables. |


Fuentes de navegación: `components/admin/sidebar-navigation.ts`, `lib/area4/section-registry.ts` y páginas/componentes de las rutas indicadas; referencias del corte. [10]


# 6. Usuarios, grupos, permisos y Actuar como

## 6.1. Identidad y permisos efectivos

Los roles almacenados son `SUPER_ADMIN`, `GERENTE`, `MARKETING`, `VENTAS`, `CONTABILIDAD`, `RRHH` y `VISOR`. Los secundarios son una lista. Un perfil de permisos es una plantilla que copia grants al usuario, no un vínculo que actualice a todos automáticamente. Las cuatro capacidades V/E/C/X son independientes. [9] [11]

El propietario canónico requiere cuenta activa, rol principal Superadmin e identificador configurado sin ambigüedad. Superadmin no se delega mediante Actuar como. Usuarios, Auditoría, Actuar como y otras superficies reservadas tienen controles adicionales. No se publican identificadores de personas.

El login Microsoft normaliza el correo, comprueba dominios permitidos, rechaza cuentas locales inactivas y auto-crea un VISOR si no existe. El dominio corporativo del encargo está admitido; el código contiene además otros dominios cuya vigencia debe revisar el responsable. No hay mapeo de grupos Microsoft a ACL local en esos callbacks. El alta automática no utiliza el evento manual `USUARIO_ALTA`. [8] [11]

Para una ACL adoptada, el permiso más específico prevalece y una denegación de hijo no se elimina por el padre. Una ACL adoptada vacía no recupera acceso por rol Gerente. Antes de adopción existe compatibilidad legacy. Ocultar un menú nunca sustituye la denegación de API.

| Perfil definido en el código | Orientación y límite |
|---|---|
| Superadmin | Todas las capacidades de plantilla; la autoridad de control requiere propietario canónico. No crear otro desde la API de usuarios. |
| Gerente | Negocio con exclusiones de administración, Rentabilidad y Sistemas. Nóminas tiene guardia salarial adicional. |
| Contabilidad | Finanzas/facturación/AAPP y contratos según plantilla; no obtiene nóminas ajenas automáticamente. |
| Comercial | CRM, leads, clientes, altas y contratos; plantilla excluye márgenes y no abre superficies reservadas. |
| Técnico Draxton | Ocho apartados técnicos y espacio propio; contratos de ruta estrechos, sin acceso financiero del propietario. |
| Empleado | Portal y peticiones propias; sin cola administrativa ni gestión de usuarios. |

## 6.2. Dar, cambiar y quitar acceso

Estas instrucciones son para el propietario autorizado en una tarea de administración, **no acciones realizadas por M7**.

| Operación | Procedimiento y verificación |
|---|---|
| Alta Microsoft | Pedir identidad corporativa a M365; primer acceso crea VISOR. Propietario valida necesidad y asigna ACL mínima. Revisar evidencia de provisión, no asumir evento manual de alta. |
| Alta manual | En Usuarios y permisos, revisar persona/rol y unicidad. Aplicar por el circuito autorizado; no promover otro Superadmin. El handler guarda hash y evento en transacción. |
| Aplicar propuesta | Revisar borrador, diferencias y revisión coincidente; confirmación explícita en el entorno permitido. Sustituye roles y ACL completos; verificar estado posterior y auditoría. |
| Cambiar rol directo | Revisar grants y perfil además del rol: el PUT directo los conserva. No considerar una degradación como revocación completa. |
| Revocar apartado | Materializar denegación y comprobar adopción, permiso exacto y sesión ya abierta. Revocar una fila inexistente puede devolver éxito sin cerrar compatibilidad legacy. |
| Baja | Desactivar localmente y conservar historial. Coordinar aparte baja/revocación Microsoft y desconexión Outlook. Verificar accesos residuales representativos y no borrar tablas a mano. |

El proxy de sandbox puede bloquear altas/ediciones directas aunque el handler exista, y permitir solo propuestas. Los valores efectivos están por confirmar. Para probar una baja, el responsable debe autorizar la cuenta y el procedimiento; nunca desactivar un usuario real como ensayo.

## 6.3. Actuar como

![Control real de cabecera: vista de rol, usuario y Actuar como](assets/actuar-como.png)

Actuar como cambia la identidad efectiva. No es una previsualización y no requiere la contraseña de la persona destino. Solo el propietario real vivo puede iniciar la actuación. El destino debe estar activo y no ser Superadmin; no se permite autoactuación ni anidamiento. La política limita la sesión a 60 minutos y usa ledger duradero, CSRF, origen HTTPS e idempotencia. [12]

Con autorización de soporte, seleccione persona y motivo breve sin datos privados. Revise la confirmación y la banda naranja. Trabaje únicamente en rutas y acciones permitidas al destino; las sensibles pueden denegarse incluso siendo GET. Termine desde la banda y compruebe retorno a la identidad original. Si una respuesta se pierde, utilice el reintento de la misma operación; no cree una actuación diferente para aclararla.

La API relee actor, destino, actividad y ledger. El proxy retira contextos suministrados por el cliente y firma el contexto validado. Las mutaciones delegadas revisadas necesitan transacción y guardas de Prisma. El registro distingue intento de éxito confirmado.

No confunda Actuar como con el selector visual del menú, la vista de persona del dashboard o `?as=` legacy del portal. Estos no crean el mismo ledger ni otorgan la misma trazabilidad.

## 6.4. Nóminas y márgenes

La ficha ordinaria de personal puede omitir salarios y no cargar nóminas/costes completos. Las nóminas ajenas exigen propietario nativo o Gerente revisor base, permiso vivo y ruta salarial. RRHH, Contabilidad, rol secundario o una plantilla por sí solos no bastan. Durante actuación, las superficies salariales administrativas se deniegan. [13]

Las nóminas propias filtran por empleado activo de la identidad viva y comprueban pertenencia antes de Graph. Un fileId no es un permiso. No copiar PDF personales, enlaces ni capturas al manual.

El margen consolidado del dashboard y `/admin/rentabilidad` se reservan al propietario nativo. La API financiera legacy de rentabilidad usa otro ámbito de ACL y puede devolver márgenes con permisos de Analítica de costes. Debe validarse esa decisión por superficie; no afirmar «todos los márgenes son exclusivos del propietario» como regla universal.

# 7. Operación, publicación y recuperación

## 7.1. Publicar sin mezclar staging y producción

| Fase | Control obligatorio |
|---|---|
| Acordar | Alcance, responsable, SHA, datos afectados y aceptación humana. Coordinar tareas concurrentes. |
| Preparar | Candidato selectivo sobre main vigente; solo archivos/dependencias/SQL autorizados. No copiar package.json global de otra área. |
| Probar | Baterías dirigidas, permisos positivos/negativos, build del candidato y smoke de lectura en staging. Evidencia local separada de release. |
| Recuperar | Backup privado nuevo, restauración aislada comprobada, integridad y artefacto anterior compatible. Registrar huellas/recibos fuera de Git. |
| Autorizar | Guard local y recibos ligados al SHA; turnos registrados 13:00/19:00 Europe/Madrid, según política vigente. El check CI local no autoriza producción. |
| Publicar | Operador autorizado integra/promueve el candidato por el flujo aprobado. El despacho manual de Actions valida evidencia; no despliega. |
| Verificar | READY, SHA, alias de negocio y smoke autenticado de lectura. No crear conciliaciones/correos de ensayo en producción. |
| Registrar | Historial de desarrollo, resultado, versión y referencia de retorno. Comprobar la fila, no solo el check verde. |

`areas/publicacion` es requerido en main al corte. El runner local devuelve evidencia `LOCAL_ONLY_NOT_RELEASE_EVIDENCE`; la batería real habilitada es `area3-conciliar` y requiere restauración nueva/evidencia externa. Los recibos tienen ventanas de frescura y vinculación al SHA. El wrapper `with-publication-lock.sh` solo bloquea procesos que lo usan; no protege por sí solo todos los pushes remotos. [7] [14]

## 7.2. Copias de seguridad y restauración

La política real de backups, frecuencia, retención, cifrado, ubicación, custodio y última restauración están **por confirmar**. Los crons y workflows examinados no programan una copia general. El responsable DB debe verificar Railway y cualquier servicio externo contratado, con un suplente designado.

Una copia útil para continuidad incluye datos y esquema completo: tablas Prisma, SQL adicional, schemas, funciones, triggers, índices, restricciones, enums y registro de migraciones. Debe preservar auditorías y recibos. OneDrive/SharePoint requieren recuperación documental separada; cifrado Outlook y del asistente requiere material compatible custodiado fuera de Git.

| Ensayo de restauración autorizado | Evidencia a conservar en privado |
|---|---|
| Identificar origen y corte | Base, timestamp, herramienta, versión, integridad y hash del respaldo. |
| Restaurar aislado | Host/base/usuario distintos; salidas externas cerradas; nunca restaurar por encima de negocio para probar. |
| Verificar estructura | Modelos más SQL manual, `_prisma_migrations`, funciones/triggers, grants y extensiones necesarias. |
| Verificar datos y enlaces | Conteos/relaciones de muestra autorizada, recibos y originales documentales disponibles. |
| Probar código compatible | Versión de ida y retorno, lecturas representativas, sin comunicaciones ni confirmaciones de prueba. |
| Medir recuperación | Tiempo real, punto recuperable, incidencias y aprobación. RPO y RTO acordados por Dirección, por confirmar. |

## 7.3. Vuelta atrás

Un rollback de Vercel devuelve tráfico a un deployment, pero no mueve main ni deshace datos o documentos. Ante fallo solo de código, volver al artefacto compatible y cerrar el circuito autorizado, conservando tablas aditivas y decisiones ya comprometidas. La selección de deployment, sus permisos y compatibilidad deben ensayarse previamente. [14]

Cancelar un trabajo P2 no revierte sus elementos aplicados. Deshacer conciliaciones usa el recibo y el comando autorizado. Un cierre de gastos preparado puede deshacerse por su ruta; enviado no admite ese retorno. Restaurar la base antigua puede perder escrituras posteriores y requiere autorización específica, análisis de impacto y ventana de mantenimiento.

El selector de rollback PR25 está documentado como diseño offline con integración/QA pendientes; no es una recuperación operativa acreditada. No sustituye al deployment compatible y al plan DB.

## 7.4. Conciliación y cierre mensual

Primero compruebe cobertura bancaria, cuenta, intervalo y original. En Conciliar revise Bandeja, Cobros, Pagos, Remesas, Para pedir y Cuentas. Abra la evidencia del movimiento y del documento; una coincidencia de importe sola no prueba el vínculo. Confirme únicamente propuestas actuales autorizadas. Mantenga separados facturado, remesado, confirming nominal y cobrado en banco. [15]

Si aparece «Resultado sin comprobar», detenga acciones nuevas y reintente la misma operación o consulte su recibo/historial. No genere otra clave para resolver una respuesta incierta. Deshacer debe conservar auditoría, no editar tablas.

| Cierre o circuito | Procedimiento específico |
|---|---|
| Bancario/contable | Completar cobertura, facturas sin movimiento, movimientos sin documento, remesas/devoluciones y solicitudes pendientes; revisión humana del responsable contable. No hay cron que confirme este cierre. |
| Resumen de facturación | Lee factura/remesa del período; no calcula por sí solo cobros confirmados. Revisar fuentes B4/B6/B7 y límites de cobertura. |
| Rentabilidad | Diario reconstruye mes actual/anterior; el día 5 local crea cierre analítico del anterior. Mantiene pendientes y no cierra contabilidad. Recuperación si se pierde el día 5: por confirmar. |
| Gastos Área 5 | Revisor obtiene preview, resuelve incidencias, crea cierre, descarga Excel/PDF, revisa borrador para gestoría y envía fuera del panel. Marca enviado después. Puede arrastrar aprobados anteriores al mes; preview no obliga técnicamente a cero pendientes. |
| Nómina y cuadre | Paquetes y PDF por persona/período, importación y revisión del desglose. Mantener estados sin nómina/sin desglose/revisar/diferencia; no inventar conceptos para cuadrar. |

La elección corporativa entre `/empleado/gastos` y `/empleado/mis-gastos` sigue por confirmar. Evite doble registro mientras se decide la transición. Desde enero de 2027 el diario analítico deja de proponer nuevos costes externos automáticos según el código revisado.

## 7.5. Rutinas y responsables

| Frecuencia propuesta | Revisión sin efectos y responsable |
|---|---|
| Diaria | Plataforma: deployment/errores y trabajos/recibos; negocio: avisos, tareas, altas y cobertura. Investigar antes de reintentar. M3 debe consolidar estado y avisos cuando sea aceptado. |
| Semanal | Contabilidad: pendientes, devoluciones, confirming y documentos; comercial: calidad CRM y renovaciones; técnico: fallos repetidos, lentitud y tareas bloqueadas. |
| Mensual | Contabilidad y revisores: cierres y conciliación; Dirección: cobertura y resultados; plataforma: revisión de respaldos y pruebas de retorno según política. |
| Por cambio | Responsables de área y propietario: accesos mínimos, auditoría, variables nominales, crons y actualización del manual/historial. |
| Por vencimiento | M365/plataforma/integraciones: credenciales, certificados, consentimientos y contratos. Calendario real por confirmar. |

## 7.6. Incidencias frecuentes

| Síntoma | Diagnóstico seguro y resolución |
|---|---|
| No aparece un menú / 403 | Revisar identidad efectiva, actividad, permiso exacto, adopción y entorno. No añadir grants ni quitar guardas como diagnóstico. Escalar al propietario. |
| 404 de módulo o cron | Puede ser cierre intencionado por runtime/puertas. Consultar contrato, nombre de flag y deployment; no activar variables sin autorización. |
| Login Microsoft no retorna | Confirmar origen/callback registrado, cookies y deployment. En staging existe puente de retorno; no validar login por presencia de cookies ni ampliar scopes para resolverlo. |
| Documento o biblioteca no disponible | Revisar sitio/drive/pins y permiso al recurso. No mover original, usar fallback global ni inventar un documento. |
| Outlook desconectado tras restaurar | Revisar compatibilidad del cifrado custodiado; si no recuperable, reconexión autorizada del usuario. No copiar ni descifrar tokens en incidencias. |
| Importación tarda o respuesta se pierde | Consultar trabajo, checkpoint, recibo y resultado antes de repetir. Conservar clave idempotente; no lanzar backfill paralelo. |
| Datos parciales / sin extracto | Revisar límites, paginación, período, cuenta y cobertura. No considerar ausencia como cero, borrado o cobro confirmado. |
| Build sin DB o IA | Usar configuración local mínima y DB desechable; constructores IA pueden evaluarse en build. No prestar secretos productivos ni modificar código de guardas. |
| Lint/tipos fallan | Registrar como deuda separada; resolver en tarea de código con pruebas. Build verde con ignoreBuildErrors no cierra esa incidencia. |
| Despliegue nuevo, dominio antiguo | Comparar SHA de READY y alias efectivo. Cambiar tráfico solo por operador autorizado; conservar artefacto previo. |

# 8. Seguridad, datos y RGPD

## 8.1. Qué datos son sensibles

Nóminas, costes personales, condiciones laborales, márgenes, facturas, cuentas, confirming y conversaciones pueden contener información sensible o confidencial. La autorización debe minimizar campos y relaciones antes de leer DB o descargar Graph. No sustituya datos omitidos por cero ni incluya documentos reales en pruebas, prompts, capturas o manuales.

El repo es público. No añadir secretos, dumps, archivos de clientes, tokens, cookies, hashes de contraseña, client IDs/tenant IDs reales de Entra o registros íntegros con personas. `NEXT_PUBLIC_*` es público en el navegador. Los respaldos y logs requieren acceso controlado y custodia propia.

## 8.2. Auditoría y evidencia

La auditoría Área 4 conserva actor, objetivo, acción, área, antes/después, origen y fecha. Los cambios manuales de cuentas/grants y mutaciones delegadas revisadas se registran en transacción. Hay DDL append-only y relaciones RESTRICT; su aplicación live está por confirmar. [9] [12]

El intento del proxy ocurre antes del handler; no demuestra que una confirmación o exportación termine. El éxito de una mutación delegada se registra dentro de su transacción. El historial de desarrollo es otro registro y no sustituye auditoría de seguridad, recibos de conciliación ni logs de despliegue.

El motivo de Actuar como es texto libre limitado. Use una referencia breve de soporte y ninguna información salarial ni credencial. Algunos handlers registran excepciones completas; no se acredita sanitización uniforme de logs.

## 8.3. Riesgos de seguridad que deben revisarse

| Riesgo verificado en el código de staging | Acción de revisión propuesta |
|---|---|
| Puerta staging heredada con credencial literal y cookie fija | Sustituirla en una tarea autorizada y revisar historial/custodia. No publicar la credencial. Separar esta barrera de NextAuth y de las API. |
| Directorio legacy `/api/empleado/usuarios` sin revalidación local equivalente al panel | Revisar sesión abierta tras baja/degradación, tipo de sesión y corte completo. No prometer revocación global inmediata. |
| Degradación de rol y revocación de fila inexistente | Validar ACL/adopción posterior y negativos de API, no solo respuesta «ok». |
| Scopes M365 heredados más amplios | Revisar apps y consentimientos por canal; no reutilizar permisos de envío para lectura propia. |
| Crons antiguos con Bearer condicional o ausente | Verificar exposición final de proxy/despliegue; reforzar en tarea separada con autenticación obligatoria e idempotencia. |
| Selección `?as=` y margen financiero legacy | Decidir política por ruta; no equiparar con ledger o margen del dashboard. |
| Año documental fijo, SQL manual y cifrado fuera del repo | Incorporar al plan de continuidad y restauración. |

La revisión identifica código, no explotación ni exposición real de esos hallazgos. No se han realizado pruebas ofensivas ni modificaciones de seguridad en M7.

## 8.4. RGPD y gestión de incidentes

Dirección y el responsable de privacidad deben confirmar finalidades y base jurídica, información al interesado, encargados/proveedores, transferencias, plazos y ejercicio de derechos. La minimización técnica no acredita por sí sola cumplimiento integral. La baja lógica conserva datos; no equivale a borrado RGPD. La retención de auditoría y restricciones de borrado deben conciliarse con la política legal aprobada.

Ante una brecha, contener por el operador autorizado, conservar hechos y tiempos, identificar categorías/personas afectadas y evaluar riesgo con privacidad. La AEPD indica notificar a la autoridad cuando sea probable riesgo para derechos y libertades, dentro de 72 horas desde constancia. Si el riesgo es alto, corresponde comunicar a afectados; aun sin obligación de notificar, debe documentarse la brecha y medidas. La decisión y comunicación corresponde al responsable del tratamiento, no a un cron o a este manual. [16]

Canal interno, responsable de privacidad/DPD si procede, suplentes y procedimiento de notificación están **por confirmar**. No enviar datos personales a soporte externo sin minimización y autorización.

# 9. Estado actual y hoja de ruta 2027

## 9.1. Corte verificable

| Hecho | Estado al 24/12/2026 |
|---|---|
| Staging / producción | Ambos deployments READY y aliases comprobados, con SHAs diferentes indicados en el capítulo 2. |
| Menú de siete grupos | Observado en sesión de staging; inventario de hijos revisado en código. No se atribuye el mismo árbol a todos los perfiles o producción. |
| Outlook de lectura | Cambio en tip de staging con scopes estrictos de lectura. Consentimiento real y conexión por usuario por confirmar. |
| Finanzas Draxton | Ruta canónica en Clientes con restricción de propietario; alias financiero antiguo redirige. |
| Usuarios/nóminas/privacidad | Controles presentes en staging; cuentas, ACL, triggers y aceptación live por confirmar. |
| Build y QA local | Build PASS aislado; inventario PASS; lint/tipos y batería de infraestructura conjunta con fallos registrados. |
| M7 | Borrador documental completo, sin cambio de código de aplicación ni publicación productiva. Registro DB pendiente tras integración. |

## 9.2. M1–M6 del 24 de diciembre

Los seis encargos figuraban en curso en el sistema de tareas al corte de las 16:44 de Madrid. Una función ya presente puede recibir mejoras dentro de estos encargos; no se marca todo el módulo como ausente ni el encargo como terminado.

| Encargo | Objetivo y criterio de aceptación pendiente |
|---|---|
| M1 · Móvil | Panel completo a 390 px, iPhone/WebKit y tablet, accesibilidad y evidencias de pantallas; sin alterar lógica ni permisos. Conteo del menú depende del árbol/perfil, no fijar el número antiguo de enlaces. |
| M2 · Rapidez | Medir 20 páginas/API en frío y caliente, objetivo caliente inferior a 2 segundos; comprobar regresión y permisos. No declarar conseguido por un build. |
| M3 · Estado y avisos | Herramientas del Superadmin con últimas ejecuciones/errores y avisos de negocio/dashboard; lectura sin lanzar sync ni correos. |
| M4 · Tesorería | Saldos de extractos, antigüedad, impagos/devoluciones/confirming y previsión semanal 90 días; «sin dato» ante falta de evidencia; Superadmin inicialmente. Contabilidad es propuesta, no nuevo grant aplicado. |
| M5 · Renovaciones | Cobros no mensuales y avisos 60/30 días, contratos ISP de lectura; atender renovación trimestral de enero 2027 sin publicar datos económicos de clientes. |
| M6 · Informes | Horas/actuaciones PDF e histórico OneDrive con título, fecha, tipo y versión; Superadmin/Gerente según encargo y guardias de ruta; sin sueldos, márgenes, comisiones o descuentos. |

Fuentes internas: encargos originales y estado de tareas M1–M6; IDs nominales en el anexo de evidencias. Volver a comprobar entrega, SHA, PR, deployment y aceptación antes de actualizar «completado».

## 9.3. Prioridades propuestas

| Prioridad | Resultado esperado y responsable |
|---|---|
| P0 · Continuidad y seguridad | Custodios/suplentes, backup restaurado, permiso vivo/revocación, puerta staging y crons legacy. Dirección, plataforma, DB y propietario. |
| P1 · Estabilización | Node/pnpm, lint, tipos, rutas duplicadas/legacy y coherencia de configuración/runbooks; responsable técnico con pruebas dirigidas. |
| P1 · Aceptar M1–M6 | Evidencia por entorno/perfil, datos sensibles fuera de informes, cobertura y respuesta de UI; cada responsable de área. |
| P2 · Unificar recorridos | Gastos antiguos/nuevos, contratación/checkouts, HubSpot en salida y alias antiguos; transición con datos y permisos conservados. |
| P2 · Automatización trazable | Inventario real de invocadores, recibos, alertas y recuperación del cierre analítico del día 5; sin nuevas salidas por defecto. |
| P2 · Mantener el manual | Actualización por SHA y release, fuentes nominales, capturas seguras y revisión de «por confirmar»; titular técnico designado. |

La carpeta documental con año 2026, la API `/api/get-session` ausente del inventario local y el enlace `/privacidad` sin página local son puntos concretos de deuda. También coexisten dos archivos de `/pago/cancelado`. El build aislado pasó; la entrada resuelta y aceptación de esos caminos siguen por confirmar. Los registros de áreas y algunos runbooks no reflejan toda la implementación de diciembre.

# 10. Anexos de continuidad

## 10.1. Glosario sencillo

| Término | Significado en este proyecto |
|---|---|
| App Router | Organización de páginas y APIs mediante carpetas de Next.js. |
| API / handler | Endpoint HTTP y función que procesa la petición. |
| Proxy | Control común previo a rutas; no reemplaza el permiso del handler. |
| SSR | Renderizado de servidor; puede entregar datos y menú inicial autorizado. |
| Staging | Entorno de ensayo e integración; en Vercel es una rama Preview. |
| Producción | Servicio usado por el negocio, asociado al dominio público. |
| Deployment / alias | Versión desplegada / nombre de dominio que apunta a ella. |
| SHA / PR / check | Identificador Git / propuesta de integración / resultado de comprobación. |
| ACL / grant / adopción | Lista de permisos / capacidad asignada / uso del modelo vivo sin fallback legacy. |
| V/E/C/X | Ver, Editar, Confirmar, Exportar. |
| Propietario canónico | Principal Superadmin activo identificado sin ambigüedad por la política. |
| Ledger | Registro duradero de actuación y eventos. |
| Snapshot / proyección | Copia en un corte / representación preparada para consulta. |
| Idempotencia / recibo | Repetir la misma solicitud sin duplicar efecto / evidencia del resultado. |
| Lease / checkpoint | Reclamación temporal de trabajo / punto guardado para continuar. |
| Prisma / migración | ORM y cliente DB / cambio versionado de esquema. |
| Baseline / SQL manual | Estado inicial completo / objetos fuera del flujo estándar de migración. |
| ISP manda | El origen ISP conserva autoridad sobre sus campos de negocio. |
| Confirming | Evidencia de financiación/liquidación de facturas; no equivale a cobro bancario automático. |
| Cobertura | Períodos, cuentas, documentos y fuentes realmente disponibles. |
| PKCE / scope / consentimiento | Protección OAuth / permiso solicitado / autorización externa concedida. |
| `.default` / Selected | Roles de app ya concedidos / acceso limitado a recursos seleccionados. |
| Feature flag | Nombre de configuración que condiciona un circuito; no un permiso de usuario. |
| Rollback / restore | Retorno de código o tráfico / recuperación de datos desde copia. |
| RPO / RTO | Pérdida de datos admisible / tiempo objetivo de recuperación. |
| Legacy | Camino anterior que sigue en el código y necesita decisión de compatibilidad. |

## 10.2. Inventario completo de rutas y páginas

El catálogo enumera todos los archivos App Router del corte: 202 páginas TSX, 400 handlers TS, 12 páginas JS y 11 handlers JS. Los métodos son exports explícitos. La disponibilidad, queries del menú y permisos se revisan aparte. Para reconstruir la ruta física, anteponga `app/` al patrón URL y añada `page.tsx`/`route.ts` o su variante JS; las excepciones se indican en fuente. [1]

### Páginas `page.tsx`

| URL o patrón | Tipo, método y referencia |
|---|---|
| `/admin/aapp/cnmc` | Adicional · Administraciones públicas · `page.tsx` · CNMCPage (L70) |
| `/admin/aapp/hacienda` | Adicional · Administraciones públicas · `page.tsx` · HaciendaPage (L69) |
| `/admin/aapp` | Adicional · Administraciones públicas · `page.tsx` · AAPPPage (L5) |
| `/admin/aapp/seguridad-social` | Adicional · Administraciones públicas · `page.tsx` · SeguridadSocialPage (L2) |
| `/admin/actuar-como` | Área 4 · Administración / gestión · `page.tsx` · ActuarComoPage (L10) |
| `/admin/altas-pendientes/[id]` | Área 4 · Administración / gestión · `page.tsx` · AltaDetallePage (L84) |
| `/admin/altas-pendientes` | Área 4 · Administración / gestión · `page.tsx` · AltasPendientesPage (L45) |
| `/admin/asistente/analitica` | Adicional · Asistente · `page.tsx` · PaginaAnalitica (L6) |
| `/admin/asistente/aprendizaje` | Adicional · Asistente · `page.tsx` · PaginaAprendizaje (L6) |
| `/admin/asistente/chat` | Adicional · Asistente · `page.tsx` · ChatAsistentePage (L6) |
| `/admin/asistente/configuracion` | Adicional · Asistente · `page.tsx` · ConfiguracionAsistentePage (L6) |
| `/admin/asistente/conocimiento` | Adicional · Asistente · `page.tsx` · ConocimientoAsistentePage (L6) |
| `/admin/asistente/conversaciones` | Adicional · Asistente · `page.tsx` · ConversacionesAsistentePage (L7) |
| `/admin/asistente/informes` | Adicional · Asistente · `page.tsx` · PaginaInformes (L7) |
| `/admin/asistente/leads` | Adicional · Asistente · `page.tsx` · LeadsAsistentePage (L6) |
| `/admin/asistente` | Adicional · Asistente · `page.tsx` · ResumenAsistentePage (L42) |
| `/admin/auditoria` | Área 4 · Administración / gestión · `page.tsx` · AuditoriaArea4Page (L17) |
| `/admin/certificaciones/[norma]` | Adicional · GGCC / operaciones técnicas · `page.tsx` · CertificacionNormaPage (L23) |
| `/admin/certificaciones/cuestionarios` | Adicional · GGCC / operaciones técnicas · `page.tsx` · SecurityQuestionnairesPage (L12) |
| `/admin/certificaciones` | Adicional · GGCC / operaciones técnicas · `page.tsx` · CertificacionesPage (L12) |
| `/admin/clientes/[id]/editar` | Área 4 · Administración / gestión · `page.tsx` · EditarClientePage (L29) |
| `/admin/clientes/ggcc/draxton/actuaciones-facturables` | Adicional · GGCC / operaciones técnicas · `page.tsx` · ActuacionesFacturablesPage (L7) |
| `/admin/clientes/ggcc/draxton/actualizaciones` | Adicional · GGCC / operaciones técnicas · `page.tsx` · ActualizacionesPage (L15) |
| `/admin/clientes/ggcc/draxton/contrato-guardias` | Adicional · GGCC / operaciones técnicas · `page.tsx` · DraxtonContratoGuardiasPage (L108) |
| `/admin/clientes/ggcc/draxton/contratos` | Adicional · GGCC / operaciones técnicas · `page.tsx` · DraxtonContratosPage (L122) |
| `/admin/clientes/ggcc/draxton/finanzas` | Adicional · GGCC / operaciones técnicas · `page.tsx` · DraxtonFinanzasPage (L8) |
| `/admin/clientes/ggcc/draxton/informes` | Adicional · GGCC / operaciones técnicas · `page.tsx` · DraxtonInformesPage (L23) |
| `/admin/clientes/ggcc/draxton/kpis` | Adicional · GGCC / operaciones técnicas · `page.tsx` · KpisDraxtonPage (L51) |
| `/admin/clientes/ggcc/draxton/organigrama` | Adicional · GGCC / operaciones técnicas · `page.tsx` · OrganigramaDraxtonPage (L68) |
| `/admin/clientes/ggcc/draxton` | Adicional · GGCC / operaciones técnicas · `page.tsx` · DraxtonPage (L20) |
| `/admin/clientes/ggcc/draxton/personal` | Adicional · GGCC / operaciones técnicas · `page.tsx` · DraxtonPersonalPage (L85) |
| `/admin/clientes/ggcc/draxton/proyectos` | Adicional · GGCC / operaciones técnicas · `page.tsx` · DraxtonProyectosPage (L42) |
| `/admin/clientes/ggcc/draxton/proyectos-singulares` | Adicional · GGCC / operaciones técnicas · `page.tsx` · DraxtonProyectosSingularesPage (L153) |
| `/admin/clientes/ggcc/draxton/seguimiento` | Adicional · GGCC / operaciones técnicas · `page.tsx` · DraxtonSeguimientoPage (L48) |
| `/admin/clientes/ggcc/exagrid/finanzas` | Adicional · GGCC / operaciones técnicas · `page.tsx` · ExagridFinanzasPage (L50) |
| `/admin/clientes/ggcc/exagrid` | Adicional · GGCC / operaciones técnicas · `page.tsx` · ExagridPage (L3) |
| `/admin/clientes/migracion-adamo` | Área 4 · Administración / gestión · `page.tsx` · MigracionAdamoPage (L8) |
| `/admin/clientes/nuevo` | Área 4 · Administración / gestión · `page.tsx` · NuevoClientePage (L6) |
| `/admin/clientes` | Área 4 · Administración / gestión · `page.tsx` · ClientesPage (L430) |
| `/admin/comunicados` | Área 1 · Comunicados / comercial · `page.tsx` · ComunicadosPage (L6) |
| `/admin/configuracion` | Área 4 · Administración / gestión · `page.tsx` · ConfiguracionPage (L6) |
| `/admin/contratos` | Área 4 · Administración / gestión · `page.tsx` · ContratosPage (L6) |
| `/admin/crm/contactos/[id]` | Área 1 · CRM y captación · `page.tsx` · CrmContactDetailPage (L37) |
| `/admin/crm/contactos` | Área 1 · CRM y captación · `page.tsx` · CrmContactosPage (L10) |
| `/admin/crm/empresas/[id]` | Área 1 · CRM y captación · `page.tsx` · CrmCompanyDetailPage (L26) |
| `/admin/crm/empresas` | Área 1 · CRM y captación · `page.tsx` · CrmCompaniesPage (L10) |
| `/admin/crm/hubspot-historial` | Área 1 · CRM y captación · `page.tsx` · CrmHubspotHistorialPage (L9) |
| `/admin/crm/isp` | Área 1 · CRM y captación · `page.tsx` · CrmIspImportPage (L14) |
| `/admin/crm/isp/vinculos-bloque` | Área 1 · CRM y captación · `page.tsx` · CrmIspVinculosBloquePage (L16) |
| `/admin/crm/listas/[id]` | Área 1 · CRM y captación · `page.tsx` · CrmListaDetailPage (L64) |
| `/admin/crm/listas` | Área 1 · CRM y captación · `page.tsx` · CrmListasPage (L59) |
| `/admin/crm` | Área 1 · CRM y captación · `page.tsx` · CrmPage (L31) |
| `/admin/crm/partners` | Área 1 · CRM y captación · `page.tsx` · CrmPartnersPage (L33) |
| `/admin/crm/pipelines` | Área 1 · CRM y captación · `page.tsx` · CrmPipelinesPage (L10) |
| `/admin/empleados/[id]` | Área 5 · Personas / gastos / imputaciones · `page.tsx` · EmpleadoDetallePage (L123) |
| `/admin/empleados/calendario` | Área 5 · Personas / gastos / imputaciones · `page.tsx` · CalendarioPersonalPage (L44) |
| `/admin/empleados/escenarios-salariales` | Área 5 · Personas / gastos / imputaciones · `page.tsx` · SalaryScenariosPage (L10) |
| `/admin/empleados/nominas` | Área 5 · Personas / gastos / imputaciones · `page.tsx` · NominasPage (L105) |
| `/admin/empleados/organigrama` | Área 5 · Personas / gastos / imputaciones · `page.tsx` · OrganigramaPage (L6) |
| `/admin/empleados` | Área 5 · Personas / gastos / imputaciones · `page.tsx` · AdminEmpleadosPage (L263) |
| `/admin/empleados/plan-carrera` | Área 5 · Personas / gastos / imputaciones · `page.tsx` · PlanCarreraPage (L125) |
| `/admin/empleados/vacaciones` | Área 5 · Personas / gastos / imputaciones · `page.tsx` · VacacionesPage (L61) |
| `/admin/estadisticas` | Área 4 · Panel transversal / estadísticas · `page.tsx` · EstadisticasPage (L5) |
| `/admin/facturacion` | Área 2 · Finanzas · `page.tsx` · FacturacionPage (L9) |
| `/admin/finanzas/analitica-cliente` | Área 2 · Finanzas · `page.tsx` · AnaliticaClientePage (L8) |
| `/admin/finanzas/analitica-costes/costes-operadora` | Área 2 · Finanzas · `page.tsx` · CostesOperadoraPage (L12) |
| `/admin/finanzas/analitica-costes` | Área 2 · Finanzas · `page.tsx` · AnaliticaCostesPage (L253) |
| `/admin/finanzas/analitica-costes/red-propia` | Área 2 · Finanzas · `page.tsx` · RedPropiaPage (L9) |
| `/admin/finanzas/centros-coste` | Área 2 · Finanzas · `page.tsx` · Page (L3) |
| `/admin/finanzas/clientes/ggcc-draxton` | Área 2 · Finanzas · `page.tsx` · LegacyDraxtonFinancePage (L7) |
| `/admin/finanzas/cobros-pendientes` | Área 2 · Finanzas · `page.tsx` · CobrosPendientesPage (L30) |
| `/admin/finanzas/conciliacion/manual` | Área 2 · Finanzas · `page.tsx` · ConciliacionManualPage (L35) |
| `/admin/finanzas/conciliacion` | Área 2 · Finanzas · `page.tsx` · ConciliacionPage (L90) |
| `/admin/finanzas/conciliacion-remesas` | Área 2 · Finanzas · `page.tsx` · Page (L7) |
| `/admin/finanzas/conciliacion-v2` | Área 2 · Finanzas · `page.tsx` · Page (L7) |
| `/admin/finanzas/conciliar` | Área 2 · Finanzas · `page.tsx` · ConciliarPage (L27) |
| `/admin/finanzas/costes-operadora` | Área 2 · Finanzas · `page.tsx` · CostesOperadoraLegacyPage (L3) |
| `/admin/finanzas/datos-fiscales/[id]/mayor` | Área 2 · Finanzas · `page.tsx` · MayorContablePage (L41) |
| `/admin/finanzas/datos-fiscales` | Área 2 · Finanzas · `page.tsx` · DatosFiscalesPage (L43) |
| `/admin/finanzas/estado-cuentas` | Área 2 · Finanzas · `page.tsx` · EstadoCuentasPage (L9) |
| `/admin/finanzas/exportar-a3` | Área 2 · Finanzas · `page.tsx` · Page (L3) |
| `/admin/finanzas/facturas/[id]` | Área 2 · Finanzas · `page.tsx` · FacturaDetallePage (L116) |
| `/admin/finanzas/facturas` | Área 2 · Finanzas · `page.tsx` · FacturasPage (L57) |
| `/admin/finanzas/facturas-emitidas` | Área 2 · Finanzas · `page.tsx` · FacturasEmitidasPage (L67) |
| `/admin/finanzas/importar` | Área 2 · Finanzas · `page.tsx` · ImportarPage (L58) |
| `/admin/finanzas/impuestos` | Área 2 · Finanzas · `page.tsx` · ImpuestosPage (L5) |
| `/admin/finanzas/modo-facil` | Área 2 · Finanzas · `page.tsx` · Page (L7) |
| `/admin/finanzas/movimientos` | Área 2 · Finanzas · `page.tsx` · MovimientosPage (L60) |
| `/admin/finanzas` | Área 2 · Finanzas · `page.tsx` · FinanzasDashboard (L25) |
| `/admin/finanzas/para-pedir` | Área 2 · Finanzas · `page.tsx` · Page (L7) |
| `/admin/finanzas/pendientes` | Área 2 · Finanzas · `page.tsx` · Page (L7) |
| `/admin/finanzas/presupuesto` | Área 2 · Finanzas · `page.tsx` · PresupuestoPage (L5) |
| `/admin/finanzas/reparto-clientes` | Área 2 · Finanzas · `page.tsx` · CustomerCostAllocationPage (L13) |
| `/admin/finanzas/tickets` | Área 2 · Finanzas · `page.tsx` · TicketsPage (L72) |
| `/admin/gastos-extras` | Área 5 · Personas / gastos / imputaciones · `page.tsx` · GastosExtrasPage (L15) |
| `/admin/gastos-nominas` | Área 5 · Personas / gastos / imputaciones · `page.tsx` · GastosNominasPage (L10) |
| `/admin/historial` | Área 4 · Administración / gestión · `page.tsx` · HistorialPage (L5) |
| `/admin/imputaciones` | Área 5 · Personas / gastos / imputaciones · `page.tsx` · ImputacionesAdminPage (L63) |
| `/admin/leads/[id]` | Área 1 · CRM y captación · `page.tsx` · LeadDetallePage (L11) |
| `/admin/leads` | Área 1 · CRM y captación · `page.tsx` · LeadsPage (L8) |
| `/admin/leads-mantenimiento/[id]` | Área 1 · CRM y captación · `page.tsx` · LeadDetallePage (L65) |
| `/admin/leads-mantenimiento` | Área 1 · CRM y captación · `page.tsx` · LeadsMantenimientoPage (L101) |
| `/admin/leads-soluciones/[id]` | Área 1 · CRM y captación · `page.tsx` · LeadDetallePage (L49) |
| `/admin/leads-soluciones` | Área 1 · CRM y captación · `page.tsx` · LeadsSolucionesPage (L9) |
| `/admin` | Área 4 · Panel transversal / estadísticas · `page.tsx` · AdminDashboard (L6) |
| `/admin/peticiones` | Transversal · Peticiones · `page.tsx` · AdminPeticionesPage (L62) |
| `/admin/proyectos` | Adicional · GGCC / operaciones técnicas · `page.tsx` · ProyectosPage (L23) |
| `/admin/proyectos-internos` | Adicional · GGCC / operaciones técnicas · `page.tsx` · ProyectosInternosPage (L6) |
| `/admin/rentabilidad/conciliacion` | Área 3 · Rentabilidad / precios · `page.tsx` · ReconciliationPage (L10) |
| `/admin/rentabilidad/facturas-faltantes` | Área 3 · Rentabilidad / precios · `page.tsx` · MissingInvoicesPage (L7) |
| `/admin/rentabilidad` | Área 3 · Rentabilidad / precios · `page.tsx` · RentabilidadPage (L21) |
| `/admin/sistemas` | Adicional · GGCC / operaciones técnicas · `page.tsx` · SistemasPage (L8) |
| `/admin/subida-precios` | Área 3 · Rentabilidad / precios · `page.tsx` · SubidaPreciosPage (L6) |
| `/admin/tarifas/[id]/editar` | Área 4 · Administración / gestión · `page.tsx` · EditarTarifaPage (L13) |
| `/admin/tarifas/nueva` | Área 4 · Administración / gestión · `page.tsx` · NuevaTarifaPage (L13) |
| `/admin/tarifas` | Área 4 · Administración / gestión · `page.tsx` · TarifasPage (L5) |
| `/admin/usuarios` | Área 4 · Administración / gestión · `page.tsx` · UsuariosPage (L10) |
| `/alta-servicio/documentacion` | Captación / contratación web · `page.tsx` · DocumentacionPage (L366) |
| `/alta-servicio` | Captación / contratación web · `page.tsx` · AltaServicioPage (L1036) |
| `/carrito` | Captación / contratación web · `page.tsx` · CarritoPage (L8) |
| `/cliente/datos` | Portal cliente · `page.tsx` · DatosPage (L26) |
| `/cliente/facturacion` | Portal cliente · `page.tsx` · FacturacionPage (L40) |
| `/cliente` | Portal cliente · `page.tsx` · ClienteDashboard (L45) |
| `/cliente/servicios` | Portal cliente · `page.tsx` · ServiciosPage (L39) |
| `/cliente/soporte` | Portal cliente · `page.tsx` · SoportePage (L4) |
| `/contacto` | Web pública · Comercial / informativa · `page.tsx` · ContactoPage (L7) |
| `/contrata/migracion-web` | Captación / contratación web · `page.tsx` · MigracionWebPage (L9) |
| `/contratar` | Captación / contratación web · `page.tsx` · ContratarPage (L561) |
| `/cuestionario/[token]` | Captación por enlace / cuestionario · `page.tsx` · CuestionarioPage (L3) |
| `/cuestionario-mantenimiento/[token]` | Captación por enlace / cuestionario · `page.tsx` · CuestionarioPublicoPage (L78) |
| `/demo` | Web pública · Comercial / informativa · `page.tsx` · DemoPage (L7) |
| `/empleado/gastos/aprobar` | Portal empleado · Área 5 · `page.tsx` · AprobarTicketsPage (L32) |
| `/empleado/gastos` | Portal empleado · Área 5 · `page.tsx` · EmpleadoGastosPage (L46) |
| `/empleado/imputaciones` | Portal empleado · Área 5 · `page.tsx` · ImputacionesPage (L87) |
| `/empleado/mis-gastos` | Portal empleado · Área 5 · `page.tsx` · MisGastosPage (L37) |
| `/empleado/nominas` | Portal empleado · Área 5 · `page.tsx` · MisNominasPage (L96) |
| `/empleado` | Portal empleado · Área 5 · `page.tsx` · EmpleadoPage (L24) |
| `/internet` | Web pública · Comercial / informativa · `page.tsx` · InternetPage (L11) |
| `/login` | Acceso / autenticación (sin análisis de permisos) · `page.tsx` · LoginPage (L219) |
| `/mas-vendido` | Web pública · Comercial / informativa · `page.tsx` · OfertasPage (L11) |
| `/movil` | Web pública · Comercial / informativa · `page.tsx` · MovilPage (L18) |
| `/packs` | Web pública · Comercial / informativa · `page.tsx` · PacksPage (L11) |
| `/pago/cancelado` | Pago / contratación · `page.tsx` · PagoCanceladoPage (L5) |
| `/pago/confirmacion` | Pago / contratación · `page.tsx` · ConfirmacionPage (L161) |
| `/particular` | Web pública · Comercial / informativa · `page.tsx` · ParticularPage (L17) |
| `/partners` | Web pública · Comercial / informativa · `page.tsx` · PartnersPage (L7) |
| `/peticiones` | Web pública · Comercial / informativa · `page.tsx` · PeticionesPage (L55) |
| `/productos/backup` | Web pública · Catálogo · `page.tsx` · BackupPage (L6) |
| `/productos/ciberseguridad` | Web pública · Catálogo · `page.tsx` · CiberseguridadPage (L6) |
| `/productos/cloud-hosting` | Web pública · Catálogo · `page.tsx` · CloudHostingPage (L6) |
| `/productos/comunicaciones-unificadas` | Web pública · Catálogo · `page.tsx` · ComunicacionesUnificadasPage (L85) |
| `/productos/conectividad-avanzada` | Web pública · Catálogo · `page.tsx` · ConectividadAvanzadaPage (L33) |
| `/productos/desarrollo-web` | Web pública · Catálogo · `page.tsx` · DesarrolloWebPage (L6) |
| `/productos/mantenimiento-it` | Web pública · Catálogo · `page.tsx` · MantenimientoITPage (L6) |
| `/productos/moviles` | Web pública · Catálogo · `page.tsx` · TelefoniaMovilPage (L6) |
| `/productos` | Web pública · Catálogo · `page.tsx` · ProductosPage (L114) |
| `/recursos/blog/conexion-respaldo-senales` | Web pública · Recursos · `page.tsx` · ArticuloPage (L6) |
| `/recursos/blog/mpls-vs-sdwan` | Web pública · Recursos · `page.tsx` · ArticuloPage (L6) |
| `/recursos/blog` | Web pública · Recursos · `page.tsx` · BlogPage (L61) |
| `/recursos/blog/ransomware-exagrid` | Web pública · Recursos · `page.tsx` · ArticuloPage (L6) |
| `/recursos/blog/teams-vs-zoom-vs-wildix` | Web pública · Recursos · `page.tsx` · ArticuloPage (L6) |
| `/recursos/blog/tendencias-comunicaciones-2026` | Web pública · Recursos · `page.tsx` · ArticuloPage (L6) |
| `/recursos/blog/wifi-empresarial-guia` | Web pública · Recursos · `page.tsx` · ArticuloPage (L6) |
| `/recursos/casos-exito/hosteleria-hotel` | Web pública · Recursos · `page.tsx` · CasoExitoPage (L6) |
| `/recursos/casos-exito/industria-automocion` | Web pública · Recursos · `page.tsx` · CasoExitoPage (L6) |
| `/recursos/casos-exito` | Web pública · Recursos · `page.tsx` · CasosExitoPage (L75) |
| `/recursos/casos-exito/retail-cadena` | Web pública · Recursos · `page.tsx` · CasoExitoPage (L6) |
| `/recursos/casos-exito/sector-publico-sanidad` | Web pública · Recursos · `page.tsx` · CasoExitoPage (L6) |
| `/recursos/casos-exito/servicios-profesionales` | Web pública · Recursos · `page.tsx` · CasoExitoPage (L6) |
| `/recursos/faq` | Web pública · Recursos · `page.tsx` · FAQPage (L92) |
| `/recursos/guias/checklist-seguridad-red` | Web pública · Recursos · `page.tsx` · GuiaChecklistSeguridad (L8) |
| `/recursos/guias/comunicaciones-unificadas` | Web pública · Recursos · `page.tsx` · GuiaComunicacionesUnificadas (L8) |
| `/recursos/guias/conectividad-empresarial` | Web pública · Recursos · `page.tsx` · GuiaConectividadEmpresarial (L8) |
| `/recursos/guias/migracion-a-la-nube` | Web pública · Recursos · `page.tsx` · GuiaMigracionNube (L8) |
| `/recursos/guias` | Web pública · Recursos · `page.tsx` · GuiasPage (L55) |
| `/recursos/guias/wifi-empresarial` | Web pública · Recursos · `page.tsx` · GuiaWifiEmpresarial (L8) |
| `/recursos/herramientas/calculadora-roi` | Web pública · Recursos · `page.tsx` · CalculadoraROIPage (L7) |
| `/recursos/herramientas/cobertura-fibra` | Web pública · Recursos · `page.tsx` · CoberturaFibraPage (L30) |
| `/recursos/herramientas/estimador-ancho-banda` | Web pública · Recursos · `page.tsx` · EstimadorAnchoBandaPage (L29) |
| `/recursos/herramientas` | Web pública · Recursos · `page.tsx` · HerramientasPage (L41) |
| `/recursos/herramientas/test-velocidad` | Web pública · Recursos · `page.tsx` · TestVelocidadPage (L14) |
| `/recursos` | Web pública · Recursos · `page.tsx` · RecursosPage (L81) |
| `/recursos/webinars` | Web pública · Recursos · `page.tsx` · WebinarsPage (L58) |
| `/respuesta-migracion` | Captación por enlace / cuestionario · `page.tsx` · RespuestaMigracionPage (L148) |
| `/sectores/educacion` | Web pública · Sectores · `page.tsx` · EducacionPage (L19) |
| `/sectores/hosteleria-turismo` | Web pública · Sectores · `page.tsx` · HosteleriaTurismoPage (L19) |
| `/sectores/industria-logistica` | Web pública · Sectores · `page.tsx` · IndustriaLogisticaPage (L19) |
| `/sectores` | Web pública · Sectores · `page.tsx` · SectoresPage (L51) |
| `/sectores/retail-comercio` | Web pública · Sectores · `page.tsx` · RetailComercioPage (L19) |
| `/sectores/sanidad` | Web pública · Sectores · `page.tsx` · SanidadPage (L19) |
| `/sectores/servicios-profesionales` | Web pública · Sectores · `page.tsx` · ServiciosProfesionalesPage (L19) |
| `/soluciones/comunicaciones-unificadas` | Web pública · Catálogo · `page.tsx` · ComunicacionesUnificadasPage (L82) |
| `/soluciones/conectividad-avanzada` | Web pública · Catálogo · `page.tsx` · ConectividadAvanzadaPage (L26) |
| `/soluciones/exagrid` | Web pública · Catálogo · `page.tsx` · ExagridPage (L51) |
| `/soluciones/infraestructura-red` | Web pública · Catálogo · `page.tsx` · InfraestructuraRedPage (L26) |
| `/soluciones/mantenimiento-it` | Web pública · Catálogo · `page.tsx` · MantenimientoITPage (L60) |
| `/soluciones/migracion-web` | Web pública · Catálogo · `page.tsx` · MigracionWebPage (L102) |
| `/soluciones/moviles` | Web pública · Catálogo · `page.tsx` · MovilesPage (L49) |
| `/soluciones` | Web pública · Catálogo · `page.tsx` · SolucionesPage (L94) |
| `/soporte` | Web pública · Comercial / informativa · `page.tsx` · SoportePage (L7) |
| `/tarifas/empresa` | Web pública · Comercial / informativa · `page.tsx` · TarifasEmpresaPage (L15) |
| `/tarifas/particular` | Web pública · Comercial / informativa · `page.tsx` · TarifasParticularPage (L12) |

### Handlers `route.ts`

| URL o patrón | Tipo, método y referencia |
|---|---|
| `/api/admin/aapp` | Adicional · Administraciones públicas · GET (L6), POST (L136) · `route.ts` |
| `/api/admin/actuar-como/registro` | Área 4 · Administración / gestión · GET (L25), POST (L39), PUT (L40), PATCH (L41), DELETE (L42) · `route.ts` |
| `/api/admin/actuar-como` | Área 4 · Administración / gestión · GET (L167), POST (L243), PUT (L308), PATCH (L309), DELETE (L310) · `route.ts` |
| `/api/admin/altas/[id]/documentos/[docId]` | Área 4 · Administración / gestión · PATCH (L6) · `route.ts` |
| `/api/admin/altas/[id]/estado` | Área 4 · Administración / gestión · PATCH (L6) · `route.ts` |
| `/api/admin/altas/[id]` | Área 4 · Administración / gestión · GET (L6), PATCH (L42) · `route.ts` |
| `/api/admin/altas` | Área 4 · Administración / gestión · GET (L6) · `route.ts` |
| `/api/admin/area5-gastos/[id]` | Área 5 · Personas / gastos / imputaciones · GET (L11), POST (L31) · `route.ts` |
| `/api/admin/area5-gastos/cierres/[id]/paquete` | Área 5 · Personas / gastos / imputaciones · GET (L13) · `route.ts` |
| `/api/admin/area5-gastos/cierres/[id]` | Área 5 · Personas / gastos / imputaciones · GET (L18), PATCH (L33), DELETE (L55) · `route.ts` |
| `/api/admin/area5-gastos/cierres` | Área 5 · Personas / gastos / imputaciones · GET (L16), POST (L36) · `route.ts` |
| `/api/admin/area5-gastos/nominas` | Área 5 · Personas / gastos / imputaciones · GET (L17), POST (L61) · `route.ts` |
| `/api/admin/area5-gastos` | Área 5 · Personas / gastos / imputaciones · GET (L10) · `route.ts` |
| `/api/admin/asistente/analitica` | Adicional · Asistente · GET (L8) · `route.ts` |
| `/api/admin/asistente/aprendizaje/[id]` | Adicional · Asistente · PATCH (L16) · `route.ts` |
| `/api/admin/asistente/aprendizaje` | Adicional · Asistente · GET (L29), POST (L68) · `route.ts` |
| `/api/admin/asistente/chat` | Adicional · Asistente · POST (L10) · `route.ts` |
| `/api/admin/asistente/configuracion/historial` | Adicional · Asistente · GET (L11) · `route.ts` |
| `/api/admin/asistente/configuracion` | Adicional · Asistente · GET (L11), PATCH (L17) · `route.ts` |
| `/api/admin/asistente/conocimiento/[id]` | Adicional · Asistente · GET (L12), PATCH (L20) · `route.ts` |
| `/api/admin/asistente/conocimiento` | Adicional · Asistente · GET (L16), POST (L25) · `route.ts` |
| `/api/admin/asistente/conocimiento/web-publica` | Adicional · Asistente · POST (L10) · `route.ts` |
| `/api/admin/asistente/conversaciones/[id]` | Adicional · Asistente · GET (L9) · `route.ts` |
| `/api/admin/asistente/conversaciones` | Adicional · Asistente · GET (L27) · `route.ts` |
| `/api/admin/asistente/derechos` | Adicional · Asistente · POST (L19) · `route.ts` |
| `/api/admin/asistente/escalados/[id]/contacto` | Adicional · Asistente · GET (L15) · `route.ts` |
| `/api/admin/asistente/escalados/[id]` | Adicional · Asistente · PATCH (L11) · `route.ts` |
| `/api/admin/asistente/escalados` | Adicional · Asistente · GET (L18) · `route.ts` |
| `/api/admin/asistente/huecos/[id]` | Adicional · Asistente · PATCH (L11) · `route.ts` |
| `/api/admin/asistente/informes/propuestas/[id]` | Adicional · Asistente · PATCH (L11) · `route.ts` |
| `/api/admin/asistente/informes` | Adicional · Asistente · GET (L22), POST (L41) · `route.ts` |
| `/api/admin/asistente/leads/[id]/contacto` | Adicional · Asistente · GET (L16) · `route.ts` |
| `/api/admin/asistente/leads/[id]` | Adicional · Asistente · GET (L14), PATCH (L24) · `route.ts` |
| `/api/admin/asistente/leads` | Adicional · Asistente · GET (L24) · `route.ts` |
| `/api/admin/asistente/retencion` | Adicional · Asistente · POST (L36) · `route.ts` |
| `/api/admin/auditoria` | Área 4 · Administración / gestión · GET (L7) · `route.ts` |
| `/api/admin/calendario` | Área 5 · Personas / gastos / imputaciones · GET (L9) · `route.ts` |
| `/api/admin/calendario/sync` | Área 5 · Personas / gastos / imputaciones · POST (L11), GET (L231) · `route.ts` |
| `/api/admin/certificaciones/cuestionarios/original` | Adicional · GGCC / operaciones técnicas · GET (L10) · `route.ts` |
| `/api/admin/certificaciones/cuestionarios` | Adicional · GGCC / operaciones técnicas · GET (L226), POST (L269) · `route.ts` |
| `/api/admin/certificaciones/documentos/[id]` | Adicional · GGCC / operaciones técnicas · GET (L17) · `route.ts` |
| `/api/admin/certificaciones/documentos` | Adicional · GGCC / operaciones técnicas · POST (L25) · `route.ts` |
| `/api/admin/certificaciones` | Adicional · GGCC / operaciones técnicas · GET (L37), POST (L85) · `route.ts` |
| `/api/admin/clientes/[id]/contratos` | Área 4 · Administración / gestión · GET (L7) · `route.ts` |
| `/api/admin/clientes/[id]/facturas` | Área 4 · Administración / gestión · GET (L6) · `route.ts` |
| `/api/admin/clientes/[id]/newsletter` | Área 4 · Administración / gestión · PATCH (L7) · `route.ts` |
| `/api/admin/clientes/[id]` | Área 4 · Administración / gestión · DELETE (L19), GET (L65), PUT (L106) · `route.ts` |
| `/api/admin/clientes/ggcc/draxton/actuaciones-facturables/albaranes/[id]/exportar` | Adicional · GGCC / operaciones técnicas · GET (L7) · `route.ts` |
| `/api/admin/clientes/ggcc/draxton/actuaciones-facturables` | Adicional · GGCC / operaciones técnicas · GET (L6), POST (L14) · `route.ts` |
| `/api/admin/clientes/ggcc/draxton/actualizaciones/informe` | Adicional · GGCC / operaciones técnicas · GET (L25) · `route.ts` |
| `/api/admin/clientes/ggcc/draxton/actualizaciones` | Adicional · GGCC / operaciones técnicas · GET (L32), POST (L268), DELETE (L565) · `route.ts` |
| `/api/admin/clientes/ggcc/draxton/buscar-clientes` | Adicional · GGCC / operaciones técnicas · GET (L6) · `route.ts` |
| `/api/admin/clientes/ggcc/draxton/contratos/analizar-pdf` | Adicional · GGCC / operaciones técnicas · POST (L53) · `route.ts` |
| `/api/admin/clientes/ggcc/draxton/contratos/informe-contrato` | Adicional · GGCC / operaciones técnicas · GET (L15) · `route.ts` |
| `/api/admin/clientes/ggcc/draxton/contratos/informe-facturacion` | Adicional · GGCC / operaciones técnicas · GET (L20) · `route.ts` |
| `/api/admin/clientes/ggcc/draxton/contratos/informe-pdf` | Adicional · GGCC / operaciones técnicas · GET (L16) · `route.ts` |
| `/api/admin/clientes/ggcc/draxton/contratos/rentabilidad-mensual` | Adicional · GGCC / operaciones técnicas · GET (L7) · `route.ts` |
| `/api/admin/clientes/ggcc/draxton/contratos` | Adicional · GGCC / operaciones técnicas · GET (L4), POST (L16), PUT (L59), DELETE (L111) · `route.ts` |
| `/api/admin/clientes/ggcc/draxton/contratos-proveedor/analizar-pdf` | Adicional · GGCC / operaciones técnicas · POST (L41) · `route.ts` |
| `/api/admin/clientes/ggcc/draxton/contratos-proveedor` | Adicional · GGCC / operaciones técnicas · GET (L5), POST (L23), PUT (L72), DELETE (L118) · `route.ts` |
| `/api/admin/clientes/ggcc/draxton/empresas-grupo` | Adicional · GGCC / operaciones técnicas · GET (L6), POST (L17), DELETE (L65) · `route.ts` |
| `/api/admin/clientes/ggcc/draxton/facturas-contrato` | Adicional · GGCC / operaciones técnicas · GET (L7), POST (L113), PATCH (L334), DELETE (L360) · `route.ts` |
| `/api/admin/clientes/ggcc/draxton/facturas-resumen` | Adicional · GGCC / operaciones técnicas · GET (L7) · `route.ts` |
| `/api/admin/clientes/ggcc/draxton/finanzas/informe` | Adicional · GGCC / operaciones técnicas · GET (L8) · `route.ts` |
| `/api/admin/clientes/ggcc/draxton/finanzas` | Adicional · GGCC / operaciones técnicas · GET (L17), POST (L57) · `route.ts` |
| `/api/admin/clientes/ggcc/draxton/guardias/informe` | Adicional · GGCC / operaciones técnicas · GET (L13) · `route.ts` |
| `/api/admin/clientes/ggcc/draxton/guardias` | Adicional · GGCC / operaciones técnicas · GET (L18), POST (L154), DELETE (L520) · `route.ts` |
| `/api/admin/clientes/ggcc/draxton/informes/generar` | Adicional · GGCC / operaciones técnicas · GET (L19) · `route.ts` |
| `/api/admin/clientes/ggcc/draxton/informes` | Adicional · GGCC / operaciones técnicas · GET (L9), POST (L25), PUT (L42), DELETE (L65) · `route.ts` |
| `/api/admin/clientes/ggcc/draxton/kpis/dashboard` | Adicional · GGCC / operaciones técnicas · GET (L6) · `route.ts` |
| `/api/admin/clientes/ggcc/draxton/kpis/importar-tickets` | Adicional · GGCC / operaciones técnicas · POST (L7), GET (L157) · `route.ts` |
| `/api/admin/clientes/ggcc/draxton/kpis/informe-ejecutivo` | Adicional · GGCC / operaciones técnicas · GET (L184) · `route.ts` |
| `/api/admin/clientes/ggcc/draxton/kpis/mensuales` | Adicional · GGCC / operaciones técnicas · GET (L7), POST (L35) · `route.ts` |
| `/api/admin/clientes/ggcc/draxton/organigrama/imprimir` | Adicional · GGCC / operaciones técnicas · GET (L19) · `route.ts` |
| `/api/admin/clientes/ggcc/draxton/organigrama` | Adicional · GGCC / operaciones técnicas · GET (L12), POST (L35), PUT (L72), DELETE (L114) · `route.ts` |
| `/api/admin/clientes/ggcc/draxton/personal-contrato` | Adicional · GGCC / operaciones técnicas · GET (L12), POST (L128) · `route.ts` |
| `/api/admin/clientes/ggcc/draxton/proyectos-contrato/informe-pdf` | Adicional · GGCC / operaciones técnicas · GET (L15) · `route.ts` |
| `/api/admin/clientes/ggcc/draxton/proyectos-contrato/ocr` | Adicional · GGCC / operaciones técnicas · POST (L14) · `route.ts` |
| `/api/admin/clientes/ggcc/draxton/proyectos-contrato` | Adicional · GGCC / operaciones técnicas · GET (L6), POST (L69), PUT (L127), DELETE (L175) · `route.ts` |
| `/api/admin/clientes/ggcc/draxton/proyectos-contrato/upload` | Adicional · GGCC / operaciones técnicas · POST (L6) · `route.ts` |
| `/api/admin/clientes/ggcc/draxton/proyectos-facturas` | Adicional · GGCC / operaciones técnicas · GET (L6), POST (L124), DELETE (L159) · `route.ts` |
| `/api/admin/clientes/ggcc/draxton/proyectos-personal` | Adicional · GGCC / operaciones técnicas · GET (L7), POST (L35), PUT (L98), DELETE (L150) · `route.ts` |
| `/api/admin/clientes/ggcc/draxton/proyectos-proveedores` | Adicional · GGCC / operaciones técnicas · GET (L7), POST (L24), PUT (L52), DELETE (L81) · `route.ts` |
| `/api/admin/clientes/ggcc/draxton/seguimiento/balance-mensual` | Adicional · GGCC / operaciones técnicas · GET (L77) · `route.ts` |
| `/api/admin/clientes/ggcc/exagrid/finanzas/pdf` | Adicional · GGCC / operaciones técnicas · GET (L4) · `route.ts` |
| `/api/admin/clientes/ggcc/exagrid/finanzas` | Adicional · GGCC / operaciones técnicas · GET (L5), POST (L89), PUT (L149) · `route.ts` |
| `/api/admin/clientes` | Área 4 · Administración / gestión · POST (L12) · `route.ts` |
| `/api/admin/comunicados/asistente-ia` | Área 1 · Comunicados / comercial · POST (L33) · `route.ts` |
| `/api/admin/comunicados/destinatarios` | Área 1 · Comunicados / comercial · POST (L24), GET (L125) · `route.ts` |
| `/api/admin/comunicados/enviar` | Área 1 · Comunicados / comercial · POST (L106) · `route.ts` |
| `/api/admin/comunicados/preview` | Área 1 · Comunicados / comercial · POST (L57) · `route.ts` |
| `/api/admin/comunicados` | Área 1 · Comunicados / comercial · GET (L6), POST (L19) · `route.ts` |
| `/api/admin/configuracion/categorias/[id]` | Área 4 · Administración / gestión · PATCH (L7), DELETE (L42) · `route.ts` |
| `/api/admin/configuracion/categorias/[id]/subcategorias/[subId]` | Área 4 · Administración / gestión · PATCH (L7), DELETE (L40) · `route.ts` |
| `/api/admin/configuracion/categorias/[id]/subcategorias` | Área 4 · Administración / gestión · POST (L7) · `route.ts` |
| `/api/admin/configuracion/categorias` | Área 4 · Administración / gestión · GET (L7), POST (L25) · `route.ts` |
| `/api/admin/configuracion/estrategias/[id]` | Área 4 · Administración / gestión · PATCH (L5), DELETE (L30) · `route.ts` |
| `/api/admin/configuracion/estrategias` | Área 4 · Administración / gestión · GET (L5), POST (L125) · `route.ts` |
| `/api/admin/contratos` | Área 4 · Administración / gestión · GET (L37) · `route.ts` |
| `/api/admin/crm/brevo/estado` | Área 1 · CRM y captación · GET (L12) · `route.ts` |
| `/api/admin/crm/contactos/[id]/actividades/[actividadId]/m365` | Área 1 · CRM y captación · GET (L37), POST (L53) · `route.ts` |
| `/api/admin/crm/contactos/[id]/actividades/[actividadId]/outlook` | Área 1 · CRM y captación · GET (L12) · `route.ts` |
| `/api/admin/crm/contactos/[id]/actividades` | Área 1 · CRM y captación · POST (L102) · `route.ts` |
| `/api/admin/crm/contactos/[id]/datos` | Área 1 · CRM y captación · GET (L24), PATCH (L74) · `route.ts` |
| `/api/admin/crm/contactos/[id]/hubspot` | Área 1 · CRM y captación · POST (L12) · `route.ts` |
| `/api/admin/crm/contactos/[id]/m365/borrador` | Área 1 · CRM y captación · GET (L15) · `route.ts` |
| `/api/admin/crm/contactos/[id]` | Área 1 · CRM y captación · PATCH (L9) · `route.ts` |
| `/api/admin/crm/contactos/buscar` | Área 1 · CRM y captación · GET (L9) · `route.ts` |
| `/api/admin/crm/contactos/sync-datos` | Área 1 · CRM y captación · POST (L12) · `route.ts` |
| `/api/admin/crm/empresas/[id]/clientes` | Área 1 · CRM y captación · POST (L54), DELETE (L55) · `route.ts` |
| `/api/admin/crm/empresas/[id]/contactos` | Área 1 · CRM y captación · GET (L6), POST (L75), DELETE (L76) · `route.ts` |
| `/api/admin/crm/empresas/[id]/correos-recibidos` | Área 1 · CRM y captación · GET (L19) · `route.ts` |
| `/api/admin/crm/empresas/[id]/resumen-ia` | Área 1 · CRM y captación · GET (L17) · `route.ts` |
| `/api/admin/crm/empresas/[id]` | Área 1 · CRM y captación · POST (L14), GET (L18), PATCH (L31) · `route.ts` |
| `/api/admin/crm/empresas/buscar-clientes` | Área 1 · CRM y captación · GET (L5) · `route.ts` |
| `/api/admin/crm/empresas/buscar-contactos` | Área 1 · CRM y captación · GET (L5) · `route.ts` |
| `/api/admin/crm/empresas` | Área 1 · CRM y captación · GET (L16), POST (L47) · `route.ts` |
| `/api/admin/crm/empresas/sync` | Área 1 · CRM y captación · POST (L9) · `route.ts` |
| `/api/admin/crm/hubspot/historial` | Área 1 · CRM y captación · GET (L34), POST (L41) · `route.ts` |
| `/api/admin/crm/isp/importar` | Área 1 · CRM y captación · POST (L20), GET (L82) · `route.ts` |
| `/api/admin/crm/isp/regla-isp-manda` | Área 1 · CRM y captación · GET (L27), POST (L36) · `route.ts` |
| `/api/admin/crm/isp/vinculos/bloque` | Área 1 · CRM y captación · GET (L41), HEAD (L66), POST (L81) · `route.ts` |
| `/api/admin/crm/isp/vinculos` | Área 1 · CRM y captación · GET (L22), HEAD (L87), POST (L98) · `route.ts` |
| `/api/admin/crm/leads/[tipo]/[id]` | Área 1 · CRM y captación · POST (L8) · `route.ts` |
| `/api/admin/crm/listas/[id]` | Área 1 · CRM y captación · PATCH (L10) · `route.ts` |
| `/api/admin/crm/listas/sync` | Área 1 · CRM y captación · POST (L22) · `route.ts` |
| `/api/admin/crm/negocios/sync` | Área 1 · CRM y captación · POST (L20) · `route.ts` |
| `/api/admin/crm/pipelines/[id]/negocios` | Área 1 · CRM y captación · POST (L5) · `route.ts` |
| `/api/admin/crm/pipelines/[id]` | Área 1 · CRM y captación · GET (L5) · `route.ts` |
| `/api/admin/crm/pipelines/buscar` | Área 1 · CRM y captación · GET (L6) · `route.ts` |
| `/api/admin/crm/pipelines/negocios/[negocioId]` | Área 1 · CRM y captación · PATCH (L6) · `route.ts` |
| `/api/admin/crm/pipelines` | Área 1 · CRM y captación · GET (L6) · `route.ts` |
| `/api/admin/crm/tareas/[id]` | Área 1 · CRM y captación · PATCH (L9) · `route.ts` |
| `/api/admin/empleados/[id]/documentos/[documentoId]` | Área 5 · Personas / gastos / imputaciones · GET (L10) · `route.ts` |
| `/api/admin/empleados/[id]/documentos` | Área 5 · Personas / gastos / imputaciones · GET (L28), POST (L35) · `route.ts` |
| `/api/admin/empleados/[id]` | Área 5 · Personas / gastos / imputaciones · GET (L13), PATCH (L98) · `route.ts` |
| `/api/admin/empleados/condiciones-salariales` | Área 5 · Personas / gastos / imputaciones · GET (L24), POST (L47), PUT (L88), DELETE (L127) · `route.ts` |
| `/api/admin/empleados/escenarios-salariales/informe` | Área 5 · Personas / gastos / imputaciones · GET (L20) · `route.ts` |
| `/api/admin/empleados/escenarios-salariales` | Área 5 · Personas / gastos / imputaciones · GET (L46), POST (L64), PATCH (L138) · `route.ts` |
| `/api/admin/empleados/organigrama/informe` | Área 5 · Personas / gastos / imputaciones · GET (L49) · `route.ts` |
| `/api/admin/empleados/organigrama` | Área 5 · Personas / gastos / imputaciones · GET (L107), POST (L177) · `route.ts` |
| `/api/admin/empleados/plan-carrera` | Área 5 · Personas / gastos / imputaciones · GET (L8), POST (L59), PUT (L136), DELETE (L212) · `route.ts` |
| `/api/admin/empleados` | Área 5 · Personas / gastos / imputaciones · GET (L20) · `route.ts` |
| `/api/admin/empleados/simulacion-salarial/informe` | Área 5 · Personas / gastos / imputaciones · POST (L44) · `route.ts` |
| `/api/admin/empleados/simulacion-salarial` | Área 5 · Personas / gastos / imputaciones · POST (L8) · `route.ts` |
| `/api/admin/estadisticas` | Área 4 · Panel transversal / estadísticas · GET (L5) · `route.ts` |
| `/api/admin/facturacion/resumen` | Área 2 · Finanzas · GET (L18) · `route.ts` |
| `/api/admin/facturacion` | Área 2 · Finanzas · GET (L10) · `route.ts` |
| `/api/admin/facturacion-banco` | Área 2 · Finanzas · GET (L12) · `route.ts` |
| `/api/admin/finanzas/analitica-cliente` | Área 2 · Finanzas · GET (L17) · `route.ts` |
| `/api/admin/finanzas/analitica-costes` | Área 2 · Finanzas · GET (L9) · `route.ts` |
| `/api/admin/finanzas/centros-coste/asignar` | Área 2 · Finanzas · PATCH (L55), GET (L65), POST (L66), PUT (L67), DELETE (L68) · `route.ts` |
| `/api/admin/finanzas/centros-coste` | Área 2 · Finanzas · GET (L80), POST (L109), PATCH (L118), PUT (L130), DELETE (L131) · `route.ts` |
| `/api/admin/finanzas/clientes/ggcc-draxton/confirming-lineas` | Área 2 · Finanzas · GET (L8), POST (L45), PUT (L104), DELETE (L140) · `route.ts` |
| `/api/admin/finanzas/clientes/ggcc-draxton/informe-confirming` | Área 2 · Finanzas · GET (L24) · `route.ts` |
| `/api/admin/finanzas/clientes/ggcc-draxton` | Área 2 · Finanzas · GET (L12), POST (L250) · `route.ts` |
| `/api/admin/finanzas/clientes/ggcc-draxton/sync-confirmings` | Área 2 · Finanzas · GET (L46), POST (L129) · `route.ts` |
| `/api/admin/finanzas/cobros-pendientes` | Área 2 · Finanzas · GET (L5) · `route.ts` |
| `/api/admin/finanzas/conciliacion/auto` | Área 2 · Finanzas · POST (L8) · `route.ts` |
| `/api/admin/finanzas/conciliacion/manual` | Área 2 · Finanzas · GET (L8) · `route.ts` |
| `/api/admin/finanzas/conciliacion` | Área 2 · Finanzas · POST (L6), GET (L13) · `route.ts` |
| `/api/admin/finanzas/conciliacion/sugerencias` | Área 2 · Finanzas · GET (L8) · `route.ts` |
| `/api/admin/finanzas/conciliacion-propuestas` | Área 2 · Finanzas · GET (L30), POST (L43), PUT (L44), PATCH (L45), DELETE (L46) · `route.ts` |
| `/api/admin/finanzas/conciliacion-remesas/detalle-remesa` | Área 2 · Finanzas · GET (L6) · `route.ts` |
| `/api/admin/finanzas/conciliacion-remesas/importar-devoluciones` | Área 2 · Finanzas · POST (L28), GET (L260) · `route.ts` |
| `/api/admin/finanzas/conciliacion-remesas/importar-pdf` | Área 2 · Finanzas · POST (L236) · `route.ts` |
| `/api/admin/finanzas/conciliacion-remesas/marcar-cobradas` | Área 2 · Finanzas · POST (L8) · `route.ts` |
| `/api/admin/finanzas/conciliacion-remesas` | Área 2 · Finanzas · GET (L45), POST (L581) · `route.ts` |
| `/api/admin/finanzas/conciliacion-v2/heredados-bloque` | Área 2 · Finanzas · GET (L10), POST (L19), PUT (L32), PATCH (L33), DELETE (L34) · `route.ts` |
| `/api/admin/finanzas/conciliacion-v2/heredados-excluidas` | Área 2 · Finanzas · GET (L21) · `route.ts` |
| `/api/admin/finanzas/conciliacion-v2/heredados-recibos` | Área 2 · Finanzas · GET (L22), POST (L35), PUT (L36), PATCH (L37), DELETE (L38) · `route.ts` |
| `/api/admin/finanzas/conciliacion-v2` | Área 2 · Finanzas · GET (L85), POST (L109), PUT (L138), PATCH (L139), DELETE (L140) · `route.ts` |
| `/api/admin/finanzas/conciliar/archivo/[id]` | Área 2 · Finanzas · GET (L37), POST (L57), PUT (L58), PATCH (L59), DELETE (L60), HEAD (L61), OPTIONS (L62) · `route.ts` |
| `/api/admin/finanzas/conciliar/confirming-documentos` | Área 2 · Finanzas · POST (L17), GET (L45), PUT (L46), PATCH (L47), DELETE (L48) · `route.ts` |
| `/api/admin/finanzas/conciliar/confirming-inventario` | Área 2 · Finanzas · GET (L22), POST (L79) · `route.ts` |
| `/api/admin/finanzas/conciliar/detalle/[id]` | Área 2 · Finanzas · GET (L30), POST (L45), PUT (L46), PATCH (L47), DELETE (L48), HEAD (L49), OPTIONS (L50) · `route.ts` |
| `/api/admin/finanzas/conciliar/historial` | Área 2 · Finanzas · GET (L47), POST (L57), PUT (L58), PATCH (L59), DELETE (L60), HEAD (L61), OPTIONS (L62) · `route.ts` |
| `/api/admin/finanzas/conciliar/intereses` | Área 2 · Finanzas · GET (L47), POST (L57), PUT (L81), PATCH (L82), DELETE (L83), HEAD (L84), OPTIONS (L85) · `route.ts` |
| `/api/admin/finanzas/conciliar/remesa-preview` | Área 2 · Finanzas · GET (L19), POST (L46) · `route.ts` |
| `/api/admin/finanzas/conciliar` | Área 2 · Finanzas · GET (L116), POST (L147), PUT (L213), PATCH (L214), DELETE (L215), HEAD (L216), OPTIONS (L217) · `route.ts` |
| `/api/admin/finanzas/confirming-draxton` | Área 2 · Finanzas · GET (L15), POST (L27) · `route.ts` |
| `/api/admin/finanzas/cortes-cobertura` | Área 2 · Finanzas · GET (L79), POST (L96), PUT (L116), PATCH (L117), DELETE (L118) · `route.ts` |
| `/api/admin/finanzas/costes-operadora/[id]/pdf` | Área 2 · Finanzas · GET (L12), POST (L24) · `route.ts` |
| `/api/admin/finanzas/costes-operadora/pendientes/[id]/pdf` | Área 2 · Finanzas · GET (L15) · `route.ts` |
| `/api/admin/finanzas/costes-operadora/pendientes` | Área 2 · Finanzas · GET (L79), POST (L134) · `route.ts` |
| `/api/admin/finanzas/costes-operadora` | Área 2 · Finanzas · GET (L30), POST (L81) · `route.ts` |
| `/api/admin/finanzas/cuentas` | Área 2 · Finanzas · GET (L4), POST (L19) · `route.ts` |
| `/api/admin/finanzas/dashboard` | Área 2 · Finanzas · GET (L12) · `route.ts` |
| `/api/admin/finanzas/datos-fiscales/[id]/mayor` | Área 2 · Finanzas · GET (L10) · `route.ts` |
| `/api/admin/finanzas/datos-fiscales/[id]` | Área 2 · Finanzas · GET (L5), PATCH (L160), DELETE (L196) · `route.ts` |
| `/api/admin/finanzas/datos-fiscales/poblar` | Área 2 · Finanzas · POST (L5) · `route.ts` |
| `/api/admin/finanzas/datos-fiscales` | Área 2 · Finanzas · GET (L5), POST (L62) · `route.ts` |
| `/api/admin/finanzas/documentos/[id]` | Área 2 · Finanzas · GET (L7), POST (L17) · `route.ts` |
| `/api/admin/finanzas/documentos/comparacion` | Área 2 · Finanzas · GET (L35), POST (L125), PUT (L126), PATCH (L127), DELETE (L128) · `route.ts` |
| `/api/admin/finanzas/documentos` | Área 2 · Finanzas · GET (L7), POST (L18) · `route.ts` |
| `/api/admin/finanzas/estado-cuentas` | Área 2 · Finanzas · GET (L20) · `route.ts` |
| `/api/admin/finanzas/exportar-a3` | Área 2 · Finanzas · GET (L165), POST (L182) · `route.ts` |
| `/api/admin/finanzas/facturas/[id]/comentarios` | Área 2 · Finanzas · GET (L75), POST (L153) · `route.ts` |
| `/api/admin/finanzas/facturas/[id]/movimientos-candidatos` | Área 2 · Finanzas · GET (L9) · `route.ts` |
| `/api/admin/finanzas/facturas/[id]/ocr` | Área 2 · Finanzas · POST (L14) · `route.ts` |
| `/api/admin/finanzas/facturas/[id]/pdf` | Área 2 · Finanzas · GET (L5) · `route.ts` |
| `/api/admin/finanzas/facturas/[id]` | Área 2 · Finanzas · GET (L4), PATCH (L17), DELETE (L33) · `route.ts` |
| `/api/admin/finanzas/facturas/calidad/[id]/pdf` | Área 2 · Finanzas · GET (L22) · `route.ts` |
| `/api/admin/finanzas/facturas/calidad/[id]` | Área 2 · Finanzas · PATCH (L38) · `route.ts` |
| `/api/admin/finanzas/facturas/calidad` | Área 2 · Finanzas · GET (L66) · `route.ts` |
| `/api/admin/finanzas/facturas/estimacion` | Área 2 · Finanzas · GET (L17) · `route.ts` |
| `/api/admin/finanzas/facturas/proveedores` | Área 2 · Finanzas · GET (L8) · `route.ts` |
| `/api/admin/finanzas/facturas` | Área 2 · Finanzas · GET (L26), POST (L87) · `route.ts` |
| `/api/admin/finanzas/facturas-emitidas` | Área 2 · Finanzas · GET (L152), POST (L291), PUT (L314) · `route.ts` |
| `/api/admin/finanzas/importar-movimientos` | Área 2 · Finanzas · POST (L315), GET (L543) · `route.ts` |
| `/api/admin/finanzas/impuestos/presentados` | Área 2 · Finanzas · GET (L16), POST (L23), DELETE (L39) · `route.ts` |
| `/api/admin/finanzas/impuestos` | Área 2 · Finanzas · GET (L7) · `route.ts` |
| `/api/admin/finanzas/imputacion` | Área 2 · Finanzas · GET (L6), POST (L154) · `route.ts` |
| `/api/admin/finanzas/modo-facil/automaticas` | Área 2 · Finanzas · GET (L59), POST (L73), PUT (L87), PATCH (L88), DELETE (L89) · `route.ts` |
| `/api/admin/finanzas/modo-facil/automaticas/tramos` | Área 2 · Finanzas · GET (L25), POST (L43), PUT (L44), PATCH (L45), DELETE (L46) · `route.ts` |
| `/api/admin/finanzas/modo-facil/cobros` | Área 2 · Finanzas · GET (L46), POST (L61), PUT (L74), PATCH (L75), DELETE (L76) · `route.ts` |
| `/api/admin/finanzas/modo-facil/deshacer` | Área 2 · Finanzas · POST (L46), GET (L61), PUT (L62), PATCH (L63), DELETE (L64) · `route.ts` |
| `/api/admin/finanzas/modo-facil/documentos/[id]/archivo` | Área 2 · Finanzas · GET (L14), POST (L37), PUT (L38), PATCH (L39), DELETE (L40) · `route.ts` |
| `/api/admin/finanzas/modo-facil/foto` | Área 2 · Finanzas · POST (L21), GET (L37), PUT (L38), PATCH (L39), DELETE (L40) · `route.ts` |
| `/api/admin/finanzas/modo-facil/para-pedir` | Área 2 · Finanzas · GET (L35), POST (L47), PUT (L48), PATCH (L49), DELETE (L50) · `route.ts` |
| `/api/admin/finanzas/modo-facil/perfil` | Área 2 · Finanzas · GET (L8) · `route.ts` |
| `/api/admin/finanzas/modo-facil/reglas` | Área 2 · Finanzas · POST (L25), GET (L35), PUT (L36), PATCH (L37), DELETE (L38) · `route.ts` |
| `/api/admin/finanzas/modo-facil` | Área 2 · Finanzas · GET (L38), POST (L65), PUT (L82), PATCH (L83), DELETE (L84) · `route.ts` |
| `/api/admin/finanzas/modo-facil/tarjetas` | Área 2 · Finanzas · GET (L10) · `route.ts` |
| `/api/admin/finanzas/modo-facil/terceros/bloque` | Área 2 · Finanzas · GET (L44), POST (L59), PUT (L70), PATCH (L71), DELETE (L72) · `route.ts` |
| `/api/admin/finanzas/modo-facil/terceros` | Área 2 · Finanzas · GET (L48), POST (L74), PUT (L86), PATCH (L87), DELETE (L88) · `route.ts` |
| `/api/admin/finanzas/movimientos/[id]/archivos` | Área 2 · Finanzas · GET (L36), POST (L71), PUT (L72), PATCH (L73), DELETE (L74) · `route.ts` |
| `/api/admin/finanzas/movimientos/[id]` | Área 2 · Finanzas · PATCH (L84), PUT (L138), DELETE (L142) · `route.ts` |
| `/api/admin/finanzas/movimientos` | Área 2 · Finanzas · GET (L39) · `route.ts` |
| `/api/admin/finanzas/nominas/empleados` | Área 2 · Finanzas · GET (L5) · `route.ts` |
| `/api/admin/finanzas/nominas` | Área 2 · Finanzas · GET (L5) · `route.ts` |
| `/api/admin/finanzas/nominas-propuestas` | Área 2 · Finanzas · GET (L10), POST (L36), PUT (L37), PATCH (L38), DELETE (L39) · `route.ts` |
| `/api/admin/finanzas/pendientes/documento` | Área 2 · Finanzas · POST (L34), GET (L55), PUT (L56), PATCH (L57), DELETE (L58) · `route.ts` |
| `/api/admin/finanzas/pendientes` | Área 2 · Finanzas · GET (L103), PATCH (L141), POST (L155), PUT (L156), DELETE (L157) · `route.ts` |
| `/api/admin/finanzas/presupuesto/versiones/[id]/aprobar` | Área 2 · Finanzas · POST (L10) · `route.ts` |
| `/api/admin/finanzas/presupuesto/versiones/[id]/lineas` | Área 2 · Finanzas · PATCH (L18), POST (L37), DELETE (L51) · `route.ts` |
| `/api/admin/finanzas/presupuesto/versiones/[id]` | Área 2 · Finanzas · GET (L10), PATCH (L19) · `route.ts` |
| `/api/admin/finanzas/presupuesto/versiones/[id]/seguimiento` | Área 2 · Finanzas · GET (L9) · `route.ts` |
| `/api/admin/finanzas/presupuesto/versiones` | Área 2 · Finanzas · GET (L15), POST (L25) · `route.ts` |
| `/api/admin/finanzas/remesas/b6` | Área 2 · Finanzas · GET (L100), POST (L128), PUT (L150), PATCH (L151), DELETE (L152) · `route.ts` |
| `/api/admin/finanzas/rentabilidad/lineas` | Área 2 · Finanzas · GET (L20) · `route.ts` |
| `/api/admin/finanzas/rentabilidad/proveedores` | Área 2 · Finanzas · GET (L96), POST (L146) · `route.ts` |
| `/api/admin/finanzas/rentabilidad` | Área 2 · Finanzas · GET (L371), POST (L579), DELETE (L580) · `route.ts` |
| `/api/admin/finanzas/rentabilidad/servicios` | Área 2 · Finanzas · GET (L29), POST (L65) · `route.ts` |
| `/api/admin/finanzas/reparto-clientes` | Área 2 · Finanzas · GET (L35), POST (L61), PUT (L78), PATCH (L79), DELETE (L80) · `route.ts` |
| `/api/admin/finanzas/sincronizar-onedrive` | Área 2 · Finanzas · GET (L73), POST (L139) · `route.ts` |
| `/api/admin/finanzas/sync-jobs` | Área 2 · Finanzas · Export indirecto / por confirmar; L1–4 · `route.ts` |
| `/api/admin/finanzas/tickets/[id]/conciliar` | Área 2 · Finanzas · GET (L12), POST (L88) · `route.ts` |
| `/api/admin/finanzas/tickets/[id]/ocr` | Área 2 · Finanzas · POST (L15) · `route.ts` |
| `/api/admin/finanzas/tickets/[id]` | Área 2 · Finanzas · GET (L4), PUT (L28), DELETE (L71) · `route.ts` |
| `/api/admin/finanzas/tickets` | Área 2 · Finanzas · GET (L4), POST (L76) · `route.ts` |
| `/api/admin/finanzas/tickets/upload` | Área 2 · Finanzas · POST (L24) · `route.ts` |
| `/api/admin/gastos-extras` | Área 5 · Personas / gastos / imputaciones · GET (L6), POST (L101) · `route.ts` |
| `/api/admin/historial/[id]` | Área 4 · Administración / gestión · PUT (L5), DELETE (L46) · `route.ts` |
| `/api/admin/historial` | Área 4 · Administración / gestión · GET (L5), POST (L46) · `route.ts` |
| `/api/admin/hubspot-create-list` | Área 1 · CRM y captación · GET (L24), POST (L35) · `route.ts` |
| `/api/admin/imputaciones` | Área 5 · Personas / gastos / imputaciones · GET (L15), POST (L304) · `route.ts` |
| `/api/admin/integraciones/outlook/callback` | Área 1 · Integración Outlook · GET (L14) · `route.ts` |
| `/api/admin/integraciones/outlook/connect` | Área 1 · Integración Outlook · GET (L7) · `route.ts` |
| `/api/admin/integraciones/outlook` | Área 1 · Integración Outlook · GET (L16), DELETE (L22) · `route.ts` |
| `/api/admin/leads/[id]/cuestionario` | Área 1 · CRM y captación · POST (L332) · `route.ts` |
| `/api/admin/leads/[id]/enviar-email` | Área 1 · CRM y captación · POST (L11) · `route.ts` |
| `/api/admin/leads/[id]/generar-auditoria` | Área 1 · CRM y captación · POST (L9) · `route.ts` |
| `/api/admin/leads/[id]/hubspot-deal` | Área 1 · CRM y captación · POST (L20) · `route.ts` |
| `/api/admin/leads/[id]` | Área 1 · CRM y captación · GET (L6), PATCH (L40), DELETE (L90) · `route.ts` |
| `/api/admin/leads/generar-propuesta/pdf` | Área 1 · CRM y captación · GET (L11) · `route.ts` |
| `/api/admin/leads/generar-propuesta` | Área 1 · CRM y captación · POST (L10) · `route.ts` |
| `/api/admin/leads` | Área 1 · CRM y captación · GET (L14) · `route.ts` |
| `/api/admin/leads-mantenimiento/[id]/cuestionario` | Área 1 · CRM y captación · GET (L10), POST (L41) · `route.ts` |
| `/api/admin/leads-mantenimiento/[id]/enviar-email` | Área 1 · CRM y captación · POST (L11) · `route.ts` |
| `/api/admin/leads-mantenimiento/[id]/hubspot-deal` | Área 1 · CRM y captación · POST (L37) · `route.ts` |
| `/api/admin/leads-mantenimiento/[id]/pdf` | Área 1 · CRM y captación · GET (L830) · `route.ts` |
| `/api/admin/leads-mantenimiento/[id]/propuesta-economica` | Área 1 · CRM y captación · POST (L24), GET (L193) · `route.ts` |
| `/api/admin/leads-mantenimiento/[id]` | Área 1 · CRM y captación · DELETE (L6) · `route.ts` |
| `/api/admin/leads-mantenimiento/hubspot-pipeline` | Área 1 · CRM y captación · GET (L9), POST (L22) · `route.ts` |
| `/api/admin/leads-mantenimiento` | Área 1 · CRM y captación · GET (L8) · `route.ts` |
| `/api/admin/leads-soluciones/[id]/generar-oferta` | Área 1 · CRM y captación · POST (L311) · `route.ts` |
| `/api/admin/leads-soluciones/[id]` | Área 1 · CRM y captación · GET (L8), PATCH (L31), DELETE (L96) · `route.ts` |
| `/api/admin/leads-soluciones` | Área 1 · CRM y captación · GET (L8) · `route.ts` |
| `/api/admin/migracion-adamo/enviar-email` | Área 1 · CRM y captación · POST (L159) · `route.ts` |
| `/api/admin/migracion-adamo` | Área 1 · CRM y captación · GET (L6), PATCH (L143), PUT (L186) · `route.ts` |
| `/api/admin/nominas/debug` | Área 5 · Personas / gastos / imputaciones · GET (L4) · `route.ts` |
| `/api/admin/nominas/download/[fileId]` | Área 5 · Personas / gastos / imputaciones · GET (L10) · `route.ts` |
| `/api/admin/nominas/sync` | Área 5 · Personas / gastos / imputaciones · GET (L31), POST (L60) · `route.ts` |
| `/api/admin/nominas/upload` | Área 5 · Personas / gastos / imputaciones · POST (L12) · `route.ts` |
| `/api/admin/permisos` | Área 4 · Administración / gestión · GET (L54), POST (L140) · `route.ts` |
| `/api/admin/peticiones` | Transversal · Peticiones · GET (L19), POST (L58) · `route.ts` |
| `/api/admin/proyectos` | Adicional · GGCC / operaciones técnicas · GET (L8), POST (L85) · `route.ts` |
| `/api/admin/rentabilidad/derived-publication` | Área 3 · Rentabilidad / precios · POST (L19) · `route.ts` |
| `/api/admin/rentabilidad/draxton-comision` | Área 3 · Rentabilidad / precios · GET (L11) · `route.ts` |
| `/api/admin/rentabilidad/exceptions` | Área 3 · Rentabilidad / precios · POST (L6) · `route.ts` |
| `/api/admin/rentabilidad/external-costs` | Área 3 · Rentabilidad / precios · POST (L8) · `route.ts` |
| `/api/admin/rentabilidad/imputaciones/instalaciones` | Área 3 · Rentabilidad / precios · GET (L17), POST (L25) · `route.ts` |
| `/api/admin/rentabilidad/imputaciones` | Área 3 · Rentabilidad / precios · GET (L22), POST (L32) · `route.ts` |
| `/api/admin/rentabilidad/invoices/[receiptId]/annul` | Área 3 · Rentabilidad / precios · POST (L10) · `route.ts` |
| `/api/admin/rentabilidad/invoices/destination` | Área 3 · Rentabilidad / precios · GET (L7) · `route.ts` |
| `/api/admin/rentabilidad/invoices/permissions` | Área 3 · Rentabilidad / precios · GET (L6), POST (L11) · `route.ts` |
| `/api/admin/rentabilidad/invoices` | Área 3 · Rentabilidad / precios · GET (L8), POST (L14) · `route.ts` |
| `/api/admin/rentabilidad/plazas` | Área 3 · Rentabilidad / precios · GET (L9), POST (L19) · `route.ts` |
| `/api/admin/rentabilidad/recalculate` | Área 3 · Rentabilidad / precios · POST (L11) · `route.ts` |
| `/api/admin/rentabilidad/reconciliation` | Área 3 · Rentabilidad / precios · GET (L16), POST (L25) · `route.ts` |
| `/api/admin/rentabilidad/red-componentes` | Área 3 · Rentabilidad / precios · GET (L22), POST (L30) · `route.ts` |
| `/api/admin/rentabilidad` | Área 3 · Rentabilidad / precios · GET (L17) · `route.ts` |
| `/api/admin/rentabilidad/rules` | Área 3 · Rentabilidad / precios · POST (L6) · `route.ts` |
| `/api/admin/rentabilidad/sync` | Área 3 · Rentabilidad / precios · POST (L12) · `route.ts` |
| `/api/admin/sistemas/costes` | Adicional · GGCC / operaciones técnicas · GET (L11), POST (L31), DELETE (L48) · `route.ts` |
| `/api/admin/sistemas/estado-vivo` | Adicional · GGCC / operaciones técnicas · GET (L13) · `route.ts` |
| `/api/admin/sistemas/incidencias` | Adicional · GGCC / operaciones técnicas · GET (L11), POST (L27), DELETE (L41) · `route.ts` |
| `/api/admin/sistemas/servicios` | Adicional · GGCC / operaciones técnicas · GET (L11), PATCH (L32) · `route.ts` |
| `/api/admin/sistemas/tasas` | Adicional · GGCC / operaciones técnicas · GET (L11), PUT (L21), POST (L33) · `route.ts` |
| `/api/admin/subida-precios/dataset` | Área 3 · Rentabilidad / precios · GET (L8) · `route.ts` |
| `/api/admin/subida-precios/escenarios/[id]/aprobar` | Área 3 · Rentabilidad / precios · POST (L17) · `route.ts` |
| `/api/admin/subida-precios/escenarios/[id]/export` | Área 3 · Rentabilidad / precios · GET (L13) · `route.ts` |
| `/api/admin/subida-precios/escenarios/[id]` | Área 3 · Rentabilidad / precios · GET (L10), DELETE (L24) · `route.ts` |
| `/api/admin/subida-precios/escenarios` | Área 3 · Rentabilidad / precios · GET (L10), POST (L25) · `route.ts` |
| `/api/admin/subida-precios/tipo-cliente` | Área 3 · Rentabilidad / precios · PUT (L14) · `route.ts` |
| `/api/admin/tarifas/[id]/destacada` | Área 4 · Administración / gestión · PATCH (L7) · `route.ts` |
| `/api/admin/tarifas/[id]/duplicate` | Área 4 · Administración / gestión · POST (L7) · `route.ts` |
| `/api/admin/tarifas/[id]` | Área 4 · Administración / gestión · DELETE (L7), GET (L25), PATCH (L54) · `route.ts` |
| `/api/admin/tarifas/[id]/toggle` | Área 4 · Administración / gestión · PATCH (L7) · `route.ts` |
| `/api/admin/tarifas/[id]/web-publish` | Área 4 · Administración / gestión · PATCH (L7) · `route.ts` |
| `/api/admin/tarifas/reorder` | Área 4 · Administración / gestión · PUT (L8) · `route.ts` |
| `/api/admin/tarifas` | Área 4 · Administración / gestión · POST (L7), GET (L27) · `route.ts` |
| `/api/admin/usuarios/[id]` | Área 4 · Administración / gestión · PUT (L35), DELETE (L85) · `route.ts` |
| `/api/admin/usuarios/menu-presentacion` | Área 4 · Administración / gestión · GET (L19), PUT (L26), POST (L78), PATCH (L79), DELETE (L80) · `route.ts` |
| `/api/admin/usuarios/propuestas` | Área 4 · Administración / gestión · GET (L37), POST (L45) · `route.ts` |
| `/api/admin/usuarios` | Área 4 · Administración / gestión · GET (L16), POST (L31) · `route.ts` |
| `/api/admin/vacaciones` | Área 5 · Personas / gastos / imputaciones · GET (L10) · `route.ts` |
| `/api/altas/[id]/enviar-contrato` | Captación / contratación web · POST (L9) · `route.ts` |
| `/api/altas/completar-documentacion` | Captación / contratación web · POST (L41) · `route.ts` |
| `/api/altas/contrato` | Captación / contratación web · GET (L21) · `route.ts` |
| `/api/altas/crear` | Captación / contratación web · POST (L69) · `route.ts` |
| `/api/altas/documentos` | Captación / contratación web · POST (L131) · `route.ts` |
| `/api/altas/info` | Captación / contratación web · GET (L4) · `route.ts` |
| `/api/asistente/chat` | Asistente público · POST (L9) · `route.ts` |
| `/api/asistente/config` | Asistente público · GET (L8) · `route.ts` |
| `/api/asistente/escalado` | Asistente público · POST (L22) · `route.ts` |
| `/api/asistente/lead` | Asistente público · POST (L9) · `route.ts` |
| `/api/asistente/valoracion` | Asistente público · POST (L12) · `route.ts` |
| `/api/auth/[...nextauth]` | Acceso / autenticación (sin análisis de permisos) · GET (L17), POST (L17) · `route.ts` |
| `/api/auth/magic-link` | Acceso / autenticación (sin análisis de permisos) · POST (L8) · `route.ts` |
| `/api/auth/magic-link/verify` | Acceso / autenticación (sin análisis de permisos) · GET (L6) · `route.ts` |
| `/api/cliente/altas` | Portal cliente · GET (L6) · `route.ts` |
| `/api/cliente/dashboard` | Portal cliente · GET (L19) · `route.ts` |
| `/api/cliente/datos` | Portal cliente · GET (L7) · `route.ts` |
| `/api/cliente/facturas` | Portal cliente · GET (L7) · `route.ts` |
| `/api/cliente/servicios` | Portal cliente · GET (L89) · `route.ts` |
| `/api/contrata/auditoria-web-rapida` | Captación / contratación web · POST (L41) · `route.ts` |
| `/api/contrata/comunicaciones-unificadas` | Captación / contratación web · POST (L58) · `route.ts` |
| `/api/contrata/conectividad-avanzada` | Captación / contratación web · POST (L56) · `route.ts` |
| `/api/contrata/exagrid` | Captación / contratación web · POST (L56) · `route.ts` |
| `/api/contrata/infraestructura-red` | Captación / contratación web · POST (L56) · `route.ts` |
| `/api/contrata/mantenimiento-it` | Captación / contratación web · POST (L56) · `route.ts` |
| `/api/contrata/migracion-web` | Captación / contratación web · POST (L41) · `route.ts` |
| `/api/contrata/moviles` | Captación / contratación web · POST (L56) · `route.ts` |
| `/api/contratos` | Captación / contratación web · GET (L6) · `route.ts` |
| `/api/cron/abandoned-carts` | Automatización (solo inventario; revisión delegada) · GET (L9) · `route.ts` |
| `/api/cron/asistente-informe` | Automatización (solo inventario; revisión delegada) · GET (L16) · `route.ts` |
| `/api/cron/asistente-retencion` | Automatización (solo inventario; revisión delegada) · GET (L20) · `route.ts` |
| `/api/cron/finance-sync-daily` | Automatización (solo inventario; revisión delegada) · GET (L5) · `route.ts` |
| `/api/cron/finance-sync-worker` | Automatización (solo inventario; revisión delegada) · GET (L5) · `route.ts` |
| `/api/cron/keep-supabase-alive` | Automatización (solo inventario; revisión delegada) · GET (L7) · `route.ts` |
| `/api/cron/recordatorio-wizard` | Automatización (solo inventario; revisión delegada) · GET (L28) · `route.ts` |
| `/api/cron/rentabilidad-daily` | Automatización (solo inventario; revisión delegada) · GET (L7) · `route.ts` |
| `/api/cuestionario/[token]` | Captación por enlace / cuestionario · GET (L68), POST (L109) · `route.ts` |
| `/api/cuestionario-mantenimiento/[token]` | Captación por enlace / cuestionario · GET (L7), POST (L50) · `route.ts` |
| `/api/empleado/alertas` | Portal empleado · Área 5 · GET (L18) · `route.ts` |
| `/api/empleado/buscar-clientes` | Portal empleado · Área 5 · GET (L11) · `route.ts` |
| `/api/empleado/buscar-proyectos` | Portal empleado · Área 5 · GET (L6) · `route.ts` |
| `/api/empleado/empleados-lista` | Portal empleado · Área 5 · GET (L11) · `route.ts` |
| `/api/empleado/gastos/aprobar` | Portal empleado · Área 5 · GET (L24), POST (L79) · `route.ts` |
| `/api/empleado/gastos/clientes` | Portal empleado · Área 5 · GET (L10) · `route.ts` |
| `/api/empleado/gastos` | Portal empleado · Área 5 · GET (L29), POST (L105) · `route.ts` |
| `/api/empleado/imputaciones` | Portal empleado · Área 5 · GET (L13), POST (L110), DELETE (L169) · `route.ts` |
| `/api/empleado/mis-gastos/[id]/adjunto` | Portal empleado · Área 5 · GET (L9) · `route.ts` |
| `/api/empleado/mis-gastos/[id]` | Portal empleado · Área 5 · GET (L22), PATCH (L32), DELETE (L52), POST (L65) · `route.ts` |
| `/api/empleado/mis-gastos/avisos` | Portal empleado · Área 5 · GET (L9), POST (L24) · `route.ts` |
| `/api/empleado/mis-gastos` | Portal empleado · Área 5 · GET (L14), POST (L40) · `route.ts` |
| `/api/empleado/nominas/documento/[fileId]` | Portal empleado · Área 5 · GET (L10) · `route.ts` |
| `/api/empleado/nominas` | Portal empleado · Área 5 · GET (L9) · `route.ts` |
| `/api/empleado/usuarios` | Portal empleado · Área 5 · GET (L14) · `route.ts` |
| `/api/ispgestion-proxy` | Integración / sincronización (adscripción por confirmar) · POST (L6), GET (L32) · `route.ts` |
| `/api/newsletter/subscribe` | API web pública / transversal · POST (L53) · `route.ts` |
| `/api/payments/create` | Pago / contratación · POST (L5) · `route.ts` |
| `/api/payments/status` | Pago / contratación · GET (L4) · `route.ts` |
| `/api/payments/webhook/triple-a` | Pago / contratación · POST (L6) · `route.ts` |
| `/api/payments/webhook/vivid` | Pago / contratación · POST (L6) · `route.ts` |
| `/api/peticiones` | API web pública / transversal · GET (L20), PUT (L75), PATCH (L105), DELETE (L172), POST (L195) · `route.ts` |
| `/api/respuesta-migracion` | Captación por enlace / cuestionario · POST (L8) · `route.ts` |
| `/api/revalidate-tarifas` | Integración / sincronización (adscripción por confirmar) · POST (L5) · `route.ts` |
| `/api/secciones-activas` | API web pública / transversal · GET (L19) · `route.ts` |
| `/api/sync` | Integración / sincronización (adscripción por confirmar) · POST (L9) · `route.ts` |
| `/api/sync-contratos` | Integración / sincronización (adscripción por confirmar) · POST (L7) · `route.ts` |
| `/api/sync-facturas` | Integración / sincronización (adscripción por confirmar) · POST (L7) · `route.ts` |
| `/api/sync-tarifas` | Integración / sincronización (adscripción por confirmar) · POST (L6) · `route.ts` |
| `/api/tarifas/[id]` | API web pública / transversal · GET (L4) · `route.ts` |
| `/api/tarifas` | API web pública / transversal · GET (L23) · `route.ts` |
| `/api/tarifas-solucion` | API web pública / transversal · GET (L5) · `route.ts` |
| `/api/tarifas-web` | API web pública / transversal · GET (L7) · `route.ts` |
| `/api/test-ispgestion` | Integración / sincronización (adscripción por confirmar) · GET (L6) · `route.ts` |

### Suplemento: rutas JavaScript

| URL o patrón | Tipo, método y referencia |
|---|---|
| `/cero-riesgos/cotizar` | Página JS · Web pública · Comercial / campañas · `page.js` |
| `/cero-riesgos` | Página JS · Web pública · Comercial / campañas · `page.js` |
| `/condiciones-generales` | Página JS · Web pública · Legal · `page.js` |
| `/empresa` | Página JS · Web pública · Comercial / campañas · `page.js` |
| `/exagrid` | Página JS · Web pública · Comercial / campañas · `page.js` |
| `/fansaticos` | Página JS · Web pública · Comercial / campañas · `page.js` |
| `/` | Página JS · Web pública · Selector de segmento · `page.js` |
| `/pago/cancelado` | Página JS · Resultado de pago anterior; compatibilidad por confirmar · `page.js` |
| `/pago/exito` | Página JS · Resultado de pago anterior; compatibilidad por confirmar · `page.js` |
| `/politica-cookies` | Página JS · Web pública · Legal · `page.js` |
| `/politica-privacidad` | Página JS · Web pública · Legal · `page.js` |
| `/selector` | Página JS · Web pública · Selector de segmento · `page.js` |
| `/api/checkout` | Handler JS · Checkout anterior / Stripe · `route.js` |
| `/api/checkout-subscription` | Handler JS · Checkout anterior / Stripe · `route.js` |
| `/api/contacto` | Handler JS · Captación web / formularios · `route.js` |
| `/api/create-checkout` | Handler JS · Checkout anterior / Stripe · `route.js` |
| `/api/demo` | Handler JS · Captación web / formularios · `route.js` |
| `/api/enviar-datos-fiscales` | Handler JS · Captación web / formularios · `route.js` |
| `/api/guias-lead` | Handler JS · Captación web / formularios · `route.js` |
| `/api/partners` | Handler JS · Captación web / formularios · `route.js` |
| `/api/soporte` | Handler JS · Captación web / formularios · `route.js` |
| `/api/test-stripe` | Handler JS · Integración diagnóstica Stripe (uso efectivo por confirmar) · `route.js` |
| `/api/test-stripe-fetch` | Handler JS · Integración diagnóstica Stripe (uso efectivo por confirmar) · `route.js` |


## 10.3. Tablas, modelos, enums y migraciones

235 modelos y 78 enums de Prisma; 57 tablas adicionales solo SQL. Hay 88 archivos `migration.sql` y 131 archivos SQL catalogados, incluyendo manuales, guards, down y copias de publicación. Las definiciones no prueban aplicación live. Campos/tipos/relaciones completos están en `prisma/schema.prisma` y SQL del SHA indicado, no se repiten como datos. [2]


### Modelos Prisma y tablas físicas

| Modelo y tabla física | Propósito y referencia |
|---|---|
| `UsuarioAdmin` → `usuarios_admin` | Identidades administrativas y relaciones del panel; no se evalúan permisos de personas. Fuente: `prisma/schema.prisma:12-89` |
| `OutlookConexion` → `outlook_conexiones` | Conexión delegada por usuario, scopes declarados, refresh token cifrado y estado de revocación. Fuente: `prisma/schema.prisma:91-110` |
| `Tarifa` → `tarifas` | Estructura de tarifa dentro de catálogo, clientes, contratos y pedidos. Fuente: `prisma/schema.prisma:112-185` |
| `Categoria` → `categorias` | Estructura de categoria dentro de catálogo, clientes, contratos y pedidos. Fuente: `prisma/schema.prisma:187-197` |
| `HistorialCambio` → `historial_cambios` | Estructura de historial cambio dentro de catálogo, clientes, contratos y pedidos. Fuente: `prisma/schema.prisma:199-210` |
| `EstadisticaTarifa` → `estadisticas_tarifas` | Estructura de estadistica tarifa dentro de catálogo, clientes, contratos y pedidos. Fuente: `prisma/schema.prisma:212-222` |
| `ClienteWeb` → `clientes_web` | Ficha local de cliente y campos de origen ISP, contratación y relaciones CRM. Fuente: `prisma/schema.prisma:224-309` |
| `ContratoServicio` → `contratos_servicio` | Contrato de servicio y referencia al identificador de contrato ISP. Fuente: `prisma/schema.prisma:311-338` |
| `Factura` → `facturas` | Cabecera de factura procedente de ISP y vínculo opcional a remesa. Fuente: `prisma/schema.prisma:340-379` |
| `Remesa` → `remesas` | Cabecera y estado de remesa de origen ISP. Fuente: `prisma/schema.prisma:381-410` |
| `NotificacionCliente` → `notificaciones_cliente` | Estructura de notificacion cliente dentro de catálogo, clientes, contratos y pedidos. Fuente: `prisma/schema.prisma:412-423` |
| `CategoriaTarifa` → `categorias_tarifas` | Estructura de categoria tarifa dentro de catálogo, clientes, contratos y pedidos. Fuente: `prisma/schema.prisma:469-481` |
| `SubcategoriaTarifa` → `subcategorias_tarifas` | Estructura de subcategoria tarifa dentro de catálogo, clientes, contratos y pedidos. Fuente: `prisma/schema.prisma:483-497` |
| `EstrategiaProducto` → `estrategias_producto` | Estructura de estrategia producto dentro de catálogo, clientes, contratos y pedidos. Fuente: `prisma/schema.prisma:499-511` |
| `TarifaSeccionWeb` → `tarifa_secciones_web` | Estructura de tarifa seccion web dentro de catálogo, clientes, contratos y pedidos. Fuente: `prisma/schema.prisma:513-524` |
| `TarifaSeccionWebParticular` → `tarifa_secciones_web_particular` | Estructura de tarifa seccion web particular dentro de catálogo, clientes, contratos y pedidos. Fuente: `prisma/schema.prisma:526-536` |
| `Order` → `orders` | Pedido web con pasarela, estado de pago y conciliación. Fuente: `prisma/schema.prisma:538-584` |
| `LeadMigracionWeb` → `leads_migracion_web` | Estructura de lead migracion web dentro de leads, altas y comunicación. Fuente: `prisma/schema.prisma:618-687` |
| `CuestionarioPrivado` → `cuestionarios_privados` | Estructura de cuestionario privado dentro de leads, altas y comunicación. Fuente: `prisma/schema.prisma:689-718` |
| `RespuestaCuestionario` → `respuestas_cuestionario` | Estructura de respuesta cuestionario dentro de leads, altas y comunicación. Fuente: `prisma/schema.prisma:720-733` |
| `AltaServicio` → `altas_servicio` | Estructura de alta servicio dentro de leads, altas y comunicación. Fuente: `prisma/schema.prisma:767-855` |
| `DocumentoAlta` → `documentos_alta` | Estructura de documento alta dentro de leads, altas y comunicación. Fuente: `prisma/schema.prisma:857-874` |
| `EnvioContrato` → `envios_contrato` | Estructura de envio contrato dentro de leads, altas y comunicación. Fuente: `prisma/schema.prisma:911-922` |
| `FacturacionHistorica` → `facturacion_historica` | Estructura de facturacion historica dentro de leads, altas y comunicación. Fuente: `prisma/schema.prisma:924-942` |
| `MagicLink` → `magic_links` | Estructura de magic link dentro de identidad y configuración estructural; sin revisar permisos efectivos. Fuente: `prisma/schema.prisma:944-955` |
| `LeadSolucion` → `leads_soluciones` | Estructura de lead solucion dentro de leads, altas y comunicación. Fuente: `prisma/schema.prisma:962-1008` |
| `LeadPartner` → `leads_partners` | Estructura de lead partner dentro de leads, altas y comunicación. Fuente: `prisma/schema.prisma:1010-1039` |
| `ClienteMigracionAdamo` → `clientes_migracion_adamo` | Estructura de cliente migracion adamo dentro de leads, altas y comunicación. Fuente: `prisma/schema.prisma:1073-1109` |
| `Comunicado` → `comunicados` | Estructura de comunicado dentro de leads, altas y comunicación. Fuente: `prisma/schema.prisma:1127-1148` |
| `CuentaBancaria` → `cuentas_bancarias` | Cuenta local a la que se atribuyen los movimientos bancarios. Fuente: `prisma/schema.prisma:1172-1194` |
| `AuditoriaCorreccionCuentaBancaria` → `auditorias_correccion_cuenta_bancaria` | Estructura de auditoria correccion cuenta bancaria dentro de finanzas, gastos, facturas y costes. Fuente: `prisma/schema.prisma:1196-1212` |
| `MovimientoBancario` → `movimientos_bancarios` | Movimiento importado, huella de deduplicación y relaciones de conciliación. Fuente: `prisma/schema.prisma:1214-1291` |
| `FacturaRecibida` → `facturas_recibidas` | Documento de compra, procedencia OneDrive, clasificación, calidad e imputación. Fuente: `prisma/schema.prisma:1293-1381` |
| `HistorialUbicacionFacturaRecibida` → `historial_ubicaciones_facturas_recibidas` | Estructura de historial ubicacion factura recibida dentro de finanzas, gastos, facturas y costes. Fuente: `prisma/schema.prisma:1384-1396` |
| `ComentarioFacturaRecibida` → `comentarios_facturas_recibidas` | Estructura de comentario factura recibida dentro de finanzas, gastos, facturas y costes. Fuente: `prisma/schema.prisma:1399-1412` |
| `RevisionLecturaFacturaRecibida` → `revisiones_lectura_facturas_recibidas` | Estructura de revision lectura factura recibida dentro de finanzas, gastos, facturas y costes. Fuente: `prisma/schema.prisma:1416-1449` |
| `AuditoriaCalidadFactura` → `auditoria_calidad_facturas` | Estructura de auditoria calidad factura dentro de finanzas, gastos, facturas y costes. Fuente: `prisma/schema.prisma:1452-1469` |
| `SoporteConfirmingDraxton` → `soportes_confirming_draxton` | Soporte documental confirming Draxton y su estado de evidencia. Fuente: `prisma/schema.prisma:1473-1499` |
| `AuditoriaClasificacionConfirmingDraxton` → `auditorias_clasificacion_confirming_draxton` | Estructura de auditoria clasificacion confirming draxton dentro de confirming documental. Fuente: `prisma/schema.prisma:1502-1519` |
| `AuditoriaSoporteConfirmingDraxton` → `auditorias_soportes_confirming_draxton` | Estructura de auditoria soporte confirming draxton dentro de confirming documental. Fuente: `prisma/schema.prisma:1520-1534` |
| `ConfirmingLinea` → `confirming_lineas` | Detalle nominal de confirming y sus referencias de factura. Fuente: `prisma/schema.prisma:1535-1556` |
| `LiquidacionConfirmingDocumental` → `liquidaciones_confirming_documentales` | Liquidación, banco, importes documentales, cuadre y huellas de fuente. Fuente: `prisma/schema.prisma:1563-1590` |
| `DocumentoLiquidacionConfirming` → `documentos_liquidacion_confirming` | Originales y función documental que soportan una liquidación. Fuente: `prisma/schema.prisma:1592-1609` |
| `LineaLiquidacionConfirming` → `lineas_liquidacion_confirming` | Detalle de factura consignado en la evidencia de liquidación. Fuente: `prisma/schema.prisma:1611-1630` |
| `SoporteLiquidacionConfirming` → `soportes_liquidacion_confirming` | Soporte entre liquidación y documento financiero, con trazabilidad. Fuente: `prisma/schema.prisma:1632-1654` |
| `RevocacionSoporteLiquidacionConfirming` → `revocaciones_soporte_liquidacion_confirming` | Estructura de revocacion soporte liquidacion confirming dentro de confirming documental. Fuente: `prisma/schema.prisma:1656-1673` |
| `AuditoriaLiquidacionConfirming` → `auditorias_liquidacion_confirming` | Estructura de auditoria liquidacion confirming dentro de confirming documental. Fuente: `prisma/schema.prisma:1675-1692` |
| `Gasto` → `gastos` | Estructura de gasto dentro de finanzas, gastos, facturas y costes. Fuente: `prisma/schema.prisma:1694-1754` |
| `ReglaImputacion` → `reglas_imputacion` | Estructura de regla imputacion dentro de finanzas, gastos, facturas y costes. Fuente: `prisma/schema.prisma:1756-1772` |
| `CompraMaterial` → `compras_materiales` | Estructura de compra material dentro de finanzas, gastos, facturas y costes. Fuente: `prisma/schema.prisma:1774-1792` |
| `FacturaEmitida` → `facturas_emitidas` | Documento financiero de venta y su relación opcional con la factura ISP. Fuente: `prisma/schema.prisma:1910-1968` |
| `CategoriaImputacion` → `categorias_imputacion` | Estructura de categoria imputacion dentro de finanzas, gastos, facturas y costes. Fuente: `prisma/schema.prisma:1971-1982` |
| `VinculacionFactura` → `vinculaciones_facturas` | Estructura de vinculacion factura dentro de finanzas, gastos, facturas y costes. Fuente: `prisma/schema.prisma:1985-1997` |
| `VinculacionPersonalFactura` → `vinculaciones_personal_facturas` | Estructura de vinculacion personal factura dentro de finanzas, gastos, facturas y costes. Fuente: `prisma/schema.prisma:2000-2014` |
| `RentabilidadAuditoria` → `rentabilidad_auditoria` | Estructura de rentabilidad auditoria dentro de rentabilidad y costes. Fuente: `prisma/schema.prisma:2017-2032` |
| `ComponenteVentaServicio` → `componentes_venta_servicio` | Estructura de componente venta servicio dentro de finanzas, gastos, facturas y costes. Fuente: `prisma/schema.prisma:2036-2049` |
| `ProveedorVentaReferencia` → `proveedores_venta_referencia` | Estructura de proveedor venta referencia dentro de finanzas, gastos, facturas y costes. Fuente: `prisma/schema.prisma:2052-2063` |
| `ReglaImputacionProveedor` → `reglas_imputacion_proveedor` | Estructura de regla imputacion proveedor dentro de finanzas, gastos, facturas y costes. Fuente: `prisma/schema.prisma:2066-2081` |
| `ImputacionCosteCliente` → `imputaciones_coste_cliente` | Estructura de imputacion coste cliente dentro de rentabilidad y costes. Fuente: `prisma/schema.prisma:2085-2103` |
| `Empleado` → `empleados` | Identidad laboral y relaciones de personal; sin registros personales. Fuente: `prisma/schema.prisma:2122-2166` |
| `ObjetivoEmpleado` → `objetivos_empleado` | Estructura de objetivo empleado dentro de personal, documentación y calendario. Fuente: `prisma/schema.prisma:2168-2192` |
| `EvaluacionDesempeno` → `evaluaciones_desempeno` | Estructura de evaluacion desempeno dentro de personal, documentación y calendario. Fuente: `prisma/schema.prisma:2194-2215` |
| `FormacionEmpleado` → `formaciones_empleado` | Estructura de formacion empleado dentro de personal, documentación y calendario. Fuente: `prisma/schema.prisma:2217-2240` |
| `CondicionSalarial` → `condiciones_salariales` | Estructura de condicion salarial dentro de personal, documentación y calendario. Fuente: `prisma/schema.prisma:2242-2259` |
| `EscenarioSalarial` → `escenarios_salariales` | Estructura de escenario salarial dentro de personal, documentación y calendario. Fuente: `prisma/schema.prisma:2261-2278` |
| `LineaEscenarioSalarial` → `lineas_escenarios_salariales` | Estructura de linea escenario salarial dentro de personal, documentación y calendario. Fuente: `prisma/schema.prisma:2280-2309` |
| `Nomina` → `nominas` | Cabecera estructural de nómina y desglose; sin importes de personas. Fuente: `prisma/schema.prisma:2311-2355` |
| `NominaDocumento` → `nomina_documentos` | Referencia al documento privado de una nómina. Fuente: `prisma/schema.prisma:2357-2368` |
| `DocumentoEmpleado` → `empleado_documentos` | Referencia y metadatos de documentación privada de empleado. Fuente: `prisma/schema.prisma:2371-2387` |
| `PuestoOrganizativo` → `puestos_organizativos` | Estructura de puesto organizativo dentro de personal, documentación y calendario. Fuente: `prisma/schema.prisma:2389-2420` |
| `Proyecto` → `proyectos` | Estructura de proyecto dentro de personal, documentación y calendario. Fuente: `prisma/schema.prisma:2422-2453` |
| `AsignacionProyecto` → `asignaciones_proyecto` | Estructura de asignacion proyecto dentro de personal, documentación y calendario. Fuente: `prisma/schema.prisma:2455-2475` |
| `ImputacionHoras` → `imputaciones_horas` | Estructura de imputacion horas dentro de personal, documentación y calendario. Fuente: `prisma/schema.prisma:2477-2517` |
| `CategoriaTimesheet` → `categorias_timesheet` | Estructura de categoria timesheet dentro de personal, documentación y calendario. Fuente: `prisma/schema.prisma:2520-2530` |
| `CalendarioPersonal` → `calendario_personal` | Estructura de calendario personal dentro de personal, documentación y calendario. Fuente: `prisma/schema.prisma:2549-2573` |
| `SyncLog` → `sync_logs` | Estructura de sync log dentro de personal, documentación y calendario. Fuente: `prisma/schema.prisma:2575-2586` |
| `SaldoVacaciones` → `saldo_vacaciones` | Estructura de saldo vacaciones dentro de personal, documentación y calendario. Fuente: `prisma/schema.prisma:2588-2611` |
| `ConciliacionRemesa` → `conciliaciones_remesas` | Estructura de conciliacion remesa dentro de remesas, fiscalidad e importación bancaria. Fuente: `prisma/schema.prisma:2630-2659` |
| `SubRemesaBanco` → `sub_remesas_banco` | Estructura de sub remesa banco dentro de remesas, fiscalidad e importación bancaria. Fuente: `prisma/schema.prisma:2661-2677` |
| `DevolucionRemesa` → `devoluciones_remesas` | Estructura de devolucion remesa dentro de remesas, fiscalidad e importación bancaria. Fuente: `prisma/schema.prisma:2679-2717` |
| `EntidadFiscal` → `entidades_fiscales` | Estructura de entidad fiscal dentro de remesas, fiscalidad e importación bancaria. Fuente: `prisma/schema.prisma:2730-2773` |
| `DesarrolloHistorial` → `desarrollo_historial` | Estructura de desarrollo historial dentro de remesas, fiscalidad e importación bancaria. Fuente: `prisma/schema.prisma:2779-2791` |
| `ImportacionExtracto` → `importaciones_extracto` | Estructura de importacion extracto dentro de remesas, fiscalidad e importación bancaria. Fuente: `prisma/schema.prisma:2793-2808` |
| `ContratoDraxton` → `contratos_draxton` | Estructura de contrato draxton dentro de contratos, proyectos y operación draxton. Fuente: `prisma/schema.prisma:2810-2850` |
| `ContratoProveedorDraxton` → `contratos_proveedor_draxton` | Estructura de contrato proveedor draxton dentro de contratos, proyectos y operación draxton. Fuente: `prisma/schema.prisma:2852-2882` |
| `PersonalContratoDraxton` → `personal_contratos_draxton` | Estructura de personal contrato draxton dentro de contratos, proyectos y operación draxton. Fuente: `prisma/schema.prisma:2884-2908` |
| `PersonalContratoTarea` → `personal_contrato_tareas` | Estructura de personal contrato tarea dentro de contratos, proyectos y operación draxton. Fuente: `prisma/schema.prisma:2910-2921` |
| `FacturaContratoDraxton` → `facturas_contratos_draxton` | Estructura de factura contrato draxton dentro de contratos, proyectos y operación draxton. Fuente: `prisma/schema.prisma:2923-2944` |
| `ProyectoContratoDraxton` → `proyectos_contratos_draxton` | Estructura de proyecto contrato draxton dentro de contratos, proyectos y operación draxton. Fuente: `prisma/schema.prisma:2946-2989` |
| `ProveedorProyectoDraxton` → `proveedores_proyectos_draxton` | Estructura de proveedor proyecto draxton dentro de contratos, proyectos y operación draxton. Fuente: `prisma/schema.prisma:2991-3009` |
| `PersonalProyectoDraxton` → `personal_proyectos_draxton` | Estructura de personal proyecto draxton dentro de contratos, proyectos y operación draxton. Fuente: `prisma/schema.prisma:3011-3038` |
| `EmpresaGrupoDraxton` → `empresas_grupo_draxton` | Estructura de empresa grupo draxton dentro de contratos, proyectos y operación draxton. Fuente: `prisma/schema.prisma:3040-3057` |
| `GuardiaConfig` → `guardia_config` | Estructura de guardia config dentro de guardias e incidencias. Fuente: `prisma/schema.prisma:3065-3085` |
| `GuardiaTecnico` → `guardia_tecnicos` | Estructura de guardia tecnico dentro de guardias e incidencias. Fuente: `prisma/schema.prisma:3088-3106` |
| `GuardiaTecnicoHistorico` → `guardia_tecnicos_historico` | Estructura de guardia tecnico historico dentro de guardias e incidencias. Fuente: `prisma/schema.prisma:3109-3122` |
| `GuardiaTarifa` → `guardia_tarifas` | Estructura de guardia tarifa dentro de guardias e incidencias. Fuente: `prisma/schema.prisma:3125-3139` |
| `GuardiaTarifaGeneral` → `guardia_tarifas_generales` | Estructura de guardia tarifa general dentro de guardias e incidencias. Fuente: `prisma/schema.prisma:3142-3157` |
| `GuardiaAsignacion` → `guardia_asignaciones` | Estructura de guardia asignacion dentro de guardias e incidencias. Fuente: `prisma/schema.prisma:3160-3177` |
| `GuardiaIncidencia` → `guardia_incidencias` | Estructura de guardia incidencia dentro de guardias e incidencias. Fuente: `prisma/schema.prisma:3180-3228` |
| `PermisoArea` → `permiso_areas` | Estructura de permiso area dentro de identidad y configuración estructural; sin revisar permisos efectivos. Fuente: `prisma/schema.prisma:3234-3248` |
| `PermisoUsuario` → `permiso_usuarios` | Estructura de permiso usuario dentro de identidad y configuración estructural; sin revisar permisos efectivos. Fuente: `prisma/schema.prisma:3250-3268` |
| `PerfilPermisos` → `perfiles_permisos` | Estructura de perfil permisos dentro de identidad y configuración estructural; sin revisar permisos efectivos. Fuente: `prisma/schema.prisma:3270-3281` |
| `AuditoriaPermisosArea4` → `auditoria_permisos_area4` | Estructura de auditoria permisos area4 dentro de identidad y configuración estructural; sin revisar permisos efectivos. Fuente: `prisma/schema.prisma:3285-3302` |
| `ConfiguracionPanelArea4` → `configuracion_panel_area4` | Estructura de configuracion panel area4 dentro de identidad y configuración estructural; sin revisar permisos efectivos. Fuente: `prisma/schema.prisma:3306-3314` |
| `OrganigramaDraxton` → `organigrama_draxton` | Estructura de organigrama draxton dentro de contratos, proyectos y operación draxton. Fuente: `prisma/schema.prisma:3317-3344` |
| `TicketDraxton` → `tickets_draxton` | Estructura de ticket draxton dentro de contratos, proyectos y operación draxton. Fuente: `prisma/schema.prisma:3351-3389` |
| `KpiMensualDraxton` → `kpis_mensuales_draxton` | Estructura de kpi mensual draxton dentro de contratos, proyectos y operación draxton. Fuente: `prisma/schema.prisma:3391-3420` |
| `ImportacionTicketsDraxton` → `importaciones_tickets_draxton` | Estructura de importacion tickets draxton dentro de contratos, proyectos y operación draxton. Fuente: `prisma/schema.prisma:3422-3437` |
| `InformeMensualDraxton` → `informes_mensuales_draxton` | Estructura de informe mensual draxton dentro de contratos, proyectos y operación draxton. Fuente: `prisma/schema.prisma:3439-3457` |
| `ActualizacionPlanificada` → `actualizaciones_planificadas` | Estructura de actualizacion planificada dentro de contratos, proyectos y operación draxton. Fuente: `prisma/schema.prisma:3464-3485` |
| `ActualizacionEjecucion` → `actualizaciones_ejecuciones` | Estructura de actualizacion ejecucion dentro de contratos, proyectos y operación draxton. Fuente: `prisma/schema.prisma:3488-3515` |
| `ActualizacionImputacion` → `actualizaciones_imputaciones` | Estructura de actualizacion imputacion dentro de contratos, proyectos y operación draxton. Fuente: `prisma/schema.prisma:3518-3532` |
| `ActualizacionTarifaConversion` → `actualizaciones_tarifas_conversion` | Estructura de actualizacion tarifa conversion dentro de contratos, proyectos y operación draxton. Fuente: `prisma/schema.prisma:3535-3547` |
| `ExagridProyecto` → `exagrid_proyectos` | Estructura de exagrid proyecto dentro de contratos, proyectos y operación draxton. Fuente: `prisma/schema.prisma:3552-3574` |
| `GastoEmpleado` → `gastos_empleado` | Estructura de gasto empleado dentro de personal, documentación y calendario. Fuente: `prisma/schema.prisma:3577-3599` |
| `HoraExtraEmpleado` → `horas_extra_empleado` | Estructura de hora extra empleado dentro de personal, documentación y calendario. Fuente: `prisma/schema.prisma:3601-3620` |
| `PeticionInterna` → `peticiones_internas` | Estructura de peticion interna dentro de peticiones y administración pública. Fuente: `prisma/schema.prisma:3623-3648` |
| `PeticionMensaje` → `peticiones_mensajes` | Estructura de peticion mensaje dentro de peticiones y administración pública. Fuente: `prisma/schema.prisma:3650-3663` |
| `DocumentoAAPP` → `documentos_aapp` | Estructura de documentoaapp dentro de peticiones y administración pública. Fuente: `prisma/schema.prisma:3665-3692` |
| `ObligacionAAPP` → `obligaciones_aapp` | Estructura de obligacionaapp dentro de peticiones y administración pública. Fuente: `prisma/schema.prisma:3694-3710` |
| `PagoFraccionado` → `pagos_fraccionados` | Estructura de pago fraccionado dentro de peticiones y administración pública. Fuente: `prisma/schema.prisma:3712-3730` |
| `CrmLista` → `crm_listas` | Estructura de crm lista dentro de crm y captación. Fuente: `prisma/schema.prisma:3736-3769` |
| `CrmRegistroHubspot` → `crm_registros_hubspot` | Copia local de objeto HubSpot, propiedades, clasificación y vínculos locales. Fuente: `prisma/schema.prisma:3771-3824` |
| `CrmCaptacionWeb` → `area1_crm_captaciones_web` | Estructura de crm captacion web dentro de crm y captación. Fuente: `prisma/schema.prisma:3827-3848` |
| `CrmEmpresa` → `crm_empresas` | Empresa CRM, identificación fiscal y relaciones con contactos/clientes. Fuente: `prisma/schema.prisma:3852-3892` |
| `CrmEmpresaContacto` → `crm_empresa_contactos` | Estructura de crm empresa contacto dentro de crm y captación. Fuente: `prisma/schema.prisma:3894-3910` |
| `CrmEmpresaCliente` → `crm_empresa_clientes` | Estructura de crm empresa cliente dentro de crm y captación. Fuente: `prisma/schema.prisma:3913-3923` |
| `IspImportacionArea1` → `area1_isp_importaciones` | Recibo y trazabilidad de importación ISP. Fuente: `prisma/schema.prisma:3927-3941` |
| `IspClienteArea1` → `area1_isp_clientes` | Cliente importado del fichero ISP con huella, trazabilidad y vínculos locales. Fuente: `prisma/schema.prisma:3942-3998` |
| `IspContratoArea1` → `area1_isp_contratos` | Contrato importado de ISP con huella y asignación a cliente. Fuente: `prisma/schema.prisma:3999-4037` |
| `IspFacturacionMensualArea1` → `area1_isp_facturacion_mensual` | Importe base por código de cliente, año y mes de la carga ISP. Fuente: `prisma/schema.prisma:4038-4050` |
| `IspVinculoArea1` → `area1_isp_vinculos` | Vínculo entre identidad ISP y objetos del CRM local. Fuente: `prisma/schema.prisma:4051-4069` |
| `CrmPropiedadHubspot` → `crm_propiedades_hubspot` | Estructura de crm propiedad hubspot dentro de crm y captación. Fuente: `prisma/schema.prisma:4070-4094` |
| `CrmListaMiembro` → `crm_lista_miembros` | Estructura de crm lista miembro dentro de crm y captación. Fuente: `prisma/schema.prisma:4096-4112` |
| `CrmPipelineHubspot` → `crm_pipelines_hubspot` | Estructura de crm pipeline hubspot dentro de crm y captación. Fuente: `prisma/schema.prisma:4114-4127` |
| `CrmPipelineEtapaHubspot` → `crm_pipeline_etapas_hubspot` | Estructura de crm pipeline etapa hubspot dentro de crm y captación. Fuente: `prisma/schema.prisma:4129-4148` |
| `CrmNegocioHubspot` → `crm_negocios_hubspot` | Estructura de crm negocio hubspot dentro de crm y captación. Fuente: `prisma/schema.prisma:4150-4179` |
| `CrmNegocioContacto` → `crm_negocio_contactos` | Estructura de crm negocio contacto dentro de crm y captación. Fuente: `prisma/schema.prisma:4181-4194` |
| `CrmActividad` → `crm_actividades` | Estructura de crm actividad dentro de crm y captación. Fuente: `prisma/schema.prisma:4196-4226` |
| `CrmActividadContacto` → `crm_actividad_contactos` | Estructura de crm actividad contacto dentro de crm y captación. Fuente: `prisma/schema.prisma:4228-4238` |
| `CrmActividadNegocio` → `crm_actividad_negocios` | Estructura de crm actividad negocio dentro de crm y captación. Fuente: `prisma/schema.prisma:4240-4250` |
| `CrmTarea` → `crm_tareas` | Estructura de crm tarea dentro de crm y captación. Fuente: `prisma/schema.prisma:4252-4277` |
| `CrmSincronizacionHubspot` → `crm_sincronizaciones_hubspot` | Estructura de crm sincronizacion hubspot dentro de crm y captación. Fuente: `prisma/schema.prisma:4279-4303` |
| `GrupoCosteOperadora` → `grupos_coste_operadora` | Estructura de grupo coste operadora dentro de costes de operadoras y refacturación. Fuente: `prisma/schema.prisma:4306-4316` |
| `FuenteCosteOperadora` → `fuentes_coste_operadora` | Estructura de fuente coste operadora dentro de costes de operadoras y refacturación. Fuente: `prisma/schema.prisma:4318-4343` |
| `DocumentoCosteOperadora` → `documentos_coste_operadora` | Estructura de documento coste operadora dentro de costes de operadoras y refacturación. Fuente: `prisma/schema.prisma:4346-4356` |
| `ArticuloCosteOperadora` → `articulos_coste_operadora` | Estructura de articulo coste operadora dentro de costes de operadoras y refacturación. Fuente: `prisma/schema.prisma:4358-4370` |
| `AuditoriaCosteOperadora` → `auditoria_coste_operadora` | Estructura de auditoria coste operadora dentro de costes de operadoras y refacturación. Fuente: `prisma/schema.prisma:4372-4382` |
| `DocumentoRefacturacionPendiente` → `documentos_refacturacion_pendiente` | Estructura de documento refacturacion pendiente dentro de costes de operadoras y refacturación. Fuente: `prisma/schema.prisma:4385-4408` |
| `ProgramaCertificacion` → `programas_certificacion` | Estructura de programa certificacion dentro de certificaciones. Fuente: `prisma/schema.prisma:4411-4431` |
| `HitoCertificacion` → `hitos_certificacion` | Estructura de hito certificacion dentro de certificaciones. Fuente: `prisma/schema.prisma:4432-4451` |
| `DocumentoCertificacion` → `documentos_certificacion` | Estructura de documento certificacion dentro de certificaciones. Fuente: `prisma/schema.prisma:4452-4469` |
| `CuestionarioSeguridad` → `cuestionarios_seguridad` | Estructura de cuestionario seguridad dentro de certificaciones. Fuente: `prisma/schema.prisma:4470-4484` |
| `AuditoriaCertificacion` → `auditoria_certificacion` | Estructura de auditoria certificacion dentro de certificaciones. Fuente: `prisma/schema.prisma:4485-4496` |
| `EstadoJustificacionMovimientoB4` → `estado_justificacion_movimientos` | Estructura de estado justificacion movimientob4 dentro de conciliación, remesas y modo fácil. Fuente: `prisma/schema.prisma:4563-4575` |
| `DocumentoConciliable` → `documentos_conciliables` | Documento normalizado para justificar movimientos y registrar vínculos. Fuente: `prisma/schema.prisma:4579-4621` |
| `DocumentoPrestamo` → `documentos_prestamo` | Estructura de documento prestamo dentro de conciliación, remesas y modo fácil. Fuente: `prisma/schema.prisma:4625-4638` |
| `TraspasoInterno` → `traspasos_internos` | Estructura de traspaso interno dentro de conciliación, remesas y modo fácil. Fuente: `prisma/schema.prisma:4642-4654` |
| `VinculoMovimientoDocumento` → `vinculos_movimiento_documento` | Relación trazable entre movimiento y documento con importes. Fuente: `prisma/schema.prisma:4658-4687` |
| `OperacionJustificacionB4` → `operaciones_justificacion_b4` | Estructura de operacion justificacionb4 dentro de conciliación, remesas y modo fácil. Fuente: `prisma/schema.prisma:4690-4732` |
| `EventoJustificacionB4` → `eventos_justificacion_b4` | Estructura de evento justificacionb4 dentro de conciliación, remesas y modo fácil. Fuente: `prisma/schema.prisma:4736-4752` |
| `CorteCoberturaManualB3` → `cortes_cobertura_manual_b3` | Estructura de corte cobertura manualb3 dentro de conciliación, remesas y modo fácil. Fuente: `prisma/schema.prisma:4761-4783` |
| `GestionPendienteMovimientoB5` → `gestiones_pendientes_movimiento_b5` | Estructura de gestion pendiente movimientob5 dentro de conciliación, remesas y modo fácil. Fuente: `prisma/schema.prisma:4803-4820` |
| `AuditoriaGestionPendienteB5` → `auditorias_gestiones_pendientes_b5` | Estructura de auditoria gestion pendienteb5 dentro de conciliación, remesas y modo fácil. Fuente: `prisma/schema.prisma:4824-4843` |
| `TarjetaFinancieraB5` → `tarjetas_financieras_b5` | Estructura de tarjeta financierab5 dentro de conciliación, remesas y modo fácil. Fuente: `prisma/schema.prisma:4845-4853` |
| `AdjuntoPendienteB5` → `adjuntos_pendientes_b5` | Estructura de adjunto pendienteb5 dentro de conciliación, remesas y modo fácil. Fuente: `prisma/schema.prisma:4862-4896` |
| `AsignacionDevolucionRemesaB6` → `asignaciones_devolucion_remesa_b6` | Estructura de asignacion devolucion remesab6 dentro de conciliación, remesas y modo fácil. Fuente: `prisma/schema.prisma:4908-4933` |
| `AuditoriaRemesaB6` → `auditoria_remesa_b6` | Estructura de auditoria remesab6 dentro de conciliación, remesas y modo fácil. Fuente: `prisma/schema.prisma:4935-4961` |
| `IdentidadFacturaISPEventoB7` → `identidad_factura_isp_eventos_b7` | Estructura de identidad facturaisp eventob7 dentro de conciliación, remesas y modo fácil. Fuente: `prisma/schema.prisma:4964-4977` |
| `CentroCosteFinanzas` → `centros_coste_finanzas` | Estructura de centro coste finanzas dentro de conciliación, remesas y modo fácil. Fuente: `prisma/schema.prisma:4980-4998` |
| `AuditoriaCentroCosteFinanzasB8` → `auditorias_centros_coste_finanzas_b8` | Estructura de auditoria centro coste finanzasb8 dentro de conciliación, remesas y modo fácil. Fuente: `prisma/schema.prisma:5002-5024` |
| `ReciboEleccionCentroB8` → `recibos_eleccion_centro_b8` | Estructura de recibo eleccion centrob8 dentro de conciliación, remesas y modo fácil. Fuente: `prisma/schema.prisma:5029-5047` |
| `FinanceSyncJobP2` → `finance_sync_jobs_p2` | Trabajo durable: fase, inventario, checkpoints, lease, contadores y errores. Fuente: `prisma/schema.prisma:5107-5145` |
| `FinanceSyncItemP2` → `finance_sync_items_p2` | Elemento inventariado, huella, estado y resultado por trabajo. Fuente: `prisma/schema.prisma:5147-5175` |
| `FinanceSyncRequestP2` → `finance_sync_requests_p2` | Petición e idempotencia de solicitud de sincronización. Fuente: `prisma/schema.prisma:5180-5195` |
| `FinanceSyncDailyReceiptP2` → `finance_sync_daily_receipts_p2` | Recibo persistente de solicitud de sincronización; calendario de ejecución no revisado. Fuente: `prisma/schema.prisma:5199-5211` |
| `LegadoConciliacionB4` → `legado_conciliacion_b4` | Estructura de legado conciliacionb4 dentro de conciliación, remesas y modo fácil. Fuente: `prisma/schema.prisma:5217-5238` |
| `ReversionLegadoB4` → `reversiones_legado_b4` | Estructura de reversion legadob4 dentro de conciliación, remesas y modo fácil. Fuente: `prisma/schema.prisma:5240-5248` |
| `ReglaModoFacil` → `reglas_modo_facil` | Estructura de regla modo facil dentro de conciliación, remesas y modo fácil. Fuente: `prisma/schema.prisma:5257-5287` |
| `ReciboModoFacil` → `recibos_modo_facil` | Estructura de recibo modo facil dentro de conciliación, remesas y modo fácil. Fuente: `prisma/schema.prisma:5291-5306` |
| `AuditoriaReglaModoFacil` → `auditorias_reglas_modo_facil` | Estructura de auditoria regla modo facil dentro de conciliación, remesas y modo fácil. Fuente: `prisma/schema.prisma:5309-5325` |
| `EvidenciaCosteTelefonoStage` → `evidencias_coste_telefono_stage` | Estructura de evidencia coste telefono stage dentro de conciliación, remesas y modo fácil. Fuente: `prisma/schema.prisma:5329-5350` |
| `PerfilAccesoModoFacil` → `perfiles_acceso_modo_facil` | Estructura de perfil acceso modo facil dentro de conciliación, remesas y modo fácil. Fuente: `prisma/schema.prisma:5352-5366` |
| `PoliticaAutoModoFacil` → `politicas_auto_modo_facil` | Estructura de politica auto modo facil dentro de conciliación, remesas y modo fácil. Fuente: `prisma/schema.prisma:5369-5388` |
| `AtestacionCuentaAutoModoFacil` → `atestaciones_cuenta_auto_modo_facil` | Estructura de atestacion cuenta auto modo facil dentro de conciliación, remesas y modo fácil. Fuente: `prisma/schema.prisma:5391-5408` |
| `TerceroBancoAutoModoFacil` → `terceros_banco_auto_modo_facil` | Estructura de tercero banco auto modo facil dentro de conciliación, remesas y modo fácil. Fuente: `prisma/schema.prisma:5411-5427` |
| `ReciboAutoModoFacil` → `recibos_auto_modo_facil` | Estructura de recibo auto modo facil dentro de conciliación, remesas y modo fácil. Fuente: `prisma/schema.prisma:5430-5451` |
| `PataReciboAutoModoFacil` → `patas_recibo_auto_modo_facil` | Estructura de pata recibo auto modo facil dentro de conciliación, remesas y modo fácil. Fuente: `prisma/schema.prisma:5454-5467` |
| `ReversionAutoModoFacil` → `reversiones_auto_modo_facil` | Estructura de reversion auto modo facil dentro de conciliación, remesas y modo fácil. Fuente: `prisma/schema.prisma:5470-5482` |
| `PataReversionAutoModoFacil` → `patas_reversion_auto_modo_facil` | Estructura de pata reversion auto modo facil dentro de conciliación, remesas y modo fácil. Fuente: `prisma/schema.prisma:5485-5495` |
| `FalloAutoModoFacil` → `fallos_auto_modo_facil` | Estructura de fallo auto modo facil dentro de conciliación, remesas y modo fácil. Fuente: `prisma/schema.prisma:5498-5511` |
| `DecisionTerceroModoFacil` → `decisiones_tercero_modo_facil` | Estructura de decision tercero modo facil dentro de conciliación, remesas y modo fácil. Fuente: `prisma/schema.prisma:5542-5563` |
| `RepartoCosteCliente` → `repartos_coste_cliente` | Estructura de reparto coste cliente dentro de rentabilidad y costes. Fuente: `prisma/schema.prisma:5566-5589` |
| `RepartoCosteClienteContrato` → `repartos_coste_cliente_contratos` | Estructura de reparto coste cliente contrato dentro de rentabilidad y costes. Fuente: `prisma/schema.prisma:5592-5604` |
| `RepartoCosteClienteLinea` → `repartos_coste_cliente_lineas` | Estructura de reparto coste cliente linea dentro de rentabilidad y costes. Fuente: `prisma/schema.prisma:5607-5619` |
| `AuditoriaRepartoCosteCliente` → `auditorias_reparto_coste_cliente` | Estructura de auditoria reparto coste cliente dentro de conciliación, remesas y modo fácil. Fuente: `prisma/schema.prisma:5622-5632` |
| `EjecucionAutoModoFacil` → `ejecuciones_auto_modo_facil` | Estructura de ejecucion auto modo facil dentro de conciliación, remesas y modo fácil. Fuente: `prisma/schema.prisma:5635-5649` |
| `LoteTerceroModoFacil` → `lotes_tercero_modo_facil` | Estructura de lote tercero modo facil dentro de conciliación, remesas y modo fácil. Fuente: `prisma/schema.prisma:5652-5665` |
| `PataLoteTerceroModoFacil` → `patas_lote_tercero_modo_facil` | Estructura de pata lote tercero modo facil dentro de conciliación, remesas y modo fácil. Fuente: `prisma/schema.prisma:5666-5678` |
| `ReversionLoteTerceroModoFacil` → `reversiones_lote_tercero_modo_facil` | Estructura de reversion lote tercero modo facil dentro de conciliación, remesas y modo fácil. Fuente: `prisma/schema.prisma:5679-5692` |
| `PataReversionLoteTerceroModoFacil` → `patas_reversion_lote_tercero_modo_facil` | Estructura de pata reversion lote tercero modo facil dentro de conciliación, remesas y modo fácil. Fuente: `prisma/schema.prisma:5693-5703` |
| `AsistenteConfiguracion` → `asistente_configuracion` | Estructura de asistente configuracion dentro de asistente y privacidad. Fuente: `prisma/schema.prisma:5709-5723` |
| `AsistenteConfigCambio` → `asistente_config_cambios` | Estructura de asistente config cambio dentro de asistente y privacidad. Fuente: `prisma/schema.prisma:5725-5735` |
| `AsistenteDocumento` → `asistente_documentos` | Estructura de asistente documento dentro de asistente y privacidad. Fuente: `prisma/schema.prisma:5737-5758` |
| `AsistenteDocumentoVersion` → `asistente_documento_versiones` | Estructura de asistente documento version dentro de asistente y privacidad. Fuente: `prisma/schema.prisma:5760-5775` |
| `AsistenteFragmento` → `asistente_fragmentos` | Estructura de asistente fragmento dentro de asistente y privacidad. Fuente: `prisma/schema.prisma:5777-5800` |
| `AsistenteConversacion` → `asistente_conversaciones` | Estructura de asistente conversacion dentro de asistente y privacidad. Fuente: `prisma/schema.prisma:5802-5821` |
| `AsistenteMensaje` → `asistente_mensajes` | Estructura de asistente mensaje dentro de asistente y privacidad. Fuente: `prisma/schema.prisma:5823-5840` |
| `AsistenteValoracion` → `asistente_valoraciones` | Estructura de asistente valoracion dentro de asistente y privacidad. Fuente: `prisma/schema.prisma:5842-5852` |
| `AsistenteLead` → `asistente_leads` | Estructura de asistente lead dentro de asistente y privacidad. Fuente: `prisma/schema.prisma:5854-5882` |
| `AsistenteEscalado` → `asistente_escalados` | Estructura de asistente escalado dentro de asistente y privacidad. Fuente: `prisma/schema.prisma:5884-5901` |
| `AsistenteContactoSeguro` → `asistente_contactos_seguros` | Estructura de asistente contacto seguro dentro de asistente y privacidad. Fuente: `prisma/schema.prisma:5906-5919` |
| `AsistenteGestionPrivacidad` → `asistente_gestion_privacidad` | Estructura de asistente gestion privacidad dentro de asistente y privacidad. Fuente: `prisma/schema.prisma:5922-5933` |
| `AsistenteHueco` → `asistente_huecos` | Estructura de asistente hueco dentro de asistente y privacidad. Fuente: `prisma/schema.prisma:5935-5954` |
| `AsistentePropuestaAprendizaje` → `asistente_propuestas_aprendizaje` | Estructura de asistente propuesta aprendizaje dentro de asistente y privacidad. Fuente: `prisma/schema.prisma:5956-5975` |
| `AsistenteInforme` → `asistente_informes` | Estructura de asistente informe dentro de asistente y privacidad. Fuente: `prisma/schema.prisma:5977-5990` |
| `AsistenteInformePropuesta` → `asistente_informe_propuestas` | Estructura de asistente informe propuesta dentro de asistente y privacidad. Fuente: `prisma/schema.prisma:5992-6009` |
| `AsistenteRateLimit` → `asistente_rate_limit` | Estructura de asistente rate limit dentro de asistente y privacidad. Fuente: `prisma/schema.prisma:6011-6019` |
| `ReciboCobroRemesaB7` → `recibos_cobro_remesa_b7` | Estructura de recibo cobro remesab7 dentro de conciliación, remesas y modo fácil. Fuente: `prisma/schema.prisma:6025-6057` |
| `LineaReciboCobroRemesaB7` → `lineas_recibo_cobro_remesa_b7` | Estructura de linea recibo cobro remesab7 dentro de conciliación, remesas y modo fácil. Fuente: `prisma/schema.prisma:6058-6076` |
| `RentabilidadVersion` → `rentabilidad_versiones` | Versionado durable de entradas y referencias de rentabilidad. Fuente: `prisma/schema.prisma:6080-6099` |
| `RentabilidadLinea` → `rentabilidad_lineas` | Línea vinculada a una versión de rentabilidad. Fuente: `prisma/schema.prisma:6101-6116` |
| `RentabilidadEjecucion` → `rentabilidad_ejecuciones` | Estructura de rentabilidad ejecucion dentro de rentabilidad y costes. Fuente: `prisma/schema.prisma:6118-6127` |
| `RentabilidadSnapshot` → `rentabilidad_snapshots` | Instantánea versionada del informe. Fuente: `prisma/schema.prisma:6129-6140` |
| `Area1CrmPipeline` → `area1_crm_pipelines` | Estructura de area1 crm pipeline dentro de crm y captación. Fuente: `prisma/schema.prisma:6143-6156` |
| `Area1CrmPipelineEtapa` → `area1_crm_pipeline_etapas` | Estructura de area1 crm pipeline etapa dentro de crm y captación. Fuente: `prisma/schema.prisma:6158-6174` |
| `Area1CrmNegocio` → `area1_crm_negocios` | Estructura de area1 crm negocio dentro de crm y captación. Fuente: `prisma/schema.prisma:6176-6206` |
| `Area1CrmNegocioMovimiento` → `area1_crm_negocio_movimientos` | Estructura de area1 crm negocio movimiento dentro de crm y captación. Fuente: `prisma/schema.prisma:6208-6219` |
| `Area1CrmConsentimiento` → `area1_crm_consentimientos` | Estructura de area1 crm consentimiento dentro de crm y captación. Fuente: `prisma/schema.prisma:6222-6240` |
| `Area1CrmFichaIa` → `area1_crm_ficha_ia` | Estructura de area1 crm ficha ia dentro de crm y captación. Fuente: `prisma/schema.prisma:6243-6254` |
| `RentabilidadInvoiceGrant` → `rentabilidad_invoice_grants` | Estructura de rentabilidad invoice grant dentro de rentabilidad y costes. Fuente: `prisma/schema.prisma:6257-6269` |
| `RentabilidadInvoiceRequirement` → `rentabilidad_invoice_requirements` | Estructura de rentabilidad invoice requirement dentro de rentabilidad y costes. Fuente: `prisma/schema.prisma:6270-6284` |
| `RentabilidadInvoiceReceipt` → `rentabilidad_invoice_receipts` | Estructura de rentabilidad invoice receipt dentro de rentabilidad y costes. Fuente: `prisma/schema.prisma:6285-6310` |
| `RentabilidadInvoicePeriod` → `rentabilidad_invoice_periods` | Estructura de rentabilidad invoice period dentro de rentabilidad y costes. Fuente: `prisma/schema.prisma:6311-6333` |
| `RentabilidadInvoiceAudit` → `rentabilidad_invoice_audit` | Estructura de rentabilidad invoice audit dentro de rentabilidad y costes. Fuente: `prisma/schema.prisma:6334-6344` |


### Tablas adicionales solo SQL

| Tabla | Propósito y fuente |
|---|---|
| `area1_crm_facturacion_libro` | Copia local del libro de facturación vinculada a CRM. Fuente: `prisma/migrations/20261217_230000_area1_crm_facturacion_libro/migration.sql:3` |
| `area2_subida_auditoria` | Persistencia de area2 subida auditoria, según su definición SQL. Fuente: `prisma/migrations/20261126_area2_subida_precios/migration.sql:31` |
| `area2_subida_escenarios` | Persistencia de area2 subida escenarios, según su definición SQL. Fuente: `prisma/migrations/20261126_area2_subida_precios/migration.sql:3` |
| `area2_subida_tipo_cliente` | Persistencia de area2 subida tipo cliente, según su definición SQL. Fuente: `prisma/migrations/20261126_area2_subida_precios/migration.sql:22` |
| `area3_conciliar_projection_changes` | Cambios incrementales de la proyección de trabajo. Fuente: `prisma/migrations/20261030_area3_conciliar_work_projection/migration.sql:5` |
| `area3_conciliar_recovery_intents` | Intenciones durables de recuperación de recibos de conciliación. Fuente: `prisma/migrations/20261031_area3_conciliar_receipt_recovery/migration.sql:5` |
| `area3_imp_auditoria` | Persistencia de area3 imp auditoria, según su definición SQL. Fuente: `prisma/migrations/20261128_area3_impuestos_presupuesto/migration.sql:19` |
| `area3_imp_presentados` | Persistencia de area3 imp presentados, según su definición SQL. Fuente: `prisma/migrations/20261128_area3_impuestos_presupuesto/migration.sql:3` |
| `area3_movimientos_altas_auditoria` | Persistencia de area3 movimientos altas auditoria, según su definición SQL. Fuente: `prisma/migrations/20261204_area3_movimientos_altas_auditoria/migration.sql:4` |
| `area3_movimientos_duplicados_auditoria` | Persistencia de area3 movimientos duplicados auditoria, según su definición SQL. Fuente: `prisma/migrations/20261203_area3_movimientos_duplicado_de/migration.sql:16` |
| `area3_pre_auditoria` | Persistencia de area3 pre auditoria, según su definición SQL. Fuente: `prisma/migrations/20261128_area3_impuestos_presupuesto/migration.sql:70` |
| `area3_pre_lineas` | Persistencia de area3 pre lineas, según su definición SQL. Fuente: `prisma/migrations/20261128_area3_impuestos_presupuesto/migration.sql:50` |
| `area3_pre_versiones` | Persistencia de area3 pre versiones, según su definición SQL. Fuente: `prisma/migrations/20261128_area3_impuestos_presupuesto/migration.sql:30` |
| `area5_avisos` | Persistencia de area5 avisos, según su definición SQL. Fuente: `prisma/migrations/20261127_area5_gastos_nominas/migration.sql:82` |
| `area5_cierres` | Persistencia de area5 cierres, según su definición SQL. Fuente: `prisma/migrations/20261127_area5_gastos_nominas/migration.sql:6` |
| `area5_gasto_adjuntos` | Persistencia de area5 gasto adjuntos, según su definición SQL. Fuente: `prisma/migrations/20261127_area5_gastos_nominas/migration.sql:58` |
| `area5_gasto_eventos` | Persistencia de area5 gasto eventos, según su definición SQL. Fuente: `prisma/migrations/20261127_area5_gastos_nominas/migration.sql:71` |
| `area5_gastos` | Persistencia de area5 gastos, según su definición SQL. Fuente: `prisma/migrations/20261127_area5_gastos_nominas/migration.sql:21` |
| `area5_nomina_conceptos` | Persistencia de area5 nomina conceptos, según su definición SQL. Fuente: `prisma/migrations/20261127_area5_gastos_nominas/migration.sql:94` |
| `area5_nomina_importaciones` | Persistencia de area5 nomina importaciones, según su definición SQL. Fuente: `prisma/migrations/20261217_area5_nomina_importaciones/migration.sql:3` |
| `area9_sis_auditoria` | Persistencia de area9 sis auditoria, según su definición SQL. Fuente: `prisma/migrations/20261127_area9_sistemas_servicios/migration.sql:81` |
| `area9_sis_costes_manuales` | Persistencia de area9 sis costes manuales, según su definición SQL. Fuente: `prisma/migrations/20261127_area9_sistemas_servicios/migration.sql:45` |
| `area9_sis_incidencias` | Persistencia de area9 sis incidencias, según su definición SQL. Fuente: `prisma/migrations/20261127_area9_sistemas_servicios/migration.sql:68` |
| `area9_sis_reglas_coste` | Persistencia de area9 sis reglas coste, según su definición SQL. Fuente: `prisma/migrations/20261127_area9_sistemas_servicios/migration.sql:31` |
| `area9_sis_servicios` | Persistencia de area9 sis servicios, según su definición SQL. Fuente: `prisma/migrations/20261127_area9_sistemas_servicios/migration.sql:4` |
| `area9_sis_tasas` | Persistencia de area9 sis tasas, según su definición SQL. Fuente: `prisma/migrations/20261127_area9_sistemas_servicios/migration.sql:61` |
| `auditorias_soporte_interes_confirming_draxton` | Persistencia de auditorias soporte interes confirming draxton, según su definición SQL. Fuente: `prisma/migrations/20261026_confirming_documented_interest_support/migration.sql:48` |
| `conciliar_proyecciones` | Proyección backend de trabajo de conciliación. Fuente: `prisma/migrations/20261026_conciliar_backend_projection/migration.sql:8` |
| `confirming_adjuntos_documentales` | Adjuntos documentales privados de confirming; SQL manual fuera de migraciones automáticas. Fuente: `prisma/manual/20261218_confirming_attachment.sql:13` |
| `declaraciones_titularidad_modo_facil` | Persistencia de declaraciones titularidad modo facil, según su definición SQL. Fuente: `prisma/migrations/20261025_titularidad_declarada/migration.sql:3` |
| `draxton_actuaciones_eventos` | Persistencia de draxton actuaciones eventos, según su definición SQL. Fuente: `prisma/migrations/20261202_143000_area3_draxton_actuaciones/migration.sql:8`<br>`prisma/migrations/20261203_120000_area3_draxton_actuaciones_production/migration.sql:9` |
| `estado_proyeccion_conciliar` | Estado y versión de la proyección de conciliación. Fuente: `prisma/migrations/20261026_conciliar_backend_projection/migration.sql:91` |
| `impersonation_control_command_receipts` | Recibos de comandos; solo estructura. Fuente: `prisma/migrations/20261024_impersonation_ledger/migration.sql:75` |
| `impersonation_event_log` | Eventos de auditoría; solo estructura. Fuente: `prisma/migrations/20261024_impersonation_ledger/migration.sql:44` |
| `impersonation_session_ends` | Fin de sesiones registradas; solo estructura. Fuente: `prisma/migrations/20261024_impersonation_ledger/migration.sql:32` |
| `impersonation_sessions` | Sesiones registradas; solo inventario estructural, fuera de revisión de permisos. Fuente: `prisma/migrations/20261024_impersonation_ledger/migration.sql:14` |
| `lineas_soporte_interes_confirming_draxton` | Persistencia de lineas soporte interes confirming draxton, según su definición SQL. Fuente: `prisma/migrations/20261026_confirming_documented_interest_support/migration.sql:35` |
| `lotes_soporte_interes_confirming_draxton` | Persistencia de lotes soporte interes confirming draxton, según su definición SQL. Fuente: `prisma/migrations/20261026_confirming_documented_interest_support/migration.sql:12` |
| `modo_facil_generaciones_cobro` | Persistencia de modo facil generaciones cobro, según su definición SQL. Fuente: `prisma/migrations/20261024_zzz_modo_facil_cobros/migration.sql:5` |
| `modo_facil_propuestas_cobro` | Persistencia de modo facil propuestas cobro, según su definición SQL. Fuente: `prisma/migrations/20261024_zzz_modo_facil_cobros/migration.sql:12` |
| `operaciones_conciliar` | Operaciones transaccionales de conciliación. Fuente: `prisma/migrations/20261026_conciliar_backend_projection/migration.sql:43` |
| `patas_operacion_conciliar` | Patas o líneas de una operación de conciliación. Fuente: `prisma/migrations/20261026_conciliar_backend_projection/migration.sql:63` |
| `rentabilidad_derived.publication_jobs` | Cola durable de trabajos de publicación derivada, en esquema propio. Fuente: `prisma/migrations/20261215_081500_area3_pr25_derived_jobs/migration.sql:13` |
| `rentabilidad_get_revisions` | Persistencia de rentabilidad get revisions, según su definición SQL. Fuente: `prisma/migrations/20261205_143000_area3_rentabilidad_fast_summary/migration.sql:9` |
| `rentabilidad_instalaciones_versiones` | Persistencia de rentabilidad instalaciones versiones, según su definición SQL. Fuente: `prisma/migrations/20261206_113400_area3_instalaciones_versiones/migration.sql:20` |
| `rentabilidad_invoice_annulment_audit` | Auditoría de la operación documental de anulación. Fuente: `prisma/migrations/20261217_220000_invoice_annulment_staging/migration.sql:77` |
| `rentabilidad_invoice_annulments` | Cadena documental de anulaciones de factura. Fuente: `prisma/migrations/20261217_220000_invoice_annulment_staging/migration.sql:28` |
| `rentabilidad_pr25_panel_context` | Persistencia de rentabilidad pr25 panel context, según su definición SQL. Fuente: `prisma/migrations/20261210_221400_pr25_panel_context_staging/migration.sql:8` |
| `rentabilidad_public_detail_reports` | Persistencia de rentabilidad public detail reports, según su definición SQL. Fuente: `prisma/migrations/20261206_160000_area3_rentabilidad_detail_cache/migration.sql:23` |
| `rentabilidad_public_month_summaries` | Persistencia de rentabilidad public month summaries, según su definición SQL. Fuente: `prisma/migrations/20261205_143000_area3_rentabilidad_fast_summary/migration.sql:28` |
| `rentabilidad_publicaciones_analiticas` | Persistencia de rentabilidad publicaciones analiticas, según su definición SQL. Fuente: `prisma/migrations/20261203_121000_area3_rentabilidad_publicacion_production/migration.sql:9` |
| `rentabilidad_reconciliation_events` | Persistencia de rentabilidad reconciliation events, según su definición SQL. Fuente: `prisma/migrations/20261209_190000_area3_reconciliation_staging/migration.sql:8` |
| `rentabilidad_red_componentes_versiones` | Persistencia de rentabilidad red componentes versiones, según su definición SQL. Fuente: `prisma/migrations/20261208_184000_area3_red_componentes_versiones/migration.sql:13` |
| `rentabilidad_runtime_presentations` | Persistencia de rentabilidad runtime presentations, según su definición SQL. Fuente: `prisma/migrations/20261214_124000_pr25_runtime_presentation_staging/migration.sql:7` |
| `rentabilidad_runtime_selection_events` | Eventos append-only de selección de runtime. Fuente: `prisma/migrations/20261217_140000_runtime_selection_staging/migration.sql:19` |
| `rentabilidad_runtime_selection_manifests` | Manifiestos append-only de selección de runtime. Fuente: `prisma/migrations/20261217_140000_runtime_selection_staging/migration.sql:11` |
| `rentabilidad_versiones_privadas` | Persistencia de rentabilidad versiones privadas, según su definición SQL. Fuente: `prisma/migrations/20261202_121300_area3_imputaciones_privadas/migration.sql:10`<br>`prisma/migrations/20261203_122000_area3_imputaciones_production/migration.sql:9` |


### Enums del esquema

| Enum | Referencia |
|---|---|
| `RolAdmin` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `TipoCliente` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `SegmentoCrm` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `TipoClienteCategoria` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `AccionHistorial` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `TipoNotificacion` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `PaymentGateway` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `PaymentStatus` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `ReconciliationStatus` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `Periodicidad` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `EstadoLead` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `PrioridadLead` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `EstadoCuestionario` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `MetodoPagoRecurrente` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `EstadoAlta` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `TipoDocumento` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `EstadoLeadPartner` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `TipoSolucion` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `EstadoLeadSolucion` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `EstadoMigracionAdamo` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `PrioridadMigracion` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `TipoComunicado` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `EstadoComunicado` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `DestinatariosComunicado` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `EstadoFactura` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `CalidadFacturaRecibida` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `NaturalezaDocumentoFinanciero` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `TipoSoporteFinanciero` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `EstadoSoporteConfirmingDraxton` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `BancoLiquidacionConfirming` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `TipoDocumentoLiquidacionConfirming` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `EstadoEvidenciaLiquidacionConfirming` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `RolDocumentoLiquidacionConfirming` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `ProcedenciaDocumentoLiquidacionConfirming` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `EstadoSoporteLiquidacionConfirming` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `AccionAuditoriaLiquidacionConfirming` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `AccionAuditoriaSoporteConfirmingDraxton` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `AccionAuditoriaClasificacionConfirmingDraxton` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `ProcedenciaFechaFactura` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `TipoGasto` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `EstadoGasto` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `MetodoPagoGasto` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `EstadoCompraMaterial` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `EstadoFacturaEmitida` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `EstadoEmpleado` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `EstadoProyecto` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `TipoEvento` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `EstadoEvento` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `EstadoConciliacion` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `EstadoDevolucion` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `TipoEntidadFiscal` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `EstadoJustificacionMovimiento` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `MotivoNoRequiere` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `TipoDocumentoConciliable` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `TipoLineaVinculo` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `MotivoDiferencia` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `EstadoOperacionB4` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `AccionEventoJustificacionB4` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `MotivoCorteCoberturaB3` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `EstadoGestionPendienteB5` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `AccionAuditoriaGestionPendienteB5` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `EstadoAdjuntoPendienteB5` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `EstadoAsignacionDevolucionRemesaB6` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `AccionAuditoriaRemesaB6` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `FinanceSyncSourceP2` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `FinanceSyncTriggerP2` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `FinanceSyncJobStatusP2` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `FinanceSyncJobPhaseP2` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `FinanceSyncItemTypeP2` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `FinanceSyncItemStatusP2` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `FinanceSyncOutcomeP2` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `FinanceSyncRequestKindP2` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `FinanceSyncReceiptResultP2` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `ModoReglaModoFacil` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `EstadoDecisionTerceroModoFacil` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `TipoTerceroModoFacil` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `OrigenTerceroModoFacil` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |
| `EstadoReciboCobroRemesaB7` | `prisma/schema.prisma` · buscar bloque `enum` por nombre. |


### Catálogo de migraciones, SQL manual y retorno

| Archivo | Tipo y primera operación identificada |
|---|---|
| `prisma/manual/20261218_confirming_attachment.sql` | SQL manual · `CREATE TABLE public.confirming_adjuntos_documentales` L13 |
| `prisma/manual/20261218_confirming_pdf_detail.sql` | SQL manual · Sin cabecera DDL reconocida en la extracción; otras operaciones en el archivo. |
| `prisma/migrations/20260708_add_sub_remesas_banco/migration.sql` | Migración de avance · `CREATE TABLE "sub_remesas_banco"` L3; otras operaciones en el archivo. |
| `prisma/migrations/20260813_add_visor_role/migration.sql` | Migración de avance · `ALTER TYPE "RolAdmin"` L2; otras operaciones en el archivo. |
| `prisma/migrations/20260929_add_crm_activity_metadata/migration.sql` | Migración de avance · `ALTER TABLE "crm_actividades"` L4 |
| `prisma/migrations/20260930_add_cliente_web_email_index/migration.sql` | Migración de avance · `CREATE INDEX "clientes_web_email_idx"` L3 |
| `prisma/migrations/20260930_add_crm_companies/migration.sql` | Migración de avance · `CREATE TABLE "crm_empresas"` L2; otras operaciones en el archivo. |
| `prisma/migrations/20260930_add_outlook_user_connections/migration.sql` | Migración de avance · `CREATE TABLE "outlook_conexiones"` L3; otras operaciones en el archivo. |
| `prisma/migrations/20261005_add_employee_private_documents/migration.sql` | Migración de avance · `CREATE TABLE "empleado_documentos"` L2; otras operaciones en el archivo. |
| `prisma/migrations/20261005_add_payroll_documents/migration.sql` | Migración de avance · `CREATE TABLE "nomina_documentos"` L2; otras operaciones en el archivo. |
| `prisma/migrations/20261005_add_payroll_settlement_breakdown/migration.sql` | Migración de avance · `ALTER TABLE "nominas"` L2 |
| `prisma/migrations/20261006_add_employee_payroll_seniority/migration.sql` | Migración de avance · `ALTER TABLE "empleados"` L2 |
| `prisma/migrations/20261006_add_payroll_nonsalary_expenses/migration.sql` | Migración de avance · `ALTER TABLE "nominas"` L3 |
| `prisma/migrations/20261008_add_invoice_cost_comments/migration.sql` | Migración de avance · `CREATE TABLE "comentarios_facturas_recibidas"` L2; otras operaciones en el archivo. |
| `prisma/migrations/20261008_add_sale_service_components/migration.sql` | Migración de avance · `CREATE TABLE "componentes_venta_servicio"` L2; otras operaciones en el archivo. |
| `prisma/migrations/20261008_add_sale_supplier_references/migration.sql` | Migración de avance · `CREATE TABLE "proveedores_venta_referencia"` L2; otras operaciones en el archivo. |
| `prisma/migrations/20261008_add_sales_profitability/migration.sql` | Migración de avance · `CREATE TABLE "vinculaciones_personal_facturas"` L2; otras operaciones en el archivo. |
| `prisma/migrations/20261009_add_operator_costs/migration.sql` | Migración de avance · `CREATE TABLE "grupos_coste_operadora"` L2; otras operaciones en el archivo. |
| `prisma/migrations/20261009_pending_refactoring/guards.sql` | Guard / rollback / SQL auxiliar · `ALTER TABLE documentos_refacturacion_pendiente` L2 |
| `prisma/migrations/20261009_pending_refactoring/migration.sql` | Migración de avance · `CREATE TABLE "documentos_refacturacion_pendiente"` L2; otras operaciones en el archivo. |
| `prisma/migrations/20261016_add_certification_workspace/guards.sql` | Guard / rollback / SQL auxiliar · `ALTER TABLE programas_certificacion` L2; otras operaciones en el archivo. |
| `prisma/migrations/20261016_add_certification_workspace/migration.sql` | Migración de avance · `CREATE TABLE "programas_certificacion"` L2; otras operaciones en el archivo. |
| `prisma/migrations/20261022_b1_onedrive_inventory/migration.sql` | Migración de avance · `ALTER TABLE "facturas_recibidas"` L2; otras operaciones en el archivo. |
| `prisma/migrations/20261022_b2_invoice_quality/migration.sql` | Migración de avance · `CREATE TYPE "CalidadFacturaRecibida"` L3; otras operaciones en el archivo. |
| `prisma/migrations/20261022_b3_bank_extract_cutoff/migration.sql` | Migración de avance · `ALTER TABLE "cuentas_bancarias"` L3 |
| `prisma/migrations/20261022_b4_document_reconciliation/guards.sql` | Guard / rollback / SQL auxiliar · `ALTER TABLE "estado_justificacion_movimientos"` L20; otras operaciones en el archivo. |
| `prisma/migrations/20261022_b4_document_reconciliation/migration.sql` | Migración de avance · `CREATE TYPE "EstadoJustificacionMovimiento"` L2; otras operaciones en el archivo. |
| `prisma/migrations/20261022_b5_pending_inbox/migration.sql` | Migración de avance · `CREATE TYPE "EstadoGestionPendienteB5"` L2; otras operaciones en el archivo. |
| `prisma/migrations/20261022_b6_explicit_remittances/guards.sql` | Guard / rollback / SQL auxiliar · `ALTER TABLE "auditoria_remesa_b6"` L18; otras operaciones en el archivo. |
| `prisma/migrations/20261022_b6_explicit_remittances/migration.sql` | Migración de avance · `CREATE TYPE "EstadoAsignacionDevolucionRemesaB6"` L2; otras operaciones en el archivo. |
| `prisma/migrations/20261022_b7_invoice_identity_audit/guards.sql` | Guard / rollback / SQL auxiliar · `CREATE TRIGGER b7_identity_event_insert` L22; otras operaciones en el archivo. |
| `prisma/migrations/20261022_b7_invoice_identity_audit/migration.sql` | Migración de avance · `CREATE TABLE "identidad_factura_isp_eventos_b7"` L2; otras operaciones en el archivo. |
| `prisma/migrations/20261022_b8_cost_centers/guards.sql` | Guard / rollback / SQL auxiliar · `ALTER TABLE centros_coste_finanzas` L5; otras operaciones en el archivo. |
| `prisma/migrations/20261022_b8_cost_centers/migration.sql` | Migración de avance · `ALTER TABLE "vinculos_movimiento_documento"` L2; otras operaciones en el archivo. |
| `prisma/migrations/20261022_c9_confirming_draxton_support/migration.sql` | Migración de avance · `CREATE TYPE "NaturalezaDocumentoFinanciero"` L2; otras operaciones en el archivo. |
| `prisma/migrations/20261022_p2_durable_finance_sync/guards.sql` | Guard / rollback / SQL auxiliar · Sin cabecera DDL reconocida en la extracción; otras operaciones en el archivo. |
| `prisma/migrations/20261022_p2_durable_finance_sync/migration.sql` | Migración de avance · `CREATE TYPE "FinanceSyncSourceP2"` L2; otras operaciones en el archivo. |
| `prisma/migrations/20261023_b3_manual_cutoffs/migration.sql` | Migración de avance · `CREATE TYPE "MotivoCorteCoberturaB3"` L4; otras operaciones en el archivo. |
| `prisma/migrations/20261023_b4_historical_recovery/migration.sql` | Migración de avance · `CREATE TABLE "legado_conciliacion_b4"` L2; otras operaciones en el archivo. |
| `prisma/migrations/20261024_customer_cost_allocation/migration.sql` | Migración de avance · `CREATE TABLE "repartos_coste_cliente"` L7; otras operaciones en el archivo. |
| `prisma/migrations/20261024_easy_access_profiles/migration.sql` | Migración de avance · `CREATE TABLE perfiles_acceso_modo_facil` L1; otras operaciones en el archivo. |
| `prisma/migrations/20261024_easy_counterparty_steps/migration.sql` | Migración de avance · `CREATE TYPE "EstadoDecisionTerceroModoFacil"` L14; otras operaciones en el archivo. |
| `prisma/migrations/20261024_easy_counterparty_uuid_guard/migration.sql` | Migración de avance · Sin cabecera DDL reconocida en la extracción; otras operaciones en el archivo. |
| `prisma/migrations/20261024_easy_restricted_automation/migration.sql` | Migración de avance · `CREATE TABLE "politicas_auto_modo_facil"` L6; otras operaciones en el archivo. |
| `prisma/migrations/20261024_impersonation_ledger/migration.sql` | Migración de avance · `CREATE TABLE impersonation_sessions` L14; otras operaciones en el archivo. |
| `prisma/migrations/20261024_modo_facil_proposal_rules/migration.sql` | Migración de avance · `CREATE TYPE "ModoReglaModoFacil"` L5; otras operaciones en el archivo. |
| `prisma/migrations/20261024_phone_single_service_evidence/migration.sql` | Migración de avance · `CREATE TABLE "evidencias_coste_telefono_stage"` L3; otras operaciones en el archivo. |
| `prisma/migrations/20261024_zz_easy_counterparty_bulk/migration.sql` | Migración de avance · `CREATE TABLE "lotes_tercero_modo_facil"` L14; otras operaciones en el archivo. |
| `prisma/migrations/20261024_zzz_modo_facil_cobros/migration.sql` | Migración de avance · `CREATE TABLE "modo_facil_generaciones_cobro"` L5; otras operaciones en el archivo. |
| `prisma/migrations/20261025_asistente_fases25/migration.sql` | Migración de avance · `CREATE TABLE "asistente_contactos_seguros"` L2; otras operaciones en el archivo. |
| `prisma/migrations/20261025_asistente_ia/migration.sql` | Migración de avance · `CREATE TABLE asistente_configuracion` L1; otras operaciones en el archivo. |
| `prisma/migrations/20261025_titularidad_declarada/migration.sql` | Migración de avance · `CREATE TABLE declaraciones_titularidad_modo_facil` L3; otras operaciones en el archivo. |
| `prisma/migrations/20261026_conciliar_backend_projection/migration.sql` | Migración de avance · `CREATE TYPE "AccionOperacionConciliar"` L5; otras operaciones en el archivo. |
| `prisma/migrations/20261026_confirming_documented_interest_support/migration.sql` | Migración de avance · `CREATE TYPE "EstadoSoporteInteresConfirmingDraxton"` L9; otras operaciones en el archivo. |
| `prisma/migrations/20261027_b7_remittance_payment_receipts/migration.sql` | Migración de avance · `CREATE TYPE "EstadoReciboCobroRemesaB7"` L12; otras operaciones en el archivo. |
| `prisma/migrations/20261027_bank_account_documented_correction/migration.sql` | Migración de avance · `CREATE TABLE auditorias_correccion_cuenta_bancaria` L9; otras operaciones en el archivo. |
| `prisma/migrations/20261027_c11_confirming_liquidation_documental/migration.sql` | Migración de avance · `ALTER TYPE "MotivoDiferencia"` L34; otras operaciones en el archivo. |
| `prisma/migrations/20261030_area3_conciliar_work_projection/migration.sql` | Migración de avance · `ALTER TABLE conciliar_proyecciones` L3; otras operaciones en el archivo. |
| `prisma/migrations/20261031_area3_conciliar_receipt_recovery/migration.sql` | Migración de avance · `CREATE TABLE "area3_conciliar_recovery_intents"` L5; otras operaciones en el archivo. |
| `prisma/migrations/20261102_120000_area4_permisos_auditoria/down.sql` | Guard / rollback / SQL auxiliar · `DROP TRIGGER "area4_auditoria_permisos_no_truncate"` L3; otras operaciones en el archivo. |
| `prisma/migrations/20261102_120000_area4_permisos_auditoria/migration.sql` | Migración de avance · `ALTER TABLE "permiso_usuarios"` L4; otras operaciones en el archivo. |
| `prisma/migrations/20261102_area1_captacion_web/migration.sql` | Migración de avance · `ALTER TABLE "leads_migracion_web"` L5; otras operaciones en el archivo. |
| `prisma/migrations/20261106_area3_isp_incremental_diagnostics/migration.sql` | Migración de avance · `ALTER TABLE "finance_sync_jobs_p2"` L2; otras operaciones en el archivo. |
| `prisma/migrations/20261124_area3_rentabilidad/migration.sql` | Migración de avance · `CREATE TABLE rentabilidad_versiones` L9; otras operaciones en el archivo. |
| `prisma/migrations/20261125_area1_isp_carga/migration.sql` | Migración de avance · `CREATE TABLE "area1_isp_importaciones"` L7; otras operaciones en el archivo. |
| `prisma/migrations/20261126_area1_crm_pipelines/migration.sql` | Migración de avance · `CREATE TABLE "area1_crm_pipelines"` L4; otras operaciones en el archivo. |
| `prisma/migrations/20261126_area2_subida_precios/down.sql` | Guard / rollback / SQL auxiliar · `DROP TABLE area2_subida_auditoria` L2; otras operaciones en el archivo. |
| `prisma/migrations/20261126_area2_subida_precios/migration.sql` | Migración de avance · `CREATE TABLE area2_subida_escenarios` L3; otras operaciones en el archivo. |
| `prisma/migrations/20261127_area5_gastos_nominas/down.sql` | Guard / rollback / SQL auxiliar · `DROP TABLE area5_nomina_conceptos` L2; otras operaciones en el archivo. |
| `prisma/migrations/20261127_area5_gastos_nominas/migration.sql` | Migración de avance · `CREATE TABLE area5_cierres` L6; otras operaciones en el archivo. |
| `prisma/migrations/20261127_area9_sistemas_servicios/down.sql` | Guard / rollback / SQL auxiliar · `DROP TABLE area9_sis_auditoria` L2; otras operaciones en el archivo. |
| `prisma/migrations/20261127_area9_sistemas_servicios/migration.sql` | Migración de avance · `CREATE TABLE area9_sis_servicios` L4; otras operaciones en el archivo. |
| `prisma/migrations/20261128_area3_impuestos_presupuesto/down.sql` | Guard / rollback / SQL auxiliar · `DROP TABLE area3_pre_auditoria` L2; otras operaciones en el archivo. |
| `prisma/migrations/20261128_area3_impuestos_presupuesto/migration.sql` | Migración de avance · `CREATE TABLE area3_imp_presentados` L3; otras operaciones en el archivo. |
| `prisma/migrations/20261129_area9_sistemas_ajustes/datos_ajustes.sql` | Guard / rollback / SQL auxiliar · Sin cabecera DDL reconocida en la extracción; otras operaciones en el archivo. |
| `prisma/migrations/20261129_area9_sistemas_ajustes/down.sql` | Guard / rollback / SQL auxiliar · `ALTER TABLE area9_sis_servicios` L4; otras operaciones en el archivo. |
| `prisma/migrations/20261129_area9_sistemas_ajustes/migration.sql` | Migración de avance · `ALTER TABLE area9_sis_servicios` L5; otras operaciones en el archivo. |
| `prisma/migrations/20261130_area1_crm_consentimientos/down.sql` | Guard / rollback / SQL auxiliar · `DROP TABLE "area1_crm_consentimientos"` L2 |
| `prisma/migrations/20261130_area1_crm_consentimientos/migration.sql` | Migración de avance · `CREATE TABLE "area1_crm_consentimientos"` L4; otras operaciones en el archivo. |
| `prisma/migrations/20261201_area1_crm_ficha_ia/down.sql` | Guard / rollback / SQL auxiliar · `DROP TABLE "area1_crm_ficha_ia"` L2 |
| `prisma/migrations/20261201_area1_crm_ficha_ia/migration.sql` | Migración de avance · `CREATE TABLE "area1_crm_ficha_ia"` L2; otras operaciones en el archivo. |
| `prisma/migrations/20261202_121300_area3_imputaciones_privadas/migration.sql` | Migración de avance · `CREATE TABLE rentabilidad_versiones_privadas` L10; otras operaciones en el archivo. |
| `prisma/migrations/20261202_143000_area3_draxton_actuaciones/migration.sql` | Migración de avance · `CREATE TABLE draxton_actuaciones_eventos` L8; otras operaciones en el archivo. |
| `prisma/migrations/20261202_area3_easy_auto_ventana_20261125/down.sql` | Guard / rollback / SQL auxiliar · `ALTER TABLE "politicas_auto_modo_facil"` L10; otras operaciones en el archivo. |
| `prisma/migrations/20261202_area3_easy_auto_ventana_20261125/migration.sql` | Migración de avance · `ALTER TABLE "politicas_auto_modo_facil"` L17; otras operaciones en el archivo. |
| `prisma/migrations/20261203_120000_area3_draxton_actuaciones_production/migration.sql` | Migración de avance · `CREATE TABLE public.draxton_actuaciones_eventos` L9; otras operaciones en el archivo. |
| `prisma/migrations/20261203_121000_area3_rentabilidad_publicacion_production/migration.sql` | Migración de avance · `CREATE TABLE public.rentabilidad_publicaciones_analiticas` L9; otras operaciones en el archivo. |
| `prisma/migrations/20261203_122000_area3_imputaciones_production/migration.sql` | Migración de avance · `CREATE TABLE public.rentabilidad_versiones_privadas` L9; otras operaciones en el archivo. |
| `prisma/migrations/20261203_area3_movimientos_duplicado_de/down.sql` | Guard / rollback / SQL auxiliar · `DROP TRIGGER area3_mov_dup_aud_solo_insertar` L4; otras operaciones en el archivo. |
| `prisma/migrations/20261203_area3_movimientos_duplicado_de/migration.sql` | Migración de avance · `ALTER TABLE "movimientos_bancarios"` L6; otras operaciones en el archivo. |
| `prisma/migrations/20261204_area3_movimientos_altas_auditoria/down.sql` | Guard / rollback / SQL auxiliar · `DROP TRIGGER area3_mov_altas_aud_solo_insertar` L2; otras operaciones en el archivo. |
| `prisma/migrations/20261204_area3_movimientos_altas_auditoria/migration.sql` | Migración de avance · `CREATE TABLE "area3_movimientos_altas_auditoria"` L4; otras operaciones en el archivo. |
| `prisma/migrations/20261205_143000_area3_rentabilidad_fast_summary/migration.sql` | Migración de avance · `CREATE TABLE rentabilidad_get_revisions` L9; otras operaciones en el archivo. |
| `prisma/migrations/20261205_area3_cobertura_sin_movimientos/down.sql` | Guard / rollback / SQL auxiliar · `ALTER TABLE "cortes_cobertura_manual_b3"` L12 |
| `prisma/migrations/20261205_area3_cobertura_sin_movimientos/migration.sql` | Migración de avance · `ALTER TABLE "cortes_cobertura_manual_b3"` L3 |
| `prisma/migrations/20261206_113400_area3_instalaciones_versiones/migration.sql` | Migración de avance · `CREATE TABLE public.rentabilidad_instalaciones_versiones` L20; otras operaciones en el archivo. |
| `prisma/migrations/20261206_113401_area3_instalaciones_cache_dependency/migration.sql` | Migración de avance · `CREATE TRIGGER rentabilidad_production_fast_revision` L62; otras operaciones en el archivo. |
| `prisma/migrations/20261206_160000_area3_rentabilidad_detail_cache/down.sql` | Guard / rollback / SQL auxiliar · `DROP TABLE public.rentabilidad_public_detail_reports` L14; otras operaciones en el archivo. |
| `prisma/migrations/20261206_160000_area3_rentabilidad_detail_cache/migration.sql` | Migración de avance · `CREATE TABLE public.rentabilidad_public_detail_reports` L23; otras operaciones en el archivo. |
| `prisma/migrations/20261206_area1_crm_actividades_empresa/down.sql` | Guard / rollback / SQL auxiliar · `DROP INDEX "crm_actividades_empresa_fecha_idx"` L11; otras operaciones en el archivo. |
| `prisma/migrations/20261206_area1_crm_actividades_empresa/migration.sql` | Migración de avance · `ALTER TABLE "crm_actividades"` L4; otras operaciones en el archivo. |
| `prisma/migrations/20261208_184000_area3_red_componentes_versiones/migration.sql` | Migración de avance · `CREATE TABLE public.rentabilidad_red_componentes_versiones` L13; otras operaciones en el archivo. |
| `prisma/migrations/20261209_190000_area3_reconciliation_staging/migration.sql` | Migración de avance · `CREATE TABLE public.rentabilidad_reconciliation_events` L8; otras operaciones en el archivo. |
| `prisma/migrations/20261210_221400_pr25_panel_context_staging/migration.sql` | Migración de avance · `CREATE TABLE public.rentabilidad_pr25_panel_context` L8; otras operaciones en el archivo. |
| `prisma/migrations/20261210_221400_pr25_panel_context_staging/rollback.sql` | Guard / rollback / SQL auxiliar · `DROP TABLE public.rentabilidad_pr25_panel_context` L7; otras operaciones en el archivo. |
| `prisma/migrations/20261210_222800_pr25_shared_destinations_staging/migration.sql` | Migración de avance · `CREATE FUNCTION public.rentabilidad_reconciliation_shared_valid` L11 |
| `prisma/migrations/20261210_222800_pr25_shared_destinations_staging/rollback.sql` | Guard / rollback / SQL auxiliar · `DROP FUNCTION public.rentabilidad_reconciliation_shared_valid` L21 |
| `prisma/migrations/20261214_124000_pr25_runtime_presentation_staging/migration.sql` | Migración de avance · `CREATE TABLE public.rentabilidad_runtime_presentations` L7; otras operaciones en el archivo. |
| `prisma/migrations/20261214_124000_pr25_runtime_presentation_staging/rollback.sql` | Guard / rollback / SQL auxiliar · `DROP TABLE public.rentabilidad_runtime_presentations` L7; otras operaciones en el archivo. |
| `prisma/migrations/20261215_081500_area3_pr25_derived_jobs/migration.sql` | Migración de avance · Restricción/concesión de privilegio L12; otras operaciones en el archivo. |
| `prisma/migrations/20261217_130000_rentabilidad_invoice_intake_staging/down.sql` | Guard / rollback / SQL auxiliar · `DROP TABLE public.rentabilidad_invoice_audit` L12; otras operaciones en el archivo. |
| `prisma/migrations/20261217_130000_rentabilidad_invoice_intake_staging/migration.sql` | Migración de avance · `CREATE TABLE public.rentabilidad_invoice_grants` L16; otras operaciones en el archivo. |
| `prisma/migrations/20261217_140000_runtime_selection_staging/down.sql` | Guard / rollback / SQL auxiliar · `DROP TABLE public.rentabilidad_runtime_selection_events` L11; otras operaciones en el archivo. |
| `prisma/migrations/20261217_140000_runtime_selection_staging/migration.sql` | Migración de avance · `CREATE TABLE public.rentabilidad_runtime_selection_manifests` L11; otras operaciones en el archivo. |
| `prisma/migrations/20261217_220000_invoice_annulment_staging/migration.sql` | Migración de avance · `ALTER TABLE public.rentabilidad_invoice_receipts` L19; otras operaciones en el archivo. |
| `prisma/migrations/20261217_220000_invoice_annulment_staging/rollback.sql` | Guard / rollback / SQL auxiliar · `DROP INDEX public.rentabilidad_invoice_receipts_unique_pdf` L17; otras operaciones en el archivo. |
| `prisma/migrations/20261217_230000_area1_crm_facturacion_libro/migration.sql` | Migración de avance · `CREATE TABLE area1_crm_facturacion_libro` L3; otras operaciones en el archivo. |
| `prisma/migrations/20261217_area5_nomina_importaciones/migration.sql` | Migración de avance · `CREATE TABLE area5_nomina_importaciones` L3 |
| `prisma/production-releases/20261024_easy_finance/20261024prodscope_customer_cost_allocation.sql` | Copia de publicación · `CREATE TABLE "repartos_coste_cliente"` L20; otras operaciones en el archivo. |
| `prisma/production-releases/20261024_easy_finance/20261024prodscope_easy_access_profiles.sql` | Copia de publicación · `CREATE TABLE perfiles_acceso_modo_facil` L14; otras operaciones en el archivo. |
| `prisma/production-releases/20261024_easy_finance/20261024prodscope_easy_counterparty_steps.sql` | Copia de publicación · `CREATE TYPE "EstadoDecisionTerceroModoFacil"` L27; otras operaciones en el archivo. |
| `prisma/production-releases/20261024_easy_finance/20261024prodscope_easy_counterparty_uuid_guard.sql` | Copia de publicación · Sin cabecera DDL reconocida en la extracción; otras operaciones en el archivo. |
| `prisma/production-releases/20261024_easy_finance/20261024prodscope_easy_restricted_automation.sql` | Copia de publicación · `CREATE TABLE "politicas_auto_modo_facil"` L19; otras operaciones en el archivo. |
| `prisma/production-releases/20261024_easy_finance/20261024prodscope_modo_facil_proposal_rules.sql` | Copia de publicación · `CREATE TYPE "ModoReglaModoFacil"` L18; otras operaciones en el archivo. |
| `prisma/production-releases/20261024_easy_finance/20261024prodscope_zz_easy_counterparty_bulk.sql` | Copia de publicación · `CREATE TABLE "lotes_tercero_modo_facil"` L27; otras operaciones en el archivo. |
| `prisma/production-releases/20261024_impersonation/20261024prodscope_impersonation_ledger.sql` | Copia de publicación · `CREATE TABLE impersonation_sessions` L27; otras operaciones en el archivo. |
| `prisma/production/20261028-conciliar/01-20261026_conciliar_backend_projection.sql` | Copia de publicación · `CREATE TYPE "AccionOperacionConciliar"` L8; otras operaciones en el archivo. |
| `prisma/production/20261028-conciliar/02-20261026_confirming_documented_interest_support.sql` | Copia de publicación · `CREATE TYPE "EstadoSoporteInteresConfirmingDraxton"` L12; otras operaciones en el archivo. |
| `prisma/production/20261028-conciliar/03-20261027_bank_account_documented_correction.sql` | Copia de publicación · `CREATE TABLE auditorias_correccion_cuenta_bancaria` L12; otras operaciones en el archivo. |
| `prisma/production/20261028-conciliar/04-20261027_b7_remittance_payment_receipts.sql` | Copia de publicación · `CREATE TYPE "EstadoReciboCobroRemesaB7"` L15; otras operaciones en el archivo. |
| `prisma/production/20261028-conciliar/05-20261027_c11_confirming_liquidation_documental.sql` | Copia de publicación · `ALTER TYPE "MotivoDiferencia"` L37; otras operaciones en el archivo. |


## 10.4. Crons, workflows e invocadores

Los horarios de `vercel.json` son UTC y sus Cron Jobs llaman por GET al deployment de producción. Preview no recibe ese cron nativo. Al corte, Vercel los documenta como función legacy y recomienda migración futura a Schedules; M7 no migra ni activa nada. Últimas ejecuciones reales: por confirmar. [15] [17]


### Siete crons declarados

| Ruta y calendario | Efectos, límites y guardas |
|---|---|
| `/api/cron/abandoned-carts` — `*/10 * * * *` · Cada diez minutos. | Selecciona pedidos `PENDING`/`PROCESSING`, creados hace más de treinta minutos y sin aviso previo. Invoca el envío de aviso de carrito y la integración comercial. Después marca `abandonedNotifiedAt` y cambia el estado a `ABANDONED`. Hasta cincuenta pedidos por invocación. El handler compara Bearer únicamente cuando existe `CRON_SECRET`; la ausencia del secreto no provoca rechazo en esta guarda local. No consta lease o reclamación previa en el handler. Fuente: `vercel.json:12–15`; `app/api/cron/abandoned-carts/route.ts:9–58`. |
| `/api/cron/recordatorio-wizard` — `0 9,15,21 * * *` · 09:00, 15:00 y 21:00 UTC; invierno 10:00, 16:00 y 22:00; verano 11:00, 17:00 y 23:00. | Recuerda completar el cuestionario a leads del formulario rápido, con antigüedad entre cuarenta y ocho horas y siete días, sector ausente, estado `NUEVO` y sin recordatorio. Envía por Brevo; marca el aviso solo si el envío devuelve éxito. También prepara y envía un resumen comercial cuando hubo envíos. Hasta veinte leads por ejecución. Bearer condicional a la existencia de `CRON_SECRET`. El comentario «cada 6 horas» no coincide con la configuración: son tres horas diarias y hay un salto nocturno de doce horas. Fuente: `vercel.json:16–19`; `app/api/cron/recordatorio-wizard/route.ts:24–58,104–148`. |
| `/api/cron/keep-supabase-alive` — `0 8 */3 * *` · 08:00 UTC; invierno 09:00; verano 10:00. Días del mes 1, 4, 7, 10, 13, 16, 19, 22, 25, 28 y, cuando existe, 31. | Hace un `HEAD` a un objeto público de Supabase Storage y devuelve timestamp y estado HTTP remoto. No realiza una consulta SQL. El handler no recibe ni valida Bearer. Devuelve `success:true` ante una respuesta HTTP, aunque no comprueba que sea 2xx. `*/3` es un paso dentro del día del mes, no una garantía de separación uniforme de setenta y dos horas al cambiar de mes. La prevención real de suspensión del servicio está por confirmar. Fuente: `vercel.json:20–23`; `app/api/cron/keep-supabase-alive/route.ts:3–24`. |
| `/api/cron/finance-sync-worker` — `*/5 * * * *` · Cada cinco minutos. | Consume trabajos financieros persistentes P2. Reclama y procesa inventario/elementos de OneDrive o ISP dentro de un presupuesto; conserva checkpoints entre invocaciones. Puede dedicar un turno al worker derivado de publicación analítica, reutilizando este cron, sin crear otro calendario. Si importó elementos, solicita refresco de la proyección Conciliar. `CRON_SECRET` obligatorio, comparación temporalmente segura; runtime P2 habilitado, producción, actor de sistema activo `SUPER_ADMIN` y permisos vivos de ambas fuentes. `maxDuration` de trescientos segundos; presupuesto de doscientos veinte segundos, ochenta elementos ordinarios, quinientos ISP y dieciséis páginas de inventario. Bloqueado por guardas de solo lectura. Fuente: `vercel.json:24–27`; `app/api/cron/finance-sync-worker/route.ts:1–5`; `lib/finanzas/sync-jobs/assembly.ts:488–540,81–96`; `lib/finanzas/sync-jobs/api-guards.ts:33–38`; `docs/finanzas-sincronizacion-segundo-plano-20261022.md:5–22`. |
| `/api/cron/finance-sync-daily` — `0 1 * * *` · 01:00 UTC; invierno 02:00; verano 03:00. | Encola el trabajo diario por fecha UTC. No ejecuta por sí mismo toda la importación; devuelve aceptación HTTP 202. Los recibos diarios y los trabajos activos evitan crear trabajo concurrente de la misma fuente, según el runbook P2. Bearer obligatorio y mismas guardas P2/actor/permisos que el worker. `maxDuration` de trescientos segundos. Las rutas cron siguen bloqueadas en modo staging. Fuente: `vercel.json:28–31`; `app/api/cron/finance-sync-daily/route.ts:1–5`; `lib/finanzas/sync-jobs/assembly.ts:543–562`; `lib/finanzas/sync-jobs/runtime.ts:11–26`; runbook P2:9,15–22. |
| `/api/cron/asistente-informe` — `0 6,7 * * *` · Dos invocaciones UTC, 06:00 y 07:00. Solo una coincide con las 08:xx de Madrid: 06:00 UTC en verano y 07:00 UTC en invierno. | Genera los informes procedentes diario, semanal y mensual. Los guarda en el panel; no envía correos. Un advisory lock transaccional y la unicidad por tipo/fecha local evitan duplicados. `ASSISTANT_CRON_ENABLED`, modo extractivo, runtime de producción de Node/Vercel, exclusión de sandbox y despliegue financiero de solo lectura, hora local autorizada y Bearer obligatorio. Si falla alguna guarda, devuelve 404. El interruptor público del widget no habilita este proceso. Fuente: `vercel.json:32–35`; `app/api/cron/asistente-informe/route.ts:9–22`; `lib/asistente/cron.ts:3–33`; `lib/asistente/informes.ts:313–336`; `docs/asistente/publicacion-extractiva-20261026.md:23–27`. |
| `/api/cron/rentabilidad-daily` — `0 3 * * *` · 03:00 UTC; invierno 04:00; verano 05:00. Esta expresión **no** conserva las 04:00 locales todo el año. | El handler analítico sincroniza fuentes aprobadas, propone costes externos como estimación, reconstruye mes actual y anterior y, el día 5 de Madrid, genera un cierre versionado del mes anterior. No confirma contabilidad. Tiene una rama de diagnóstico explícita distinta del diario. `RENTABILIDAD_ENABLED`, configuración de base aislada, runtime no productivo, Bearer con `RENTABILIDAD_STAGING_CRON_SECRET` y actor de sistema válido. `maxDuration` de trescientos segundos. El store vuelve a comprobar identidad SQL y actor activo. El handler del árbol staging es incompatible con una ejecución útil en Vercel Production; el runbook prevé el invocador externo de staging. Fuente: `vercel.json:36–39`; `app/api/cron/rentabilidad-daily/route.ts:19–29,30–81`; `lib/rentabilidad/store.ts:16–33`; `lib/rentabilidad/automation.ts:7–14,100–115`; `docs/rentabilidad-operacion-staging.md:25–33`. |


### Programación externa y scripts relacionados

| Ejecutor | Calendario y frontera |
|---|---|
| `scripts/run-rentabilidad-staging-daily.cjs` | El runbook declara una ScheduleTask de Manus con cron de **seis campos** `0 0 4 * * *`, zona `Europe/Madrid`: 04:00 locales todos los días. Cliente HTTP finito para `/api/cron/rentabilidad-daily` de staging. Exige `RENTABILIDAD_SCHEDULER_TARGET` y `RENTABILIDAD_STAGING_CRON_SECRET`; no sigue redirecciones; timeout de trescientos treinta segundos. Comprueba estado HTTP, MIME, tamaño y estructura de respuesta. Registra contadores/códigos seguros, sin errores arbitrarios ni secretos. Código de salida 2 si ISP está bloqueado/incompleto; 1 ante fallo del cliente. Sin reintento automático ni avisos externos. **Implementado en staging.** El runbook documenta una tarea activa; registro, UID, estado actual y última ejecución real están **por confirmar**. `docs/rentabilidad-operacion-staging.md:25–33`; script:4–8,55–79,88–122; `lib/rentabilidad/status.ts:6–31`. |
| `scripts/asistente/ejecutar-informes.ts` | Sin calendario configurado en los dos workflows o en `vercel.json`. CLI preparada para un host autorizado. Una ejecución de informes; admite staging y ensayo local explícito, no destino producción. Valida modo/destino antes de importar Prisma y desconecta al terminar. Es potencialmente mutante: genera informes. **Implementado en staging; programación efectiva por confirmar.** Script:4–12,26–59. No inferir un scheduler activo por existir esta CLI. |
| `scripts/run-easy-auto-staging.ts` | **No registra cron**, callback ni programador. Runner finito. Dry run por defecto; aplicar exige doble opt-in, entorno aislado y archivos privados. No es una tarea mensual ni una alternativa segura para ejecución automática sin autorización. **Implementado en staging, no programado por esta fuente.** Script:1–17,57–86. |
| `scripts/ejecutar-conciliacion.ts` | Sin referencia en los siete crons ni en los dos workflows examinados. Script legacy que instancia Prisma y realiza clasificación y confirmaciones automáticas; no equivale al flujo humano de Conciliar. Su `main()` se ejecuta al lanzar el archivo. **Fuente de riesgo operativo, no calendario acreditado.** Script:1–7,92–160,222–229. Propietario, retirada o cualquier invocador externo: **por confirmar**. No usar como instrucción de cierre mensual. |
| `scripts/sincronizar-facturas-onedrive.ts` y `scripts/sincronizar-ocr-masivo.ts` | Sus cabeceras contienen referencias a cron, pero no son los destinos de `vercel.json` ni scripts invocados por los workflows actuales. No se ha acreditado ejecutor, calendario o relación vigente con P2. **Por confirmar.** Referencias localizadas en el primero:2–3,129; segundo:2,165. La revisión no atribuye a esas menciones una programación activa. |


### Los dos workflows completos encontrados

| Ejecutor | Calendario y frontera |
|---|---|
| `.github/workflows/areas-publication-gate.yml` | PR hacia `main`, push a `main`, `merge_group` y despacho manual. **No incluye `schedule`.** En CI: check `areas/publicacion`, Node 22, pnpm fijado, instalación sin lifecycle scripts, generación Prisma y batería `test:areas --local-only`. En despacho manual, solo desde `staging`: exige SHA exacto del tip remoto y valida orden, batería, backup y rollback agregados. Concurrencia manual global sin cancelar la ejecución previa. Permiso de contenido de solo lectura. El check local no acredita release; el despacho manual no publica, no hace push ni sustituye el guard local. Fuente: workflow:3–37,40–59,61–125. |
| `.github/workflows/update-historial.yml` | Push a `staging`. **No incluye `main` ni `schedule`.** Recoge hasta diez mensajes del rango del push, con fallback de cinco; instala `pg` y lanza `scripts/update-historial.js`. Proporciona `STAGING_DATABASE_URL` desde GitHub Secrets. El script escribe historial en la base aislada tras verificar el destino. No prueba despliegue ni éxito de la inserción. El comentario del script que menciona staging/main es más amplio que el workflow actual. Fuente: workflow:3–6,12–42; script:3–10,75–105,110–126. |


### Ruta sin cron declarado

`/api/cron/asistente-retencion` requiere opt-in y Bearer, pero solo previsualiza purga. No borra y no tiene calendario en `vercel.json`. No hay cron que cierre gastos, confirme conciliación humana o haga una copia general. Registro del invocador externo de Rentabilidad, UID, propietario, reintentos y última ejecución: por confirmar.

## 10.5. Variables: solo nombres, propósito y origen

Catálogo consolidado de **275 nombres**. Incluye runtime, host, CI, herramientas y ejemplo legacy; no todos deben configurarse. Se corrigieron falsos positivos de comentarios/grep y se añadieron puertas transversales. Solo se incluyen nombres y finalidad, nunca valores. Archivo documental: `docs/manual/.env.example`. [1] [3] [7]


### Configuración de aplicación y puertas

| Nombre | Propósito y punto de consumo |
|---|---|
| `AREA1_CRM_IA_MODEL` | Selector de modelo IA para ficha y borrador M365 del CRM. Fuente: `lib/area1-ficha-cliente.ts:488`; `lib/area1-m365-borrador.ts:136` |
| `AREA1_FICHA_NUEVA_PRODUCCION` | Puerta de la nueva ficha CRM para el entorno denominado production. Fuente: `lib/area1-puertas-produccion.ts:11` |
| `AREA1_IMPORTACIONES_PRODUCCION` | Puerta de cargas ISP Área 1 para ese entorno. Fuente: `proxy.js:727`; `lib/area1-puertas-produccion.ts:21` |
| `AREA1_ISP_MANDA_PRODUCCION` | Puerta de la superficie ISP manda para ese entorno. Fuente: `proxy.js:716` |
| `AREA1_M365_PRODUCCION` | Puerta del conjunto Microsoft 365 en la ficha CRM para el entorno nombrado por el código. Fuente: `lib/area1-m365.ts:24` |
| `AREA1_M365_SOLO_LECTURA` | Puerta de lectura propia de correo/calendario; no amplía scopes ni abre escritores. Fuente: `lib/area1-m365.ts:29` |
| `AREA1_VINCULOS_BLOQUE_PRODUCCION` | Puerta de vínculos por bloque de la carga ISP. Fuente: `proxy.js:738`; `lib/area1-puertas-produccion.ts:28` |
| `AREA4_OWNER_USER_ID` | Identidad del propietario canónico; requiere usuario activo, rol principal y comprobaciones vivas. Fuente: `lib/rentabilidad/detail-cache-store.ts:43`; `lib/rentabilidad/durable-runtime-read.ts:74`; `lib/rentabilidad/fast-summary-production.ts:54` |
| `AREA4_STAGING_PREVIEW_HOST` | Host Preview exacto autorizado para el origen del aplicador de usuarios. Fuente: `lib/area4/users-proposals.ts:110` |
| `AREA4_STAGING_SECTION_ASSIGN` | Opt-in independiente de asignación de secciones en staging aislado. Fuente: `lib/area4/section-assignments.ts:83` |
| `AREA4_STAGING_USER_APPLY` | Opt-in de aplicación de propuestas en staging aislado; intersecta guardas y permisos. Fuente: `lib/area4/users-proposals.ts:100` |
| `AREA5_GESTORIA_EMAIL` | Destino de gestión documental de cierres de personal; sin dirección publicada. Fuente: `app/api/admin/area5-gastos/cierres/route.ts:50` |
| `AREA5_OCR_MODEL` | Selector de modelo OCR de documentos de personal. Fuente: `lib/area5/server.ts:143` |
| `AREA5_REVISORES` | Configuración adicional de revisores de gastos; no amplía la guardia salarial de nóminas ajenas. Fuente: `scripts/test-area4-payroll-access.ts:16` |
| `ASSISTANT_CLIENT_ENABLED` | Puerta del asistente de clientes. Fuente: `lib/asistente/public-flag.ts:34` |
| `ASSISTANT_CONSENT_VERSION` | Versión de consentimiento de captación del asistente. Fuente: `lib/asistente/config.ts:64` |
| `ASSISTANT_CONTACT_ENCRYPTION_KEY` | Material de cifrado de contacto privado del asistente. Fuente: `lib/asistente/contacto-seguro.ts:52` |
| `ASSISTANT_CRON_ENABLED` | Opt-in del informe del asistente; requiere modo, entorno, hora y autenticación. Fuente: `proxy.js:1141` |
| `ASSISTANT_DAILY_REPORT_HOUR` | Hora local que debe coincidir para generar informes del asistente. Fuente: `lib/asistente/informes.ts:62` |
| `ASSISTANT_EMBEDDINGS_API_KEY` | Credencial del servicio de embeddings del asistente. Fuente: `lib/asistente/pii.ts:53` |
| `ASSISTANT_EMBEDDINGS_URL` | Destino del servicio de embeddings del asistente. Fuente: `lib/asistente/pii.ts:49` |
| `ASSISTANT_HASH_SECRET` | Material para hashes de limitación y privacidad del asistente. Fuente: `lib/asistente/rate-limit.ts:4` |
| `ASSISTANT_INTERNAL_HOST_ALLOWLIST` | Allowlist de hosts internos de proveedores del asistente. Fuente: `lib/asistente/network.ts:26` |
| `ASSISTANT_LOCAL_API_KEY` | Credencial del proveedor local del asistente. Fuente: `lib/asistente/provider.ts:50` |
| `ASSISTANT_LOCAL_BASE_URL` | Destino del proveedor local del asistente. Fuente: `lib/asistente/provider.ts:41` |
| `ASSISTANT_LOCAL_MODEL` | Selector de modelo del proveedor local del asistente. Fuente: `lib/asistente/provider.ts:48` |
| `ASSISTANT_MAX_MESSAGE_CHARS` | Límite de longitud de mensajes del asistente. Fuente: `lib/asistente/config.ts:59` |
| `ASSISTANT_MODE` | Selector de modo del asistente. Fuente: `proxy.js:1142`; `lib/asistente/cron.ts:28`; `lib/asistente/public-flag.ts:18` |
| `ASSISTANT_PUBLIC_ENABLED` | Puerta del asistente público. Fuente: `lib/asistente/public-flag.ts:26` |
| `ASSISTANT_PUBLIC_RATE_LIMIT_PER_10M` | Límite de solicitudes del asistente público. Fuente: `lib/asistente/rate-limit.ts:12` |
| `ASSISTANT_RETENTION_CRON_ENABLED` | Opt-in de previsualización de retención; no activa borrado ni calendario. Fuente: `app/api/cron/asistente-retencion/route.ts:21` |
| `ASSISTANT_RETENTION_MONTHS` | Plazo configurado de retención; mecanismo de ejecución no revisado. Fuente: `lib/asistente/config.ts:63` |
| `AZURE_AD_CLIENT_ID` | Identificador de aplicación Entra para NextAuth y conexión delegada Outlook; alias de correo corporativo. Fuente: `lib/auth.ts:36`; `lib/email.ts:48`; `lib/outlook-user-connection.ts:368` |
| `AZURE_AD_CLIENT_SECRET` | Secreto de esa aplicación Entra; consumido solo en servidor. Fuente: `lib/auth.ts:37`; `lib/email.ts:49`; `lib/outlook-user-connection.ts:374` |
| `AZURE_AD_TENANT_ID` | Tenant Entra para NextAuth y Outlook; alias de correo corporativo. Fuente: `lib/auth.ts:38`; `lib/email.ts:47`; `lib/outlook-user-connection.ts:138` |
| `AZURE_CLIENT_ID` | Identificador de aplicación para correo Graph client credentials; alias en Outlook. Fuente: `lib/email.ts:48`; `lib/outlook-user-connection.ts:368` |
| `AZURE_CLIENT_SECRET` | Secreto para correo Graph client credentials; alias en Outlook. Fuente: `lib/email.ts:49`; `lib/outlook-user-connection.ts:374` |
| `AZURE_TENANT_ID` | Tenant para correo Graph client credentials; alias en Outlook. Fuente: `lib/email.ts:47`; `lib/outlook-user-connection.ts:138`; `lib/outlook-user-connection.ts:362` |
| `BREVO_API_KEY` | Credencial del panel Brevo cuando no se selecciona la credencial de staging. Fuente: `lib/brevo-config.ts:16`; `lib/brevo-config.ts:56` |
| `BREVO_API_KEY_STAGING` | Credencial prioritaria en brevoApiKeySource; su mera selección no define el aislamiento. Fuente: `lib/brevo-config.ts:15`; `lib/brevo-config.ts:56` |
| `BREVO_LISTAS_IO_EXTRA` | Amplía por identificadores la allowlist local de listas IO. Fuente: `lib/brevo-listas-io.ts:13` |
| `BREVO_STAGING_SANDBOX` | Selector de aislamiento Brevo; production en Vercel tiene prioridad en el código. Fuente: `lib/brevo-fetch.ts:22` |
| `BREVO_STAGING_TEST_EMAIL` | Destino de pruebas al que se desvía SMTP en modo aislado. Fuente: `lib/brevo-fetch.ts:30` |
| `CRON_SECRET` | Credencial Bearer del cron financiero y asistente; obligatoria en guardas nuevas, condicional en algunas legacy. Fuente: `scripts/test-asistente-aprendizaje-db.ts:18` |
| `DATABASE_URL` | Cadena de conexión PostgreSQL utilizada por Prisma y validada por las guardas financieras. Fuente: `lib/prisma.ts:17`; `prisma/schema.prisma:9`; `lib/finanzas/conciliar-runtime.ts:71` |
| `DRIVE_ID` | Alias de SHAREPOINT_DRIVE_ID; las rutas que aceptan ambos rechazan discrepancias. Fuente: `app/api/admin/finanzas/documentos/comparacion/route.ts:67`; `lib/finanzas/archivo-fuente-controlada.ts:4`; `lib/finanzas/conciliar-preparation-epoch.ts:39` |
| `EMAIL_FROM` | Remitente predeterminado del correo corporativo enviado por Graph. Fuente: `lib/email.ts:41` |
| `FINANCE_AUTOMATIC_LINKS_DISABLED` | Restricción de vinculación automática exigida por el runtime financiero. Fuente: `lib/finanzas/conciliar-runtime.ts:67`; `lib/finanzas/easy-access-core.ts:11`; `lib/finanzas/finance-runtime-safety.ts:21` |
| `FINANCE_BACKGROUND_SYNC_ENABLED` | Puerta del subsistema de sincronización; programación no revisada. Fuente: `proxy.js:487`; `lib/finanzas/sync-jobs/assembly.ts:142`; `lib/finanzas/sync-jobs/assembly.ts:160` |
| `FINANCE_CERTIFICACIONES_DOCUMENTS_WRITE_ENABLED` | Opt-in adicional del escritor documental de certificaciones. Fuente: `lib/certificaciones/documents-selected.ts:32` |
| `FINANCE_CERTIFICACIONES_STAGING_DRIVE_ID` | Pin de biblioteca de pruebas para certificaciones. Fuente: `lib/certificaciones/documents-selected.ts:46` |
| `FINANCE_CERTIFICACIONES_STAGING_FOLDER_ITEM_ID` | Pin de carpeta de pruebas para certificaciones. Fuente: `lib/certificaciones/documents-selected.ts:47` |
| `FINANCE_CERTIFICACIONES_STAGING_PARENT_ITEM_ID` | Pin de carpeta padre de pruebas para certificaciones. Fuente: `lib/certificaciones/documents-selected.ts:48` |
| `FINANCE_CONCILIAR_INLINE_CSS_ENABLED` | Selector de CSS inline de la vista Conciliar. Fuente: `next.config.mjs:19` |
| `FINANCE_CONCILIAR_PRODUCTION_ENABLED` | Opt-in del backend Conciliar para ese entorno. Fuente: `next.config.mjs:18`; `lib/finanzas/conciliar-runtime.ts:68`; `lib/finanzas/easy-access-core.ts:12` |
| `FINANCE_DEPLOYMENT_READ_ONLY` | Puerta de prohibición de escrituras locales usada por servicios financieros y CRM. Fuente: `proxy.js:690`; `proxy.js:1146`; `proxy.js:1185` |
| `FINANCE_DOCUMENTOS_COMPARACION_GRAPH_CLIENT_ID` | Identificador de aplicación para lectura legacy dedicada, separada del destino; sin fallback al conector genérico. Fuente: `lib/finanzas/documentos-production-selected.ts:22` |
| `FINANCE_DOCUMENTOS_COMPARACION_GRAPH_CLIENT_SECRET` | Secreto de aplicación para lectura legacy dedicada, separada del destino; sin fallback al conector genérico. Fuente: `lib/finanzas/documentos-production-selected.ts:22` |
| `FINANCE_DOCUMENTOS_COMPARACION_GRAPH_TENANT_ID` | Tenant para lectura legacy dedicada, separada del destino; sin fallback al conector genérico. Fuente: `lib/finanzas/documentos-production-selected.ts:22` |
| `FINANCE_DOCUMENTOS_COMPARACION_SELECTED_ROOTS` | Configuración estructurada de raíces exactas de lectura documental legacy. Fuente: `lib/finanzas/documentos-production-selected.ts:69` |
| `FINANCE_DOCUMENTOS_GRAPH_CLIENT_ID` | Identificador de aplicación para escritura documental dedicada; sin fallback al conector genérico. Fuente: `lib/finanzas/documentos-production-comparacion.ts:33`; `lib/finanzas/documentos-production-selected.ts:22` |
| `FINANCE_DOCUMENTOS_GRAPH_CLIENT_SECRET` | Secreto de aplicación para escritura documental dedicada; sin fallback al conector genérico. Fuente: `lib/finanzas/documentos-production-selected.ts:22` |
| `FINANCE_DOCUMENTOS_GRAPH_TENANT_ID` | Tenant para escritura documental dedicada; sin fallback al conector genérico. Fuente: `lib/finanzas/documentos-production-selected.ts:22` |
| `FINANCE_DOCUMENTOS_PRODUCTION_ARCHIVED_FOLDER_ITEM_ID` | Pin de carpeta Archivadas del destino documental. Fuente: `lib/finanzas/documentos-panel-runtime.ts:28` |
| `FINANCE_DOCUMENTOS_PRODUCTION_DRIVE_ID` | Pin de biblioteca de destino del panel documental. Fuente: `lib/finanzas/documentos-panel-runtime.ts:25` |
| `FINANCE_DOCUMENTOS_PRODUCTION_ENABLED` | Puerta específica del panel documental para el entorno denominado production. Fuente: `lib/finanzas/documentos-panel-runtime.ts:41`; `lib/finanzas/documentos-panel-runtime.ts:45` |
| `FINANCE_DOCUMENTOS_PRODUCTION_FOLDER_ITEM_ID` | Pin de carpeta raíz de destino documental. Fuente: `lib/finanzas/documentos-panel-runtime.ts:26` |
| `FINANCE_DOCUMENTOS_PRODUCTION_PENDING_FOLDER_ITEM_ID` | Pin de carpeta Pendientes del destino documental. Fuente: `lib/finanzas/documentos-panel-runtime.ts:27` |
| `FINANCE_EASY_PRODUCTION_ENABLED` | Opt-in de modo fácil para ese entorno. Fuente: `lib/finanzas/conciliar-runtime.ts:65`; `lib/finanzas/easy-access-core.ts:9`; `lib/finanzas/prototype-staging.ts:124` |
| `FINANCE_EXTERNAL_ACTIONS_DISABLED` | Puerta de bloqueo de acciones externas; no equivale a un rol DB de solo lectura. Fuente: `proxy.js:1129`; `lib/draxton-actuaciones-store.ts:15`; `lib/rentabilidad/detail-cache-store.ts:31` |
| `FINANCE_ISP_SYNC_ENABLED` | Puerta del proveedor de sincronización ISP, con lectura remota y persistencia local. Fuente: `proxy.js:488`; `lib/finanzas/finance-sync-safety.ts:14`; `lib/finanzas/sync-jobs/assembly.ts:161` |
| `FINANCE_MODEL_PRODUCTION_ENABLED` | Opt-in del modelo financiero para el entorno denominado production por el código. Fuente: `proxy.js:1096`; `lib/finanzas/conciliar-runtime.ts:66`; `lib/finanzas/easy-access-core.ts:10` |
| `FINANCE_ONEDRIVE_SYNC_ENABLED` | Puerta del proveedor de sincronización OneDrive y persistencia local. Fuente: `proxy.js:488`; `lib/finanzas/finance-sync-safety.ts:13`; `lib/finanzas/sync-jobs/assembly.ts:143` |
| `FINANCE_STAGING_ISP_READONLY` | Selecciona el proveedor ISP de ensayo con aplicación local restringida. Fuente: `lib/finanzas/sync-jobs/runtime.ts:62` |
| `FINANCE_STAGING_SANDBOX` | Activa validaciones de aislamiento de la base y rutas financieras de staging. Fuente: `next.config.mjs:17`; `proxy.js:179`; `proxy.js:261` |
| `FINANCE_SYNC_SYSTEM_ACTOR_ID` | Identidad técnica requerida por el ensamblador de sincronización; no se revisan sus permisos. Fuente: `lib/finanzas/sync-jobs/assembly.ts:67` |
| `HRLOG_CLOUD_PC_URL` | Destino del servicio externo de sincronización HRLog. Fuente: `app/api/admin/gastos-extras/route.ts:140`; `app/api/admin/calendario/sync/route.ts:31` |
| `HRLOG_SYNC_SECRET` | Material de control del endpoint local de sincronización HRLog. Fuente: `app/api/admin/calendario/sync/route.ts:6` |
| `HRLOG_SYNC_TRIGGER_SECRET` | Credencial del disparo HTTP al servicio externo HRLog. Fuente: `app/api/admin/gastos-extras/route.ts:141`; `app/api/admin/calendario/sync/route.ts:32` |
| `HUBSPOT_API_KEY` | Credencial Bearer para lecturas HubSpot y rutas de creación/actualización de negocios. Fuente: `lib/hubspot-listas.ts:138`; `app/api/admin/leads-mantenimiento/[id]/hubspot-deal/route.ts:8`; `app/api/admin/leads/[id]/hubspot-deal/route.ts:4` |
| `IMPERSONATION_ALLOWED_ACTOR_IDS` | Compatibilidad de propietario; solo identidad unívoca si no hay configuración explícita. Fuente: `scripts/test-area4-dashboard-margin.ts:158` |
| `IMPERSONATION_PRODUCTION_ENABLED` | Puerta de disponibilidad de Actuar como en el entorno productivo; no concede autoridad. Fuente: `scripts/test-conciliar-live-tx-cache.ts:82` |
| `IMPERSONATION_TRUSTED_PROXY` | Atestación de proxy de confianza para metadatos de IP; no confiar en cabeceras del cliente. Fuente: `lib/impersonation-context.ts:62` |
| `IO_PRODUCTION_READ_ONLY` | Puerta de prohibición de escrituras locales y revalidaciones de operaciones. Fuente: `proxy.js:690`; `lib/crm-empresa-actividad.ts:21`; `lib/crm-isp-import.ts:245` |
| `ISPGESTION_ADVANCED_BASE_URL` | Base opcional del lector avanzado; el código exige igualdad con su destino fijo. Fuente: `lib/area1/isp-advanced-client.ts:135` |
| `ISPGESTION_ADVANCED_PASSWORD` | Secreto de autenticación Basic del lector ISP avanzado. Fuente: `lib/area1/isp-advanced-client.ts:137`; `lib/finanzas/isp-production-diagnostic.ts:110` |
| `ISPGESTION_ADVANCED_STAGING_READ_ENABLED` | Opt-in independiente del lector ISP avanzado en staging. Fuente: `lib/area1/isp-advanced-client.ts:132`; `lib/area1/isp-advanced-probe.ts:18` |
| `ISPGESTION_ADVANCED_USER` | Usuario de autenticación Basic del lector ISP avanzado. Fuente: `lib/area1/isp-advanced-client.ts:137`; `lib/finanzas/isp-production-diagnostic.ts:95`; `lib/finanzas/isp-production-diagnostic.ts:110` |
| `ISPGESTION_API_HASH` | Material secreto de autenticación Basic de la API ISP heredada. Fuente: `app/api/ispgestion-proxy/route.ts:17`; `lib/ispgestion/service.ts:10`; `lib/rentabilidad/isp.ts:23` |
| `ISPGESTION_API_URL` | Base de la API ISP heredada, con validación adicional en el lector de rentabilidad. Fuente: `app/api/ispgestion-proxy/route.ts:15`; `lib/ispgestion/service.ts:8`; `lib/rentabilidad/isp.ts:20` |
| `ISPGESTION_API_USER` | Usuario de autenticación remota ISP heredada. Fuente: `app/api/ispgestion-proxy/route.ts:16`; `lib/ispgestion/service.ts:9`; `lib/rentabilidad/isp.ts:23` |
| `ISPGESTION_CF_ACCESS_CLIENT_ID` | Identificador de credencial Cloudflare Access para el lector ISP avanzado. Fuente: `lib/area1/isp-advanced-client.ts:138`; `lib/area1/isp-advanced-probe.ts:239`; `lib/finanzas/isp-production-diagnostic.ts:111` |
| `ISPGESTION_CF_ACCESS_CLIENT_SECRET` | Secreto de Cloudflare Access para el lector ISP avanzado. Fuente: `lib/area1/isp-advanced-client.ts:138`; `lib/area1/isp-advanced-probe.ts:239`; `lib/finanzas/isp-production-diagnostic.ts:112` |
| `M365_LEGACY_ALTAS_CONTRATO_ENABLED` | Puerta independiente del envío heredado de contrato de alta. Fuente: `lib/m365-legacy-policy.ts:10` |
| `M365_LEGACY_CRM_EXTERNAL_ENABLED` | Puerta independiente de acciones externas heredadas del CRM. Fuente: `lib/m365-legacy-policy.ts:11` |
| `M365_LEGACY_LEADS_EMAIL_ENABLED` | Puerta independiente del correo heredado de leads. Fuente: `lib/m365-legacy-policy.ts:8` |
| `M365_LEGACY_MAGIC_LINK_ENABLED` | Puerta independiente del envío heredado de enlace de autenticación. Fuente: `lib/m365-legacy-policy.ts:12` |
| `M365_LEGACY_MANTENIMIENTO_EMAIL_ENABLED` | Puerta independiente del correo heredado de leads de mantenimiento. Fuente: `lib/m365-legacy-policy.ts:9` |
| `M365_STAGING_CALENDARIO` | Opt-in de creación de calendario propio en pruebas aisladas. Fuente: `lib/area1-m365.ts:71` |
| `M365_STAGING_SANDBOX` | Fuerza el modo aislado del canal M365 de CRM. Fuente: `lib/area1-m365.ts:58` |
| `M365_STAGING_TEST_EMAIL` | Destino corporativo de pruebas para correo e invitados M365 aislados. Fuente: `lib/area1-m365.ts:77` |
| `MICROSOFT_GRAPH_CLIENT_ID` | Identificador de aplicación Graph genérica de documentos/OneDrive. Fuente: `lib/microsoft-graph.ts:35`; `lib/finanzas/microsoft-graph.ts:12`; `lib/finanzas/confirming-attachment-graph.ts:11` |
| `MICROSOFT_GRAPH_CLIENT_SECRET` | Secreto de la aplicación Graph genérica de documentos. Fuente: `lib/microsoft-graph.ts:36`; `lib/finanzas/microsoft-graph.ts:13`; `lib/finanzas/confirming-attachment-graph.ts:11` |
| `MICROSOFT_GRAPH_TENANT_ID` | Tenant de la aplicación Graph genérica de documentos. Fuente: `lib/microsoft-graph.ts:34`; `lib/finanzas/microsoft-graph.ts:11`; `lib/finanzas/confirming-attachment-graph.ts:11` |
| `NEXTAUTH_SECRET` | Material secreto de NextAuth; usado también como respaldo de cifrado/firma local en varios módulos. Fuente: `proxy.js:71`; `proxy.js:266`; `proxy.js:283` |
| `NEXTAUTH_URL` | Origen público de la aplicación para cookies y enlaces de autenticación, correo y pagos. Fuente: `proxy.js:14`; `lib/auth.ts:16`; `lib/impersonation.ts:78` |
| `NEXT_PUBLIC_BASE_URL` | Origen para retornos de checkout en rutas de pago. Fuente: `app/api/checkout/route.js:29`; `app/api/checkout/route.js:30`; `app/api/create-checkout/route.js:29` |
| `NEXT_PUBLIC_FINANCE_CONCILIAR_PRODUCTION_ENABLED` | Indicador público del runtime de Conciliar; sin material secreto. Fuente: `lib/finanzas/conciliar-runtime.ts:69`; `lib/finanzas/easy-access-core.ts:13` |
| `NEXT_PUBLIC_SITE_URL` | Origen de enlaces del correo de migración. Fuente: `app/api/admin/migracion-adamo/enviar-email/route.ts:10` |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | Identificador publicable para Stripe.js en el navegador; no es un secreto servidor. Fuente: `lib/stripe-client.js:8`; `app/api/test-stripe/route.js:6`; `app/api/test-stripe/route.js:8` |
| `OPENAI_API_BASE` | Nombre alternativo de base API en rutas concretas de propuestas/auditorías. Fuente: `app/api/admin/leads-mantenimiento/[id]/propuesta-economica/route.ts:132`; `app/api/admin/leads/[id]/generar-auditoria/route.ts:29` |
| `OPENAI_API_KEY` | Credencial del proveedor IA/OCR para documentos y borradores. Fuente: `app/api/admin/clientes/ggcc/draxton/contratos-proveedor/analizar-pdf/route.ts:5`; `app/api/admin/clientes/ggcc/draxton/contratos/analizar-pdf/route.ts:5`; `app/api/admin/clientes/ggcc/draxton/proyectos-contrato/ocr/route.ts:7` |
| `OPENAI_BASE_URL` | Base alternativa del proveedor compatible con OpenAI en varios módulos. Fuente: `app/api/admin/comunicados/asistente-ia/route.ts:9`; `app/api/admin/crm/contactos/[id]/m365/borrador/route.ts:34`; `app/api/admin/crm/empresas/[id]/resumen-ia/route.ts:39` |
| `OUTLOOK_TOKEN_ENCRYPTION_KEY` | Material para derivar la clave de cifrado AES-256-GCM de tokens y estado Outlook; respaldo en NEXTAUTH_SECRET. Fuente: `lib/outlook-user-connection.ts:380` |
| `OUTLOOK_USER_CALENDAR_ENABLED` | Puerta general de conexión Outlook por usuario, utilizada también para lectura propia. Fuente: `lib/outlook-user-connection.ts:49` |
| `OUTLOOK_USER_CALENDAR_PUBLIC_ORIGIN` | Origen público autorizado para redirect URI y conexión OAuth Outlook. Fuente: `lib/outlook-user-connection.ts:53` |
| `RENTABILIDAD_ENABLED` | Puerta del módulo y lectores de rentabilidad. Fuente: `proxy.js:1150`; `app/admin/rentabilidad/conciliacion/page.tsx:12`; `lib/rentabilidad/auth.ts:12` |
| `RENTABILIDAD_EXPORT_ALLOWED_HOST` | Restricción de host del destino de exportación remoto. Fuente: `lib/rentabilidad/isp.ts:17` |
| `RENTABILIDAD_EXPORT_ENABLED` | Opt-in de lectura de exportación remota de líneas para rentabilidad. Fuente: `lib/rentabilidad/isp.ts:29`; `lib/rentabilidad/isp.ts:100` |
| `RENTABILIDAD_EXPORT_TOKEN` | Credencial de la exportación remota de líneas. Fuente: `lib/rentabilidad/isp.ts:29`; `lib/rentabilidad/isp.ts:101`; `lib/rentabilidad/isp.ts:104` |
| `RENTABILIDAD_EXPORT_URL` | Destino HTTPS explícito del export remoto; sin descubrimiento. Fuente: `lib/rentabilidad/isp.ts:16` |
| `RENTABILIDAD_ISP_ADVANCED_REACCREDITED` | Atestación de configuración para habilitar el lector de contratos ISP de rentabilidad. Fuente: `lib/rentabilidad/isp.ts:21` |
| `RENTABILIDAD_ISP_PROXY_TOKEN` | Credencial del proxy privado de lectura ISP para rentabilidad. Fuente: `lib/rentabilidad/isp.ts:24`; `lib/rentabilidad/isp.ts:54` |
| `RENTABILIDAD_ISP_PROXY_URL` | Destino HTTPS del proxy privado de lectura ISP para rentabilidad. Fuente: `lib/rentabilidad/isp.ts:24`; `lib/rentabilidad/isp.ts:53`; `lib/rentabilidad/isp.ts:54` |
| `RENTABILIDAD_PRODUCTION_READ_ONLY` | Marcador de configuración exigido por lectores del entorno production; no es un rol DB. Fuente: `lib/rentabilidad/detail-cache-store.ts:21`; `lib/rentabilidad/fast-summary-production.ts:33`; `lib/rentabilidad/production-blocks-publication.ts:83` |
| `RENTABILIDAD_SCHEDULER` | Selección/metadato del invocador externo de Rentabilidad; no acredita ejecución. Fuente: `scripts/test-rentabilidad-automation.ts:75` |
| `RENTABILIDAD_SCHEDULE_ID` | Referencia nominal del registro del programador externo; estado real por confirmar. Fuente: `lib/rentabilidad/status.ts:9` |
| `RENTABILIDAD_STAGING_CRON_SECRET` | Credencial dedicada de Bearer para diario de Rentabilidad de staging. Fuente: `scripts/run-rentabilidad-staging-daily.cjs:57` |
| `RENTABILIDAD_STAGING_ONLY` | Restricción de disponibilidad a staging. Fuente: `proxy.js:1151` |
| `RENTABILIDAD_SYNC_APPROVED` | Autorización explícita de sincronización local de rentabilidad. Fuente: `app/api/admin/rentabilidad/sync/route.ts:17`; `lib/rentabilidad/automation.ts:64` |
| `RENTABILIDAD_SYSTEM_ACTOR_ID` | Identidad técnica para registros del módulo; permisos no revisados. Fuente: `lib/rentabilidad/store.ts:538`; `app/api/cron/rentabilidad-daily/route.ts:28` |
| `SHAREPOINT_DRIVE_CONFIRMED` | Atestación documental de biblioteca en el ensamblador del proveedor financiero. Fuente: `lib/finanzas/sync-jobs/assembly.ts:105` |
| `SHAREPOINT_DRIVE_ID` | Identificador de biblioteca documental; nombre histórico principal. Fuente: `lib/microsoft-graph.ts:27`; `app/api/admin/finanzas/clientes/ggcc-draxton/sync-confirmings/route.ts:21`; `app/api/admin/finanzas/documentos/comparacion/route.ts:67` |
| `SHAREPOINT_SITE_ID` | Identificador del sitio SharePoint; se comprueba la asociación del drive a ese sitio. Fuente: `lib/rentabilidad/invoice-annulment-graph.ts:23`; `lib/rentabilidad/invoice-destination.ts:21`; `lib/rentabilidad/invoice-graph.ts:21` |
| `SISTEMAS_GITHUB_TOKEN` | Credencial del conector de estado GitHub; CI no revisada. Fuente: `lib/sistemas/vivo.ts:61` |
| `SISTEMAS_RAILWAY_TOKEN` | Credencial del conector de consulta de estado Railway. Fuente: `lib/sistemas/vivo.ts:83` |
| `SISTEMAS_VERCEL_PROJECT_ID` | Proyecto consultado por el conector de estado Vercel. Fuente: `lib/sistemas/vivo.ts:32` |
| `SISTEMAS_VERCEL_TEAM_ID` | Equipo opcional del conector de estado Vercel. Fuente: `lib/sistemas/vivo.ts:32` |
| `SISTEMAS_VERCEL_TOKEN` | Credencial del conector de estado técnico Vercel; permisos reales no inspeccionados. Fuente: `lib/sistemas/vivo.ts:32` |
| `STRIPE_SECRET_KEY` | Credencial del SDK y rutas servidor de checkout Stripe. Fuente: `lib/stripe.js:4`; `lib/stripe.js:11`; `app/api/checkout-subscription/route.js:6` |
| `TRIPLE_A_CLIENT_ID` | Identificador OAuth del conector Triple-A. Fuente: `lib/payments/triple-a.ts:2` |
| `TRIPLE_A_CLIENT_SECRET` | Secreto OAuth Triple-A y material de verificación HMAC del webhook. Fuente: `lib/payments/triple-a.ts:3` |
| `TRIPLE_A_MERCHANT_KEY` | Referencia del comercio al crear pagos Triple-A. Fuente: `lib/payments/triple-a.ts:4` |
| `VIVID_CLIENT_ID` | Identificador de autenticación del conector Vivid. Fuente: `lib/payments/vivid.ts:4` |
| `VIVID_SECRET` | Material HMAC para autenticación, creación de enlaces y verificación de webhook Vivid. Fuente: `lib/payments/vivid.ts:5` |


### Entorno automático del host

| Nombre | Propósito y punto de consumo |
|---|---|
| `GITHUB_ENV` | Archivo temporal de Actions para variables entre pasos. Fuente: `.github/workflows/areas-publication-gate.yml:104` |
| `HOME` | Directorio home del proceso; resuelve configuración privada del guard. Fuente: `scripts/areas/release-guard.mjs:182` |
| `IS_RAILWAY` | Selector de transporte ISP directo frente al middleware Railway. Fuente: `lib/ispgestion/service.ts:35` |
| `NODE_ENV` | Indicador de entorno Node para guardas, cookies y comportamiento de librerías. Fuente: `proxy.js:1143`; `lib/area1-isp-manda.ts:97`; `lib/outlook-user-connection.ts:55` |
| `PATH` | Ruta de búsqueda de ejecutables heredada por el parser documental aislado. Fuente: `lib/finanzas/documentos-panel-parser.ts:23` |
| `RAILWAY_ENVIRONMENT` | Indicador de entorno Railway usado por el transporte ISP. Fuente: `lib/ispgestion/service.ts:35` |
| `RUNNER_TEMP` | Directorio temporal de Actions para recibos del despacho manual. Fuente: `.github/workflows/areas-publication-gate.yml:93` |
| `VERCEL` | Indicador de alojamiento Vercel usado para cookies y contexto. Fuente: `proxy.js:14`; `lib/auth.ts:16`; `lib/impersonation-context.ts:63` |
| `VERCEL_ENV` | Entorno informado por Vercel que selecciona puertas y aislamiento. Fuente: `proxy.js:30`; `proxy.js:46`; `proxy.js:389` |
| `VERCEL_GIT_COMMIT_REF` | Nombre de rama informado por Vercel para guardas de staging. Fuente: `proxy.js:30`; `proxy.js:46`; `proxy.js:390` |
| `VERCEL_REGION` | Región informada por Vercel para presentación y diagnóstico. Fuente: `app/admin/finanzas/conciliar/ConciliarClasica.tsx:27`; `app/api/admin/sistemas/estado-vivo/route.ts:30` |
| `VERCEL_URL` | Origen informado por Vercel para enlaces de rutas concretas. Fuente: `app/api/admin/leads-soluciones/[id]/route.ts:74` |


### CI e historial

| Nombre | Propósito y punto de consumo |
|---|---|
| `AREAS_RELEASE_CONFIG` | Ruta a configuración privada de recibos de publicación; no contiene una orden en el manual. Fuente: `.github/workflows/areas-publication-gate.yml:112` |
| `COMMIT_HASH` | SHA del tip del push proporcionado al script de historial. Fuente: `scripts/update-historial.js:54` |
| `COMMIT_MESSAGES` | Asuntos del push entregados al script de historial. Fuente: `scripts/update-historial.js:53` |
| `GITHUB_REF_NAME` | Rama informada por Actions al script de historial. Fuente: `scripts/update-historial.js:55` |
| `STAGING_DATABASE_URL` | Conexión aislada del historial desde GitHub Secrets; no fallback a producción en push de staging. Fuente: `scripts/update-historial.js:77` |


### Pruebas y herramientas

| Nombre | Propósito y punto de consumo |
|---|---|
| `AREA1_BASE_COMMIT` | Nombre referenciado únicamente en prueba/herramienta o fuente auxiliar; función runtime por confirmar. Fuente: `scripts/test-area1-contrataciones.cjs:7` |
| `AREA3_REMITTANCE_MAP_LOCAL_ROLLBACK` | Opt-in de prueba o ensayo transaccional con rollback; no ejecutado. Fuente: `scripts/test-area3-remittance-map-local-rollback.ts:89` |
| `AREA4_A5_HANDLER_FIXTURES` | Nombre referenciado únicamente en prueba/herramienta o fuente auxiliar; función runtime por confirmar. Fuente: `scripts/test-area4-own-payroll-guard.cjs:32` |
| `AREA4_A5_SOURCE_ROOT` | Ruta o corpus de entrada de prueba/herramienta; contenido no inspeccionado. Fuente: `tests/area4OwnPayrollScope.source.test.cjs:13`; `tests/area4OwnPayrollScope.source.test.cjs:21` |
| `AREA4_A5_TEST_ROOT` | Ruta o corpus de entrada de prueba/herramienta; contenido no inspeccionado. Fuente: `tests/area4OwnPayrollScope.source.test.cjs:12` |
| `AREA4_HTTP_REPORT` | Destino de informe, evidencia o recibo de herramienta; no generado por negocio. Fuente: `scripts/test-area4-pages-http.ts:95` |
| `AREA5_OWN_LIST_SOURCE` | Ruta o corpus de entrada de prueba/herramienta; contenido no inspeccionado. Fuente: `scripts/test-area5-nominas-own-handlers.cjs:11` |
| `AREA5_OWN_PDF_SOURCE` | Ruta o corpus de entrada de prueba/herramienta; contenido no inspeccionado. Fuente: `scripts/test-area5-nominas-own-handlers.cjs:12` |
| `AREA5_PROXY_SOURCE` | Ruta o corpus de entrada de prueba/herramienta; contenido no inspeccionado. Fuente: `scripts/test-area5-sync-proxy.cjs:8` |
| `AREAS_BATTERY_CONFIG` | Nombre referenciado únicamente en prueba/herramienta o fuente auxiliar; función runtime por confirmar. Fuente: `scripts/areas/run-batteries.mjs:24` |
| `ASSISTANT_E2E_BASE_URL` | Nombre referenciado únicamente en prueba/herramienta o fuente auxiliar; función runtime por confirmar. Fuente: `scripts/e2e-asistente-widget.mjs:11` |
| `ASSISTANT_EVAL_DATABASE_NAME` | Selector de base para prueba/herramienta aislada; no conexión runtime principal. Fuente: `scripts/test-asistente-eval.ts:20` |
| `ASSISTANT_EVAL_ENV_FILE` | Ruta o corpus de entrada de prueba/herramienta; contenido no inspeccionado. Fuente: `scripts/test-asistente-eval.ts:19` |
| `ASSISTANT_EVAL_OUTPUT_DIR` | Destino de informe, evidencia o recibo de herramienta; no generado por negocio. Fuente: `scripts/test-asistente-eval.ts:21` |
| `ASSISTANT_EVAL_TEAM_REPORT` | Destino de informe, evidencia o recibo de herramienta; no generado por negocio. Fuente: `scripts/test-asistente-eval.ts:22` |
| `ASSISTANT_PUBLIC_EVAL_DATABASE_NAME` | Selector de base para prueba/herramienta aislada; no conexión runtime principal. Fuente: `scripts/test-asistente-public-eval.ts:19` |
| `ASSISTANT_PUBLIC_EVAL_DATABASE_URL` | Selector de base para prueba/herramienta aislada; no conexión runtime principal. Fuente: `scripts/test-asistente-public-eval.ts:70` |
| `ASSISTANT_PUBLIC_EVAL_ENV_FILE` | Ruta o corpus de entrada de prueba/herramienta; contenido no inspeccionado. Fuente: `scripts/test-asistente-public-eval.ts:20` |
| `ASSISTANT_PUBLIC_EVAL_OUTPUT_DIR` | Destino de informe, evidencia o recibo de herramienta; no generado por negocio. Fuente: `scripts/test-asistente-public-eval.ts:22` |
| `ASSISTANT_PUBLIC_EVAL_TEAM_REPORT` | Destino de informe, evidencia o recibo de herramienta; no generado por negocio. Fuente: `scripts/test-asistente-public-eval.ts:23` |
| `ASSISTANT_PUBLIC_RELEVANCE_DATABASE_URL` | Selector de base para prueba/herramienta aislada; no conexión runtime principal. Fuente: `scripts/test-asistente-public-relevance-db.ts:16` |
| `ASSISTANT_REPORT_ALLOW_LOCAL_TEST` | Opt-in de prueba o intervención de herramienta; no ejecutado. Fuente: `scripts/test-asistente-informes-db.ts:14`; `scripts/asistente/ejecutar-informes.ts:35` |
| `ASSISTANT_REPORT_EXECUTION_TARGET` | Nombre referenciado únicamente en prueba/herramienta o fuente auxiliar; función runtime por confirmar. Fuente: `scripts/asistente/ejecutar-informes.ts:40` |
| `ASSISTANT_TEST_DATABASE_URL` | Selector de base para prueba/herramienta aislada; no conexión runtime principal. Fuente: `scripts/test-asistente-aprendizaje-db.ts:7`; `scripts/test-asistente-captacion-contacto-db.ts:6` |
| `B1_STAGING_ROLLBACK_TEST` | Opt-in de prueba o ensayo transaccional con rollback; no ejecutado. Fuente: `scripts/test-finanzas-onedrive-postgres-b1.ts:11` |
| `B4_ROLLBACK_TEST` | Opt-in de prueba o ensayo transaccional con rollback; no ejecutado. Fuente: `scripts/test-finance-b4-postgres.ts:130` |
| `B5_ROLLBACK_TEST` | Opt-in de prueba o ensayo transaccional con rollback; no ejecutado. Fuente: `scripts/test-finance-b5-postgres.ts:156` |
| `B6_ROLLBACK_TEST` | Opt-in de prueba o ensayo transaccional con rollback; no ejecutado. Fuente: `scripts/test-finance-b6-postgres.ts:180` |
| `B7_ROLLBACK_TEST` | Opt-in de prueba o ensayo transaccional con rollback; no ejecutado. Fuente: `scripts/test-finance-b7-postgres.ts:288` |
| `B8_ROLLBACK_TEST` | Opt-in de prueba o ensayo transaccional con rollback; no ejecutado. Fuente: `scripts/test-finance-b8-postgres.ts:173` |
| `CERTIFICATIONS_ROLLBACK_TEST` | Opt-in de prueba o ensayo transaccional con rollback; no ejecutado. Fuente: `scripts/test-certifications-postgres.ts:9` |
| `CERTIFICATION_ACTOR_ID` | Referencia de actor/destinatario para herramienta; identidad y permisos no revisados. Fuente: `scripts/init-certifications.ts:12` |
| `CONCILIAR_LOCAL_DATABASE_URL` | Selector de base para prueba/herramienta aislada; no conexión runtime principal. Fuente: `scripts/test-conciliar-fee-undo-local-postgres.ts:29` |
| `CONFIRMING_ATTACHMENT_TEST_ENTRY` | Nombre referenciado únicamente en prueba/herramienta o fuente auxiliar; función runtime por confirmar. Fuente: `scripts/test-confirming-attachment.ts:43` |
| `CONFIRMING_QA_CAIXA_HELPER_FILE` | Ruta o corpus de entrada de prueba/herramienta; contenido no inspeccionado. Fuente: `scripts/test-confirming-caixa-catalan.cjs:13` |
| `CONFIRMING_QA_SOURCE_ROOT` | Ruta o corpus de entrada de prueba/herramienta; contenido no inspeccionado. Fuente: `scripts/test-confirming-caixa-catalan.cjs:9`; `scripts/test-confirming-folder-button.cjs:7` |
| `CUSTOMER_COST_ALLOCATION_ROLLBACK_TEST` | Opt-in de prueba o ensayo transaccional con rollback; no ejecutado. Fuente: `scripts/test-customer-cost-allocation-postgres.ts:114` |
| `DB_HOST` | Parámetro de conexión usado por herramienta auxiliar; propósito exacto fuera del runtime por confirmar. Fuente: `scripts/update-historial.js:88` |
| `DB_NAME` | Parámetro de conexión usado por herramienta auxiliar; propósito exacto fuera del runtime por confirmar. Fuente: `scripts/update-historial.js:92` |
| `DB_PASSWORD` | Parámetro de conexión usado por herramienta auxiliar; propósito exacto fuera del runtime por confirmar. Fuente: `scripts/update-historial.js:91` |
| `DB_PORT` | Parámetro de conexión usado por herramienta auxiliar; propósito exacto fuera del runtime por confirmar. Fuente: `scripts/update-historial.js:89` |
| `DB_SSL` | Parámetro de conexión usado por herramienta auxiliar; propósito exacto fuera del runtime por confirmar. Fuente: `scripts/update-historial.js:93` |
| `DB_USER` | Parámetro de conexión usado por herramienta auxiliar; propósito exacto fuera del runtime por confirmar. Fuente: `scripts/update-historial.js:90` |
| `DRAXTON_ACTUACIONES_SYNTHETIC_TEST` | Opt-in de prueba o intervención de herramienta; no ejecutado. Fuente: `scripts/test-draxton-actuaciones-import-store.ts:124`; `scripts/test-draxton-actuaciones-store.ts:239` |
| `EASY_COLLECTIONS_STAGING_ROLLBACK` | Opt-in de prueba o ensayo transaccional con rollback; no ejecutado. Fuente: `scripts/test-easy-collections-staging.ts:82` |
| `FINANCE_APP_ROOT` | Ruta o corpus de entrada de prueba/herramienta; contenido no inspeccionado. Fuente: `scripts/backfill-historical-b4.ts:33` |
| `FINANCE_B2_APPLY` | Opt-in de prueba o intervención de herramienta; no ejecutado. Fuente: `scripts/init-finance-b2.ts:9` |
| `FINANCE_B2_ROLLBACK_TEST` | Opt-in de prueba o ensayo transaccional con rollback; no ejecutado. Fuente: `scripts/test-finance-b2-postgres.ts:17` |
| `FINANCE_B3_ROLLBACK_TEST` | Opt-in de prueba o ensayo transaccional con rollback; no ejecutado. Fuente: `scripts/test-finance-b3-postgres.ts:41` |
| `FINANCE_C9_ROLLBACK_TEST` | Opt-in de prueba o ensayo transaccional con rollback; no ejecutado. Fuente: `scripts/test-finance-c9-confirming-postgres.ts:10` |
| `FINANCE_CUTOFF_ROLLBACK_TEST` | Opt-in de prueba o ensayo transaccional con rollback; no ejecutado. Fuente: `scripts/test-finance-b3-manual-cutoffs-postgres.ts:7` |
| `FINANCE_EASY_AUTO_ACTOR_FILE` | Ruta o corpus de entrada de prueba/herramienta; contenido no inspeccionado. Fuente: `scripts/test-finance-easy-auto-postgres.ts:49` |
| `FINANCE_EASY_AUTO_APPLY` | Opt-in de prueba o intervención de herramienta; no ejecutado. Fuente: `scripts/run-easy-auto-staging.ts:76` |
| `FINANCE_EASY_AUTO_ROLLBACK_TEST` | Opt-in de prueba o ensayo transaccional con rollback; no ejecutado. Fuente: `scripts/test-finance-easy-auto-postgres.ts:125` |
| `FINANCE_EASY_AUTO_VERIFY_FILE` | Ruta o corpus de entrada de prueba/herramienta; contenido no inspeccionado. Fuente: `scripts/verify-easy-auto-staging.ts:16` |
| `FINANCE_EASY_PROFILE_ACTOR_FILE` | Ruta o corpus de entrada de prueba/herramienta; contenido no inspeccionado. Fuente: `scripts/configure-easy-profile-staging.ts:11`; `scripts/test-finance-easy-access-postgres.ts:10` |
| `FINANCE_EASY_PROFILE_PRODUCTION_APPLY` | Opt-in de prueba o intervención de herramienta; no ejecutado. Fuente: `scripts/configure-easy-profile-production.ts:11` |
| `FINANCE_EASY_PROFILE_RECEIPT` | Destino de informe, evidencia o recibo de herramienta; no generado por negocio. Fuente: `scripts/configure-easy-profile-production.ts:56`; `scripts/configure-easy-profile-staging.ts:29` |
| `FINANCE_EASY_PROFILE_TARGET_FILE` | Ruta o corpus de entrada de prueba/herramienta; contenido no inspeccionado. Fuente: `scripts/configure-easy-profile-staging.ts:9`; `scripts/test-finance-easy-access-postgres.ts:9` |
| `FINANCE_EASY_SALES_VERIFY_FILE` | Ruta o corpus de entrada de prueba/herramienta; contenido no inspeccionado. Fuente: `scripts/verify-easy-sales-proposals-stage.ts:13` |
| `FINANCE_HISTORICAL_B4_ACTOR_FILE` | Ruta o corpus de entrada de prueba/herramienta; contenido no inspeccionado. Fuente: `scripts/backfill-historical-b4.ts:287`; `scripts/test-finance-historical-bulk-postgres.ts:17` |
| `FINANCE_HISTORICAL_B4_ACTOR_ID` | Referencia de actor/destinatario para herramienta; identidad y permisos no revisados. Fuente: `scripts/backfill-historical-b4.ts:286` |
| `FINANCE_HISTORICAL_B4_APPLY` | Opt-in de prueba o intervención de herramienta; no ejecutado. Fuente: `scripts/backfill-historical-b4.ts:280` |
| `FINANCE_HISTORICAL_B4_PROOF_DIR` | Destino de informe, evidencia o recibo de herramienta; no generado por negocio. Fuente: `scripts/verify-historical-b4-production.ts:10`; `scripts/verify-historical-b4.ts:10` |
| `FINANCE_HISTORICAL_BULK_COUNT_FILE` | Ruta o corpus de entrada de prueba/herramienta; contenido no inspeccionado. Fuente: `scripts/count-historical-bulk.ts:26` |
| `FINANCE_NOMINAS_ROLLBACK_TEST` | Opt-in de prueba o ensayo transaccional con rollback; no ejecutado. Fuente: `scripts/test-finance-nominas-postgres.ts:102` |
| `FINANCE_P1_ACTOR_ID` | Referencia de actor/destinatario para herramienta; identidad y permisos no revisados. Fuente: `scripts/backfill-finance-p1-catalogue.ts:27`; `scripts/test-finance-easy-counterparty-bulk-postgres.ts:25` |
| `FINANCE_P1_CATALOGUE_APPLY` | Opt-in de prueba o intervención de herramienta; no ejecutado. Fuente: `scripts/backfill-finance-p1-catalogue.ts:26` |
| `FINANCE_P2_PRIVATE_DIAGNOSTIC` | Nombre referenciado únicamente en prueba/herramienta o fuente auxiliar; función runtime por confirmar. Fuente: `scripts/test-finance-p2-postgres.ts:28` |
| `FINANCE_P2_ROLLBACK_TEST` | Opt-in de prueba o ensayo transaccional con rollback; no ejecutado. Fuente: `scripts/test-finance-p2-domain-postgres.ts:8`; `scripts/test-finance-p2-postgres.ts:186` |
| `FINANCE_PHONE_EVIDENCE_ACTOR_FILE` | Ruta o corpus de entrada de prueba/herramienta; contenido no inspeccionado. Fuente: `scripts/import-phone-stage-evidence.ts:29` |
| `FINANCE_PHONE_EVIDENCE_STAGING_APPLY` | Opt-in de prueba o intervención de herramienta; no ejecutado. Fuente: `scripts/import-phone-stage-evidence.ts:28` |
| `FINANCE_STAGING_EXPECTED_HOST` | Nombre referenciado únicamente en prueba/herramienta o fuente auxiliar; función runtime por confirmar. Fuente: `scripts/asistente/ingestar-corpus.ts:21` |
| `FINANCE_STAGING_EXPECTED_PORT` | Nombre referenciado únicamente en prueba/herramienta o fuente auxiliar; función runtime por confirmar. Fuente: `scripts/asistente/ingestar-corpus.ts:22` |
| `FINANCE_STAGING_EXPECTED_USER` | Nombre referenciado únicamente en prueba/herramienta o fuente auxiliar; función runtime por confirmar. Fuente: `scripts/asistente/ingestar-corpus.ts:23` |
| `FLAGS` | Nombre referenciado únicamente en prueba/herramienta o fuente auxiliar; función runtime por confirmar. Fuente: `scripts/test-conciliar-provider-staging-rehearsal.ts:45` |
| `INIT_CERTIFICATIONS` | Nombre referenciado únicamente en prueba/herramienta o fuente auxiliar; función runtime por confirmar. Fuente: `scripts/init-certifications.ts:10` |
| `INSTALLATION_ESTIMATE_REAL_CORPUS` | Ruta o corpus de entrada de prueba/herramienta; contenido no inspeccionado. Fuente: `scripts/test-instalaciones-estimacion-real.ts:8` |
| `OPERATOR_POSTGRES_ROLLBACK_TEST` | Opt-in de prueba o ensayo transaccional con rollback; no ejecutado. Fuente: `scripts/test-operator-costs-postgres.ts:13` |
| `PR18_TEST_LOCAL_PG` | Nombre referenciado únicamente en prueba/herramienta o fuente auxiliar; función runtime por confirmar. Fuente: `scripts/test-rentabilidad-pr18-classification.tsx:118`; `scripts/test-rentabilidad-pr18-classification.tsx:142` |
| `REMITTANCE_LOCAL_DATABASE_URL` | Selector de base para prueba/herramienta aislada; no conexión runtime principal. Fuente: `scripts/test-remittance-payment-receipts-local-postgres.ts:58` |
| `RENTABILIDAD_ACCEPTED_CORPUS` | Ruta o corpus de entrada de prueba/herramienta; contenido no inspeccionado. Fuente: `scripts/test-rentabilidad-cache-20261205.ts:109`; `scripts/test-rentabilidad-cache-20261205.ts:111` |
| `RENTABILIDAD_COST_REVIEW_BASELINE` | Nombre referenciado únicamente en prueba/herramienta o fuente auxiliar; función runtime por confirmar. Fuente: `scripts/test-rentabilidad-cost-review-data.tsx:79`; `scripts/test-rentabilidad-cost-review-data.tsx:80` |
| `RENTABILIDAD_DETAIL_CACHE_CORPUS` | Ruta o corpus de entrada de prueba/herramienta; contenido no inspeccionado. Fuente: `scripts/test-rentabilidad-detail-cache.ts:111`; `scripts/test-rentabilidad-detail-cache.ts:112` |
| `RENTABILIDAD_IMPORT_ACTOR_ID` | Referencia de actor/destinatario para herramienta; identidad y permisos no revisados. Fuente: `scripts/rentabilidad-import.ts:38` |
| `RENTABILIDAD_IMPORT_APPROVED` | Opt-in de prueba o intervención de herramienta; no ejecutado. Fuente: `scripts/rentabilidad-import.ts:36` |
| `RENTABILIDAD_IMPORT_FILE` | Ruta o corpus de entrada de prueba/herramienta; contenido no inspeccionado. Fuente: `scripts/rentabilidad-import.ts:16` |
| `RENTABILIDAD_INSTALL_COST_RULES` | Nombre referenciado únicamente en prueba/herramienta o fuente auxiliar; función runtime por confirmar. Fuente: `scripts/rentabilidad-rebuild.ts:11` |
| `RENTABILIDAD_MIGRATION_APPROVED` | Opt-in de prueba o intervención de herramienta; no ejecutado. Fuente: `scripts/rentabilidad-migrate.cjs:5` |
| `RENTABILIDAD_PERF_CORPUS` | Ruta o corpus de entrada de prueba/herramienta; contenido no inspeccionado. Fuente: `scripts/test-rentabilidad-cache-20261205.ts:100`; `scripts/test-rentabilidad-cache-20261205.ts:101` |
| `RENTABILIDAD_PR23_ACCEPTED_ANNUAL` | Nombre referenciado únicamente en prueba/herramienta o fuente auxiliar; función runtime por confirmar. Fuente: `scripts/test-rentabilidad-pr23-classification.ts:41`; `scripts/test-rentabilidad-pr25-annual-projection.ts:224` |
| `RENTABILIDAD_PR23_ACCEPTED_NOVEMBER` | Nombre referenciado únicamente en prueba/herramienta o fuente auxiliar; función runtime por confirmar. Fuente: `scripts/test-rentabilidad-pr23-classification.ts:40` |
| `RENTABILIDAD_PR25_ANNUAL_TWELVE_CORPUS` | Ruta o corpus de entrada de prueba/herramienta; contenido no inspeccionado. Fuente: `scripts/test-rentabilidad-pr25-annual-projection.ts:324`; `scripts/test-rentabilidad-pr25-annual-projection.ts:325` |
| `RENTABILIDAD_PR25_ANNUAL_VERIFY_OUT` | Destino de informe, evidencia o recibo de herramienta; no generado por negocio. Fuente: `scripts/test-rentabilidad-pr25-annual-projection.ts:326` |
| `RENTABILIDAD_PR25_ASSIGNMENT_FIXTURE` | Selector de fixture de ensayo PR25; no es requisito de ejecución de la aplicación. Fuente: `scripts/test-rentabilidad-pr25-victor-fixture.ts` |
| `RENTABILIDAD_PR25_PRIVATE_CORPUS` | Ruta o corpus de entrada de prueba/herramienta; contenido no inspeccionado. Fuente: `scripts/test-rentabilidad-pr25-annual-projection.ts:223`; `scripts/test-rentabilidad-pr25-red-providers-corpus.ts:18` |
| `RENTABILIDAD_PR25_TEST_SOURCE_ROOT` | Ruta o corpus de entrada de prueba/herramienta; contenido no inspeccionado. Fuente: `scripts/test-rentabilidad-pr25-sealed-base-runtime.ts:319` |
| `RENTABILIDAD_REBUILD_APPROVED` | Opt-in de prueba o intervención de herramienta; no ejecutado. Fuente: `scripts/rentabilidad-rebuild.ts:8` |
| `RENTABILIDAD_REBUILD_MONTHS` | Nombre referenciado únicamente en prueba/herramienta o fuente auxiliar; función runtime por confirmar. Fuente: `scripts/rentabilidad-rebuild.ts:9` |
| `RENTABILIDAD_SCHEDULER_TARGET` | Destino HTTPS explícito del cliente finito de diario de staging. Fuente: `scripts/run-rentabilidad-staging-daily.cjs:56` |
| `TANDA3C_AUTHORIZED_XLSX_FILE` | Ruta o corpus de entrada de prueba/herramienta; contenido no inspeccionado. Fuente: `scripts/test-tanda3c-isp-production-import.ts:41` |


### Referencias transversales pendientes de detalle

| Nombre | Propósito y punto de consumo |
|---|---|
| `AREA4_ACCOUNTS_REPORT` | Solo nombre; fuera de revisión funcional. Fuente: `scripts/area4-staging-accounts.ts:45` |
| `AREA4_STAGING_ACCESS_FILE` | Solo nombre; fuera de revisión funcional. Fuente: `scripts/area4-staging-accounts.ts:7` |
| `IMPERSONATION_ACTOR_FILE` | Solo nombre; fuera de revisión funcional. Fuente: `scripts/test-impersonation-postgres.ts:18` |
| `IMPERSONATION_ATOMIC_ACTOR_FILE` | Solo nombre; fuera de revisión funcional. Fuente: `scripts/test-impersonation-atomic.ts:383` |
| `IMPERSONATION_ATOMIC_STAGING_ROLLBACK` | Solo nombre; fuera de revisión funcional. Fuente: `scripts/test-impersonation-atomic.ts:286` |
| `IMPERSONATION_ATOMIC_TARGET_FILE` | Solo nombre; fuera de revisión funcional. Fuente: `scripts/test-impersonation-atomic.ts:384` |
| `IMPERSONATION_TARGET_FILE` | Solo nombre; fuera de revisión funcional. Fuente: `scripts/test-impersonation-postgres.ts:19` |


### Ejemplo histórico sin consumo runtime acreditado

| Nombre | Propósito y punto de consumo |
|---|---|
| `SMTP_FROM` | Nombre del ejemplo histórico de la raíz; no se encontró consumo runtime en esta extracción. No configurar como requisito general. Fuente: `.env.example` |
| `SMTP_HOST` | Nombre del ejemplo histórico de la raíz; no se encontró consumo runtime en esta extracción. No configurar como requisito general. Fuente: `.env.example` |
| `SMTP_PASS` | Nombre del ejemplo histórico de la raíz; no se encontró consumo runtime en esta extracción. No configurar como requisito general. Fuente: `.env.example` |
| `SMTP_PORT` | Nombre del ejemplo histórico de la raíz; no se encontró consumo runtime en esta extracción. No configurar como requisito general. Fuente: `.env.example` |
| `SMTP_USER` | Nombre del ejemplo histórico de la raíz; no se encontró consumo runtime en esta extracción. No configurar como requisito general. Fuente: `.env.example` |


### Precedencias y custodia

Brevo elige la clave staging antes de la general, pero el modo se decide aparte. Correo corporativo prioriza `AZURE_*`; Outlook prioriza `AZURE_AD_*`. Los aliases de drive deben coincidir. Documentos Selected no tiene fallback al Graph genérico y separa origen de destino. Restaurar `outlook_conexiones` exige material de cifrado compatible; su valor se custodia fuera de Git. El almacén corporativo, custodios y vencimientos están por confirmar.

## 10.6. Responsabilidades y contactos por cargo

| Cargo o función a designar | Acceso/custodia y solicitudes que atiende |
|---|---|
| Dirección / titular del sistema | Prioridades, aceptación, titular y suplentes; personas actuales por confirmar. |
| Responsable técnico / integradora | Repo, coordinación de ramas/PR, revisión, pruebas y manual; titular por confirmar. |
| Responsable de plataforma | Vercel, GitHub Actions/Secrets, dominios, DNS, límites y deployments; titular/suplente por confirmar. |
| Administrador de base de datos | Railway, roles/grants, esquema, migraciones, copias y restauración; titular y recursos reales por confirmar. |
| Propietario canónico del panel | Usuarios, ACL, propuestas, auditoría y soporte Actuar como; identidad se custodia en configuración, no en el manual. |
| Administrador Microsoft 365 | Tenant, apps, consentimientos, biblioteca, secretos/certificados y revocación Microsoft; nombres de apps y custodios por confirmar. |
| Responsable ISP/integraciones | Credenciales de lectura, completitud, límites, middleware y contrato de origen; titular por confirmar. |
| Contabilidad / responsable financiero | Cobertura bancaria, conciliación, confirming, cierre, exportaciones y aceptación financiera. |
| RRHH / revisor de gastos y nóminas | Acceso salarial autorizado, documentos, cierre/gestoría y correspondencia persona/período. |
| Responsable comercial | CRM, listas/consentimientos, renovaciones, comunicaciones y transición HubSpot. |
| Coordinación de grandes cuentas | Contratos, proyectos, horas e informes Draxton/Exagrid sin datos internos no autorizados. |
| Responsable de privacidad / DPD si procede | Finalidad, retención, derechos, incidentes y comunicaciones RGPD; cargo/contacto interno por confirmar. |
| Custodio del almacén corporativo | Material cifrado de recuperación y secretos fuera de Git; ubicación y responsables por confirmar. |

No se publican teléfonos, correos personales, contraseñas ni identidades privilegiadas. Un nombre de variable indica dónde se consume una credencial, no quién la posee.

## 10.7. Fuentes, fecha y actualización del historial

Las referencias de archivos y líneas corresponden al corte staging `20ec8c09d97877f6327f75a09c16adddf1ebc28e`, salvo la evidencia live de producción indicada. Para comprobar una afirmación, abra ese SHA, busque el archivo/símbolo citado y contraste configuración actual por el operador autorizado. Los inventarios cuentan definiciones de código, no recursos reales de una base.

| Evidencia | Corte y alcance |
|---|---|
| Código | Revisión estática en dos rondas de arquitectura, datos, menú, permisos y operación. |
| Alojamiento y GitHub | Lectura de configuración, protección, deployments, aliases y checks el 24/12/2026. No se editaron. |
| Capturas | Navegación de staging y web pública el mismo día; recortes sin identidades ni cifras. |
| Pruebas propias | Instalación, inventario, infraestructura, lint, tipos y build aislado; resultados en capítulo 3. |
| M1–M6 | Tareas `UxN2jGKl8A9QZjk0NBFxDt`, `fDxSmcs2Tf9abns34Ra2Wh`, `WVCsj9wF1cl5l7xDya28jO`, `6jJN7y1RFbP98im0EOzLch`, `Nv2NKxIjcuWxmVkW1iogr4`, `t3LhKXof2wxYMqTCwT7ZFh`; estado en curso al corte. |
| Referencia de formato | `public/guias/guia_conectividad_empresarial_2026.pdf`; no se trasladan sus contactos privados. |

**Registro M7:** desarrollo documental anotado en `docs/manual/historial-m7.md`. La rama documental no dispara `update-historial`, que escucha solo staging. La inserción en `desarrollo_historial` queda pendiente tras integración y verificación del destino aislado. No se inserta en producción ni se afirma que un check verde pruebe la fila. El operador debe registrar los desarrollos que no recoja el workflow y comprobar título, fecha y referencia de entrega.

Para revisar este borrador, Claude debe resolver primero las custodias y «por confirmar» que afecten a operación. Cada cambio funcional posterior debe actualizar aquí versión, fecha, SHA, pasos, inventarios y capturas afectadas. Conservar el historial de versiones; no borrar evidencia antigua para hacer coincidir el manual con un estado nuevo.

## Referencias

- **[1]** [Repositorio de staging: scripts, dependencias y arquitectura](https://github.com/bigman1973/internetoperadores-nextjs/blob/20ec8c09d97877f6327f75a09c16adddf1ebc28e/package.json).
- **[2]** [Schema Prisma y modelos del corte](https://github.com/bigman1973/internetoperadores-nextjs/blob/20ec8c09d97877f6327f75a09c16adddf1ebc28e/prisma/schema.prisma).
- **[3]** [Política de origen ISP y escritores locales](https://github.com/bigman1973/internetoperadores-nextjs/blob/20ec8c09d97877f6327f75a09c16adddf1ebc28e/lib/isp-origen-policy.ts).
- **[4]** [Confirming documental y parsers bancarios](https://github.com/bigman1973/internetoperadores-nextjs/blob/20ec8c09d97877f6327f75a09c16adddf1ebc28e/lib/finanzas/confirming-parser.ts).
- **[5]** [Proyecto Vercel: configuración y deployments consultados el 24 de diciembre de 2026](https://vercel.com/internet-operadores/internetoperadores-nextjs).
- **[6]** [GitHub: ramas, protección y checks consultados el 24 de diciembre de 2026](https://github.com/bigman1973/internetoperadores-nextjs).
- **[7]** [Workflow de check y validación manual de publicación](https://github.com/bigman1973/internetoperadores-nextjs/blob/20ec8c09d97877f6327f75a09c16adddf1ebc28e/.github/workflows/areas-publication-gate.yml).
- **[8]** [NextAuth: Microsoft, dominios, altas y sesión](https://github.com/bigman1973/internetoperadores-nextjs/blob/20ec8c09d97877f6327f75a09c16adddf1ebc28e/lib/auth.ts).
- **[9]** [Política viva de propietario, ACL y adopción](https://github.com/bigman1973/internetoperadores-nextjs/blob/20ec8c09d97877f6327f75a09c16adddf1ebc28e/lib/area4/policy.ts).
- **[10]** [Siete grupos, orden, filtros y navegación](https://github.com/bigman1973/internetoperadores-nextjs/blob/20ec8c09d97877f6327f75a09c16adddf1ebc28e/components/admin/sidebar-navigation.ts).
- **[11]** [Plantillas de roles y permisos](https://github.com/bigman1973/internetoperadores-nextjs/blob/20ec8c09d97877f6327f75a09c16adddf1ebc28e/lib/area4/approved-roles.ts).
- **[12]** [Actuar como: rutas, duración y política](https://github.com/bigman1973/internetoperadores-nextjs/blob/20ec8c09d97877f6327f75a09c16adddf1ebc28e/lib/impersonation-policy.ts).
- **[13]** [Acceso a nóminas y salarios](https://github.com/bigman1973/internetoperadores-nextjs/blob/20ec8c09d97877f6327f75a09c16adddf1ebc28e/lib/area4/payroll-access.ts).
- **[14]** [Runbook de publicación y continuidad](https://github.com/bigman1973/internetoperadores-nextjs/blob/20ec8c09d97877f6327f75a09c16adddf1ebc28e/docs/areas/FASE_0.md).
- **[15]** [Siete crons declarados en el corte](https://github.com/bigman1973/internetoperadores-nextjs/blob/20ec8c09d97877f6327f75a09c16adddf1ebc28e/vercel.json).
- **[16]** [AEPD: notificación y documentación de brechas, consulta 24 de diciembre de 2026](https://www.aepd.es/derechos-y-deberes/cumple-tus-deberes/medidas-de-cumplimiento/brechas-de-datos-personales-notificacion).
- **[17]** [Vercel: Cron Jobs legacy, GET a producción y horario UTC](https://vercel.com/docs/schedules/cron-jobs).

[1]: https://github.com/bigman1973/internetoperadores-nextjs/blob/20ec8c09d97877f6327f75a09c16adddf1ebc28e/package.json "Repositorio de staging: scripts, dependencias y arquitectura"

[2]: https://github.com/bigman1973/internetoperadores-nextjs/blob/20ec8c09d97877f6327f75a09c16adddf1ebc28e/prisma/schema.prisma "Schema Prisma y modelos del corte"

[3]: https://github.com/bigman1973/internetoperadores-nextjs/blob/20ec8c09d97877f6327f75a09c16adddf1ebc28e/lib/isp-origen-policy.ts "Política de origen ISP y escritores locales"

[4]: https://github.com/bigman1973/internetoperadores-nextjs/blob/20ec8c09d97877f6327f75a09c16adddf1ebc28e/lib/finanzas/confirming-parser.ts "Confirming documental y parsers bancarios"

[5]: https://vercel.com/internet-operadores/internetoperadores-nextjs "Proyecto Vercel: configuración y deployments consultados el 24 de diciembre de 2026"

[6]: https://github.com/bigman1973/internetoperadores-nextjs "GitHub: ramas, protección y checks consultados el 24 de diciembre de 2026"

[7]: https://github.com/bigman1973/internetoperadores-nextjs/blob/20ec8c09d97877f6327f75a09c16adddf1ebc28e/.github/workflows/areas-publication-gate.yml "Workflow de check y validación manual de publicación"

[8]: https://github.com/bigman1973/internetoperadores-nextjs/blob/20ec8c09d97877f6327f75a09c16adddf1ebc28e/lib/auth.ts "NextAuth: Microsoft, dominios, altas y sesión"

[9]: https://github.com/bigman1973/internetoperadores-nextjs/blob/20ec8c09d97877f6327f75a09c16adddf1ebc28e/lib/area4/policy.ts "Política viva de propietario, ACL y adopción"

[10]: https://github.com/bigman1973/internetoperadores-nextjs/blob/20ec8c09d97877f6327f75a09c16adddf1ebc28e/components/admin/sidebar-navigation.ts "Siete grupos, orden, filtros y navegación"

[11]: https://github.com/bigman1973/internetoperadores-nextjs/blob/20ec8c09d97877f6327f75a09c16adddf1ebc28e/lib/area4/approved-roles.ts "Plantillas de roles y permisos"

[12]: https://github.com/bigman1973/internetoperadores-nextjs/blob/20ec8c09d97877f6327f75a09c16adddf1ebc28e/lib/impersonation-policy.ts "Actuar como: rutas, duración y política"

[13]: https://github.com/bigman1973/internetoperadores-nextjs/blob/20ec8c09d97877f6327f75a09c16adddf1ebc28e/lib/area4/payroll-access.ts "Acceso a nóminas y salarios"

[14]: https://github.com/bigman1973/internetoperadores-nextjs/blob/20ec8c09d97877f6327f75a09c16adddf1ebc28e/docs/areas/FASE_0.md "Runbook de publicación y continuidad"

[15]: https://github.com/bigman1973/internetoperadores-nextjs/blob/20ec8c09d97877f6327f75a09c16adddf1ebc28e/vercel.json "Siete crons declarados en el corte"

[16]: https://www.aepd.es/derechos-y-deberes/cumple-tus-deberes/medidas-de-cumplimiento/brechas-de-datos-personales-notificacion "AEPD: notificación y documentación de brechas, consulta 24 de diciembre de 2026"

[17]: https://vercel.com/docs/schedules/cron-jobs "Vercel: Cron Jobs legacy, GET a producción y horario UTC"
