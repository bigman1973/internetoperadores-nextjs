# 30/11/2026 · API avanzada ISP · primera lectura en staging

Autorización de Víctor comunicada a las 19:45: desplegar en staging el cliente de solo lectura y comprobar Access, puente y muestras pequeñas de clientes, contratos, facturas/cuotas y efectos. No producción, no escritura hacia ISP, no importación local ni sincronización diaria en este alcance.

## Alcance técnico

Cliente server-only en `lib/area1/isp-advanced-client.ts`, destino fijo `https://isp.internetpanel.net/api`. Lista cerrada de 12 operaciones semánticamente de lectura. GET sin cuerpo, sin redirecciones, sin caché, máximo 45 segundos/10 MiB y dos peticiones concurrentes. Dos reintentos solo para errores transitorios, nunca 401/403 ni errores de aplicación con HTTP 200. No usar credenciales ni formatos del cliente ISP legado.

Solo `VERCEL_ENV=preview`, `VERCEL_GIT_COMMIT_REF=staging`, sandbox y DSN aislada. Interruptor específico `ISPGESTION_ADVANCED_STAGING_READ_ENABLED=1` únicamente Preview/staging. No cambiar `FINANCE_EXTERNAL_ACTIONS_DISABLED`, las puertas de importación/vínculos ni las variables de Production.

## Superficie existente, sin nuevas ACL

`GET /api/cron/rentabilidad-daily?diagnostico=isp-avanzada` añade una rama explícita de diagnóstico al endpoint existente. Conserva el Bearer nativo `RENTABILIDAD_STAGING_CRON_SECRET`, verifica la BD/usuario reales y el superadmin activo configurado como actor del cron. Rechaza sesiones/cookies y actuación. Esta rama retorna antes de `runRentabilidadDaily`; no se ejecuta el job, no se importa nada, no hay recálculo ni escrituras de negocio. Las llamadas normales sin el selector siguen intactas.

No se añade una ruta, excepción de middleware, descriptor baseline, adopción de permisos, sesión de Víctor ni actor nuevo. Las cuatro credenciales ISP/Access son Sensitive en Vercel y solo se utilizan en memoria dentro de su runtime; no se descargan al sandbox.

## Pruebas y límites de evidencia

Baterías aisladas: cliente y diagnóstico; mocks sin HTTP/BD reales. Pruebas remotas contra `/healthz`, rutas inexistentes y métodos rechazados en `/healthz`; no invocar funciones GET mutadoras para demostrar el rechazo. Las pruebas locales del script acreditan su whitelist documental completa; no equivalen a inspeccionar la configuración instalada del VPS.

Muestras API paginadas: hasta tres registros, páginas 0–2 para contrastar la base no documentada. No atribuir a la muestra los totales de la API. Catálogos o servicios sin paginación documentada quedan sujetos al límite de tamaño. `/api/facturacion` son cuotas y conserva `fecha_din` literal; no equivale automáticamente al facturado real del XLSX. La comparación es de identidades/campos acreditados, con diferencias de fecha 24/11→30/11 expresas.

Sin migraciones, datos CRM/Rentabilidad nuevos, calendarios, correo, Brevo, HubSpot, Azure, perfiles, bancos o producción. El historial de desarrollo debe registrarse en staging al finalizar, deduplicando el commit automático.

## Contraste real y evidencia adicional

El primer despliegue `cb0143bf` quedó READY y confirmó Access/healthz/rechazos del puente. Las diez muestras iniciales (cinco consultas, páginas 0 y 1, mostrar 3) devolvieron rechazo `ISP_ADVANCED_RESPONSE_INVALID` del lector. No se interpretan como cero clientes, ni como Basic/IP correctos, ni como fallo de protección de origen ISP.

Se añade evidencia minimizada al error: código HTTP real, clase de Content-Type/JSON, longitud, nombres estructurales acreditados o marcadores anónimos y detección booleana de error de autenticación. Nunca se devuelve el texto del error, HTML, cabeceras, credenciales, valores del JSON ni claves desconocidas que pudieran contener nombres. El parser continúa cerrado; no se relaja para hacer pasar la prueba. Se distingue también el número de registros recibidos de los proyectados a la muestra.

## Formato real acreditado el 30/11 a las 20:11

Clientes y facturas avanzadas responden HTTP 200 con un array JSON estricto de tres registros, pero declaran `Content-Type: text/html`. Esta es la causa comprobada del rechazo inicial, no una prueba de credenciales erróneas. Se admite ese encabezado observado exclusivamente para el host fijo: se mantienen JSON.parse, extracción estricta, reconocimiento de errores y todos los límites. Una página HTML real o un JSON de error sigue rechazado, sin reintentos.

La prueba `modo=familias` recorre doce paths fijos con Service Token pero SIN Basic; cancela y no conserva sus cuerpos. Acredita qué rutas atraviesan nginx, no el éxito funcional ni datos de cada endpoint. Se combina con las negativas inofensivas y las pruebas del script; no declara inspeccionada la configuración real del VPS. La muestra mantiene la capitalización original de campos acreditados sin exponer NIF, emails, nombres o datos bancarios.
