# Manual corporativo de la web y del panel

## Anexo M15 · Copias de seguridad y vuelta atrás

| Control documental | Edición |
|---|---|
| Versión | 1.1 · staging cerrado; candidato mínimo Production del pase reabierto |
| Fecha | 28 de diciembre de 2026 |
| Destinatario principal | Programador y responsable de operaciones |
| Otros destinatarios | Dirección y Superadmin |
| Integración M7 | Ampliación del apartado 7.2 «Copias de seguridad y restauración» y del grupo «Herramientas» |
| Aprobación de producción | Adelante de Víctor por Claude, para una operación y un momento concretos |
| Clasificación | Procedimiento interno; sin credenciales ni datos económicos reales |

### 1. Regla de publicación

**Antes de publicar en producción, una copia completa comprobada.** El objetivo es terminar la copia, comprobar los archivos y ensayar la restauración en menos de diez minutos. El plazo se mide de principio a fin. No se considera cumplido porque únicamente `pg_dump` haya terminado rápido.

Una copia antigua, incompleta, con errores o que no se pueda restaurar bloquea la publicación. Si supera el plazo, se conserva la evidencia y se revisa la causa. No se quitan tablas, objetos grandes ni verificaciones para conseguir una cifra mejor.

La entrega de staging está cerrada: PR49 fusionado, historial real 1376–1378 y tabla de metadatos vacía comprobados. La aceptación de pantalla fue comunicada por Víctor/Claude (1,6 segundos y barra M11 visible); no acredita descargas, copia, recuperación ni el objetivo de diez minutos.

El nuevo adelante WEB de las 07:10 del 28/12 reabre el recorte mínimo Production sobre main con M11. La rama propia es `rel/m15-production-pendientes-20261228-0710`; A4 integra y publica, conserva una única copia restaurable compartida y el despliegue anterior. M15 no genera otra copia, no ejecuta SQL ni fusiona main. Su Preview de release queda desactivado para no heredar una conexión productiva. No se ejecutan restauraciones sobre producción. Los scripts no intercambian conexiones, no borran bases y no modifican ISP, Microsoft Entra, Azure, usuarios o variables de Vercel.

### 2. Qué ve el Superadmin

Abra **Herramientas → Copias de seguridad**, en `/admin/herramientas/copias-seguridad`. La pantalla exige la sesión real del propietario Superadmin activo. «Actuar como», Contabilidad, los perfiles técnicos y un segundo usuario con rol Superadmin no dan acceso.

En el Preview propio, el canal de staging debe preparar un perfil exclusivo para `feat/m15-copias-vuelta-atras`, sin heredar conexiones de producción. Solo después de acreditar la identidad de staging puede configurar `M15_PREVIEW_ISOLATED=1` en esa rama y target Preview. Sin ese marcador, página y API permanecen cerradas antes de consultar la sesión. El marcador no sustituye las comprobaciones de entorno, rama, propietario ni identidad de la base. No se cambian variables globales, producción, Azure o usuarios para probarlo.

La pantalla muestra fecha, tamaño, duración total, comprobación de archivos y prueba de restauración. Explica qué falta antes de publicar. «Actualizar» vuelve a consultar el registro. «Preparar vuelta atrás» abre los pasos y permite copiar el comando; no realiza cambios desde el navegador.

En Production la pantalla sólo consulta: no muestra comandos de captura ni aplica el rollback de staging. Explica cómo el responsable usa el despliegue anterior de Vercel anotado para el pase. El informe propio se registra mediante `usePanelReport` de M11, con metadatos primitivos y sin versión para cliente; M11 conserva sus permisos de lectura y exportación. Si el registro no está disponible, se registra `null`, no un informe incompleto.

El registro contiene solo metadatos. La pantalla nunca lee ni descarga una copia de la base. Una prueba local aparece separada y no acredita una copia real. Tabla vacía significa registro vacío; tabla pendiente, identidad incorrecta o error significan registro no disponible. Ninguno fabrica una copia ni obliga a repetir la copia única que conserva A4. El registro no sustituye el recibo privado del responsable de publicación.

El lector reutiliza el Prisma común existente, sin otra conexión o variable. Primero abre una transacción READ ONLY y comprueba base/rol exactos: `io_staging_finanzas/io_staging_finanzas` en staging o `railway/postgres` en Production, identidad ya declarada en main. Después consulta sólo `status` en `public.m15_copias_seguridad`, con orden y `LIMIT 20`. Production exige entorno production, rama main, target ausente/production y sin sandbox de staging; un Preview de release queda cerrado antes de consultar sesión. Sesión real, propietario activo, roles, permisos y negativas no se cambian.

### 3. Elegir la herramienta de copia

#### Si Railway ya tiene un punto de restauración válido

El responsable de plataforma revisa **Backups** del servicio de PostgreSQL. Debe identificar el servicio correcto, la fecha cubierta y el estado del archivo. Un punto indicado en la pantalla no basta: debe probarse la recuperación en un servicio nuevo y separado, con el acceso a la aplicación y las integraciones desactivados.

Railway documenta recuperación a un momento concreto, que crea un servicio nuevo junto al original. No se ha comprobado que esté habilitada en este proyecto. Activarla cambia la configuración y puede redesplegar el servicio: no forma parte de M15 y requiere una autorización distinta. No use una restauración de volumen que sustituya el volumen activo como ensayo.

El comprobante del proveedor debe conservar el identificador y la evidencia de restauración en el almacén privado de operaciones. El script M15 no convierte un comprobante del proveedor en un recibo local ni fabrica una verificación. La adaptación automática del proveedor queda pendiente de comprobar su disponibilidad real.

#### Si no existe ese punto: PostgreSQL 17

Use herramientas de la misma versión mayor que el servidor: PostgreSQL 17. El script comprueba las versiones y se detiene si no coinciden. No intenta usar PostgreSQL 16 ni instalar herramientas durante la copia.

El archivo es de formato directorio, con dos trabajos en paralelo por defecto y compresión gzip de nivel 1. Se puede configurar cuatro trabajos tras medir la carga y disponer de cinco conexiones libres. No se aplican filtros de tablas o esquemas. Se conservan definición de tablas, datos, índices, restricciones, funciones, vistas, secuencias, objetos grandes y metadatos de propietario y permisos del archivo.

`pg_dump` copia una base, no el clúster entero. Roles globales, contraseñas, tablespaces, configuración del proveedor y archivos externos no forman parte de este archivo. Las tablas externas se rechazan para no afirmar que se han copiado sus datos remotos. OneDrive, SharePoint, objetos externos y documentos originales requieren su propia política de copia; no se recuperan al cambiar el despliegue.

### 4. Preparación inicial del equipo técnico

Trabaje desde una máquina de operaciones con disco privado cifrado y espacio suficiente. El directorio de copias debe estar fuera del repositorio, con permiso `0700`. Los archivos de configuración y los comprobantes deben tener `0600`. El script rechaza enlaces simbólicos, archivos inseguros y salidas dentro de Git.

Instale las dependencias fijadas del proyecto y PostgreSQL 17 antes de la ventana de publicación. Compruebe:

```sh
pnpm install --frozen-lockfile
/usr/lib/postgresql/17/bin/pg_dump --version
/usr/lib/postgresql/17/bin/pg_restore --version
node scripts/m15/backup.mjs help
node scripts/m15/backup.mjs config-example
```

No cambie el archivo de versiones para preparar una copia. La ruta de herramientas es `/usr/lib/postgresql/17/bin` en el entorno probado. Para otra máquina, el responsable adapta y prueba el entorno primero.

La conexión a la fuente se proporciona al proceso de operaciones por su canal privado habitual. El nombre de entrada del script es `M15_SOURCE_DATABASE_URL`. No es una variable nueva de Vercel y esta tarea no la crea ni obtiene su valor. No introduzca una URL con credenciales en argumentos, en Git, en esta pantalla o en una conversación. No reutilice las variables de producción para una prueba de staging.

La configuración privada contiene la identidad esperada de la base y del usuario, el entorno de origen, el directorio de salida y la configuración del clúster aislado. No contiene una contraseña o URL de conexión. El script comprueba la identidad real antes de copiar. Una fuente de producción requiere una referencia de autorización vigente; el documento de orden es un registro de procedimiento, no una firma criptográfica de Claude.

### 5. Ensayo de incorporación sin datos corporativos

El siguiente comando crea un clúster nuevo de PostgreSQL 17 en `/tmp`, sin TCP, con un socket Unix privado. Inserta únicamente datos sintéticos. Ejecuta una copia completa, restaura en una base nueva, compara los resultados y verifica el archivo. Detiene PostgreSQL al terminar y conserva los comprobantes.

```sh
node scripts/m15/run-local-drill.mjs
```

La salida identifica el directorio privado de esa ejecución y su resultado. Conserve `drill-result.json` y `public-status.json`. No suba los directorios de copia o la evidencia detallada a Git. Esta prueba demuestra el funcionamiento local del procedimiento; no mide el tamaño real de producción ni acredita su tiempo de recuperación.

Para la copia real, el responsable prepara un clúster de ensayo aislado con la misma versión mayor. Debe tener `listen_addresses` vacío, un socket privado y un marcador de identidad generado a partir de `pg_control_system()`. El script compara el marcador, el directorio de datos y el identificador de clúster antes de crear una base. No acepta una conexión TCP de restauración ni una base compartida de staging.

El entorno generado por el ensayo conserva su marcador y su configuración. Puede volver a iniciarse para la prueba autorizada usando `pg_ctl`, el directorio y el socket exactos de esa ejecución. Mantenga `listen_addresses` vacío. No reinicie el servicio instalado por defecto ni use una ruta aproximada. Detenga ese clúster privado al finalizar. Estas operaciones son locales; no alteran Railway.

### 6. Copia previa a producción: procedimiento estándar

1. Para producción, obtenga el adelante de Víctor. Prepare un PR revisado, CI y pruebas en verde. Anote el despliegue anterior de Vercel para poder volver atrás. No añada aprobaciones por fases ni huellas por archivo de código.
2. Compruebe disco, herramienta PostgreSQL 17, identidad esperada de la fuente y clúster aislado. Prepare el archivo privado de configuración. El directorio de salida no debe contener otra ejecución con el mismo identificador.
3. Ejecute una única copia con Railway o `pg_dump` de la versión correcta y compruebe que restaura en el entorno aislado. El script comprueba automáticamente los archivos y conserva el resultado; no hace falta repetir la captura para acreditar la misma operación.
4. Revise el resultado completo y su duración. Si la copia o la restauración fallan, no publique. `gate` queda disponible para comprobar un archivo guardado, no como una fase de aprobación adicional.
5. Conserve la copia y su recibo privado real. El registrador de CLI siguiente es exclusivamente de staging, no un writer Production. No convierta el recibo externo de A4 en un JSON M15 que afirme verificaciones no realizadas bajo este contrato.
6. Publique únicamente con el adelante de Víctor, esa copia comprobada y el PR y CI correctos. Para el trabajo de Preview no ejecute copias de producción ni estos pasos productivos.

```sh
node scripts/m15/backup.mjs --config /ruta/privada/m15-copia.json
pnpm exec tsx scripts/m15/register-status.ts \
  --status /ruta/privada/ejecucion/public-status.json
```

Los caminos del ejemplo son marcadores que el operador sustituye por su ejecución real. El registro usa una conexión de metadatos exclusiva de staging, suministrada externamente como `M15_METADATA_DATABASE_URL`. Exige que tanto base como usuario sean `io_staging_finanzas`. Solo inserta el comprobante redactado; no copia datos, no cambia una copia existente y no conecta a producción. No cree esa variable en Vercel para ejecutar el procedimiento.

Para registrar una copia como buena, el comprobante debe estar junto a `private-manifest.json`, dentro del directorio con su identificador. El registrador vuelve a verificar el manifiesto y todos los archivos antes de conectar al registro. Un JSON que solo afirma «probada» no sirve. Un intento fallido puede registrarse como tal, incluso sin archivo, y siempre bloquea la publicación.

La tabla de registro se prepara una vez mediante `docs/M15-registro-staging.sql`. Es una migración aditiva y exige la misma identidad exclusiva de staging. No ejecute todas las migraciones atrasadas ni `prisma db push` sobre Railway para añadirla.

Para el pase reabierto se declara `docs/M15-registro-production.sql`: cuerpo CREATE TABLE/índice idéntico al original de staging, incluida PK y tres checks. Sólo cambian comentarios y guarda de destino a `railway/postgres`, según el contrato existente de main. A4 comprueba compatibilidad y aplica únicamente faltantes después de la copia compartida; M15 no lo ejecuta. La migración no inserta status ni historial, no crea roles ni amplía permisos. Un recibo externo no compatible permanece en custodia de A4, sin fabricar filas. El registro Production automático de esos recibos no forma parte del recorte mínimo.

### 7. Qué verifica el script

| Comprobación | Resultado requerido |
|---|---|
| Identidad de origen | Base y usuario exactos; servidor PostgreSQL 17; lectura |
| Consistencia | Transacción de solo lectura y snapshot exportado compartido con `pg_dump` |
| Archivo | Copia sin filtros, lista legible por `pg_restore`, SHA-256 de todos los archivos |
| Destino de ensayo | Clúster local identificado; socket Unix; sin TCP; base nueva `m15_restore_*` |
| Restauración | `pg_restore --exit-on-error` termina correctamente |
| Tablas | Lista y número exacto de filas por tabla, sin duplicar particiones |
| Secuencias | Valor y estado `is_called` coincidentes |
| Objetos grandes | Identificadores, tamaño y huella de contenido coincidentes |
| Plazo | Duración total menor de 600 segundos |
| Vigencia | Comprobantes de menos de una hora, sin fechas futuras |
| Fallo | No se actualiza la última copia verificada; no se permite continuar |

Las secuencias no son transaccionales: un cambio concurrente puede invalidar la comparación. Se detiene la publicación en lugar de aceptar datos distintos. El ensayo usa `--no-owner --no-acl` para no crear roles o usuarios en la base de pruebas. El archivo conserva esos metadatos, pero esta prueba no acredita la igualdad de permisos de producción. El responsable deberá comprobarlos en una recuperación real autorizada.

Un dump puede contener código SQL. Solo se ensayan archivos de una fuente autorizada en una máquina aislada, sin integraciones externas ni credenciales de negocio. El script no firma los comprobantes ni ofrece almacenamiento inmutable. La custodia, cifrado, retención y control de acceso al almacén corresponden al responsable de plataforma.

### 8. Volver a la versión anterior de staging

**El cambio de versión de la web no restaura los datos.** Mantenga las migraciones compatibles con la versión anterior siempre que sea posible. No use `vercel rollback` o `vercel promote` en este procedimiento: esos comandos afectan a producción.

El archivo privado de vuelta atrás identifica el equipo, el proyecto y los despliegues anterior y actual. El dominio permitido es únicamente `staging.internetoperadores.com`. No se admiten dominios alternativos, despliegues de producción, otra rama, un despliegue que no esté listo o un proyecto distinto.

Obtenga el formato completo con `node scripts/m15/rollback.mjs --config-example`. Sustituya los identificadores y las rutas por los valores de su turno. Incluya tanto `backupStatusFile` como `backupManifestFile` de la misma ejecución real. Guarde ese archivo con permiso `0600`, fuera de Git, y el directorio de resultados con `0700`.

```sh
node scripts/m15/rollback.mjs --config /ruta/privada/m15-vuelta-atras.json
```

El modo predeterminado prepara el plan sin cambiar el dominio. Revise su resultado y la compatibilidad de la versión anterior con los datos actuales. El operador autorizado aplica el mismo plan con:

```sh
node scripts/m15/rollback.mjs --config /ruta/privada/m15-vuelta-atras.json --apply
```

La aplicación exige `environment: staging` y una copia reciente y probada de staging. Una copia local no permite cambiar ese dominio, aunque esté verificada. Comprueba de nuevo el archivo, la identidad del proyecto y del equipo, los despliegues y el alias vigente. Asigna el dominio de staging al despliegue anterior y comprueba el resultado. Conserva un comprobante privado. No mueve el dominio de producción ni cambia los datos.

El acceso de Vercel se entrega externamente al proceso de operaciones como `M15_VERCEL_ACCESS`. No se guarda en configuración ni se muestra en la salida. M15 no obtiene ese valor, no crea variables y no ejecuta el cambio real de dominio durante sus pruebas locales.

No cambie el alias desde otra tarea mientras se aplica el plan. Vercel no proporciona en este procedimiento una operación atómica de comparación y cambio: el turno exclusivo y la comprobación previa y posterior reducen el riesgo de una carrera. Si la comprobación posterior falla, conserve la evidencia y revise el dominio antes de repetir.

### 9. Si también hace falta recuperar datos

Restaure la copia guardada en **otra base nueva y aislada**. No cree una copia nueva de los datos que intenta recuperar. El comando siguiente lee únicamente el archivo conservado; no necesita conexión al origen ni consulta la variable de esa conexión.

```sh
node scripts/m15/backup.mjs restore config-example
node scripts/m15/backup.mjs restore \
  --manifest /ruta/privada/ejecucion/private-manifest.json \
  --config /ruta/privada/m15-recuperacion.json
```

La configuración de recuperación contiene exactamente `outputDir`, `expectedUser`, `restoreSocketDir`, `restoreDataDirectory`, `restoreClusterMarker` y `restorePort`. El operador prepara el clúster Unix sin TCP y su marcador vigente. La salida debe ir a un directorio privado separado del archivo original. Se crea una base aleatoria nueva, se restaura, se comparan las evidencias y se vuelve a comprobar que el archivo original no cambió.

Una copia de más de una hora puede recuperarse si conserva su integridad y su prueba original. Ese permiso histórico sirve solo para recuperación, no para publicar o cambiar el alias. El resultado identifica `RESTORE_ISOLATED_DATA_RECOVERY`, mantiene `releaseReady: false` y `dataRestoredToProduction: false`. Se conservan `recovery-status.json` y `recovery-manifest.json` en la nueva carpeta privada.

Revise tablas, secuencias, objetos grandes, restricciones y permisos necesarios. No restaure sobre la base activa, no borre tablas y no intercambie cadenas de conexión como paso automático.

La selección de datos que se recuperarán y cualquier cambio de producción necesitan una orden nueva de Víctor por Claude, con impacto y pérdida de datos explicados. La recuperación real de datos de negocio queda fuera de esta tarea. No ordene pagos, no envíe correos ni reactive integraciones desde la copia de ensayo.

### 10. Incidencias rápidas

| Problema | Qué hacer |
|---|---|
| PostgreSQL 16 o archivo no compatible | Detenerse; preparar herramientas 17 antes de repetir |
| Permiso de archivo incorrecto | Revisar propietario y permisos de la copia privada; no abrirla a otros usuarios |
| Directorio lleno o copia superior a diez minutos | Conservar evidencia; medir tamaño y conexión; probar ruta privada cercana al proveedor y paralelismo limitado |
| No hay permisos para copiar todos los datos | Solicitar el acceso de lectura necesario al responsable; no omitir tablas ni activar RLS parcial |
| Tabla externa | Documentar su origen y copia independiente; no afirmar copia completa con el script actual |
| Secuencia distinta durante el ensayo | Revisar la actividad concurrente y repetir en la ventana acordada |
| Lock ocupado | Comprobar la ejecución anterior; no eliminar el lock ni la última copia buena automáticamente |
| Alias distinto del plan | Revisar con la integradora; no forzar un dominio o despliegue diferente |
| Pantalla sin registro | Distinguir tabla vacía de no disponible; en Production A4 prepara sólo su DDL faltante y conserva el recibo real, sin inventar status |

### 11. Comprobación de aceptación

En escritorio y a **390 px**, un Superadmin debe abrir Herramientas → Copias de seguridad, leer el estado sin desplazamiento horizontal, actualizar, desplegar la vuelta atrás y copiar los comandos. Sin copia probada debe verse «Publicación bloqueada». El ensayo local debe estar separado de la última copia real.

Un usuario sin acceso y una sesión «Actuar como» no deben leer la página ni la API. La API admite únicamente consulta GET, no crear copias o restaurar datos. Compruebe estos controles con perfiles ya autorizados; no cree usuarios, no cambie roles y no ejecute un login que altere sus datos como parte de esta tarea.

La aceptación autenticada es exclusiva de Víctor/Claude. En Production debe distinguirse «Publicación no acreditada por este registro» de una copia probada, revisar el informe M11 y los pasos explicativos de vuelta atrás en escritorio y móvil 390 px. Los agentes sólo verifican código y fixtures, no sesiones ni descargas reales.

El objetivo productivo exige medir una copia completa real y su restauración aislada en menos de diez minutos; sigue pendiente de acreditación. La prueba local y la carga de pantalla no lo sustituyen. El historial staging 1376–1378 está cerrado: no repetirlo. El historial nuevo Production sólo se inserta y verifica por A4 después del SHA final publicado y READY; una Action omitida no equivale a INSERT.

### 12. Fuentes técnicas consultadas

- PostgreSQL 17, `pg_dump`: https://www.postgresql.org/docs/17/app-pgdump.html
- PostgreSQL 17, `pg_restore`: https://www.postgresql.org/docs/17/app-pgrestore.html
- Railway, recuperación a un momento concreto: https://docs.railway.com/volumes/point-in-time-recovery
- Vercel, alias de un despliegue: https://vercel.com/docs/cli/alias
- Vercel, alcance de `rollback`: https://vercel.com/docs/cli/rollback

El manual principal M7 está en `docs/manual/manual-corporativo-m7.md`, PR documental #45. Este anexo es independiente para no sobrescribir su trabajo. La integradora debe enlazarlo desde el capítulo de recuperación cuando ambos cambios estén integrados.
