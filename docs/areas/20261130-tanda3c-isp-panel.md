# TANDA 3c · importación ISP→CRM por panel

## Autorización y límite de entrega

Víctor aprobó por escrito «sí por favor», comunicado por Claude el 30/11/2026 a las 12:46 CET. La candidata parte exclusivamente de Main `282e744b22a340543916eae58e39304254924553`. El encargo autoriza código, pruebas, staging y PR a Main; exige parar antes de publicar. No autoriza aplicar cargas, confirmar vínculos, cambiar configuración ni perfiles.

## Única excepción nueva

Solo el POST exacto `/api/admin/crm/isp/importar` con runtime `VERCEL_ENV=production`. Se exige `AREA1_IMPORTACIONES_PRODUCCION=1` literal. Ponerla a `0` y redesplegar cierra de nuevo la página, el handler y esta excepción. No existe un nuevo interruptor.

La base debe ser PostgreSQL en `yamanote.proxy.rlwy.net:34880`, usuario `postgres`, base `railway`, validada con el comparador nativo `financeEnvironment`. No se admite sandbox de staging ni ninguno de los dos interruptores de solo lectura activo. Se reutiliza la identidad canónica viva del Área 4: propietario `SUPER_ADMIN` activo, nunca «Actuar como». La petición necesita HTTPS y Origin idéntico al de la página. Consultas, rutas normalizadas, rutas vecinas y acciones de servidor no heredan la excepción.

El cuerpo multipart conserva el decoder de staging, sin modificarlo: campos únicos y conocidos, fichero XLSX de hasta 4 MiB, cuerpo de hasta 4 MiB + 64 KiB. Además se exige explícitamente `consultarBrevo=0` y SHA-256 de los **bytes reales del fichero**, tanto en Simular como en Aplicar:

```text
b698aa6fa64d8bab890f01fd6fe8417982d656aef27b5994f2ad327409f4c3f2
```

Aplicar conserva `confirmacion=APLICAR` y `hashEsperado` nativos. La excepción verifica también que ese hash coincide con el fichero autorizado, antes de despachar al handler. El handler repite entorno, origen, propietario, SHA y Brevo antes de leer bajas, parsear o planificar. El cuerpo original sigue intacto tras el proxy.

## Qué permanece intacto

No se modifica el helper de staging ni sus condiciones. No se abre HubSpot ni ninguna confirmación manual o en bloque de vínculos. No cambian registro de superficies, ACL, parser, planificador, aplicador, protección de origen ISP, transacción ni recibo append-only nativos. No se añade migración ni excepción de migraciones. No se cambia el workflow `areas/publicacion`: se añade la nueva suite al catálogo de pruebas ya utilizado por su batería local.

Las propuestas resultantes quedan pendientes. La autorización de esta excepción no aprueba un número de propuestas ni la aplicación: Claude debe revisar la simulación nativa y Víctor decidir cuándo pulsar Aplicar. La referencia local 703 del 29/11 no se presenta como simulación HTTP de Production.

## Evidencia de pruebas y límites

La nueva batería carga helper, proxy y handler reales en VM con identidad y BD de memoria. No crea sesiones reales, no llama a ningún endpoint remoto ni a proveedores. Las regresiones nativas de importador/recibo/wiring se ejecutan separadamente; el código de esos módulos no cambia.

El XLSX auténtico contiene datos personales y no se añade a Git. En CI, el positivo usa una fixture sintética con un adaptador SHA limitado a esos bytes; los negativos de otros bytes usan criptografía real. Esa prueba acredita el control de acceso y comparación, no la huella de un fichero auténtico. La prueba local adicional con `TANDA3C_AUTHORIZED_XLSX_FILE` comprueba la huella real del original y ejecuta los positivos con criptografía real, sin exponer filas personales en la salida.

Los builds se ejecutan en worktrees sin archivos env, con entorno hijo aislado y proveedores ficticios en loopback. El prerender público requiere sus SELECT existentes: se usa únicamente la BD aislada de staging con default_transaction_read_only=on impuesto a todas las conexiones. No hay migraciones, cargas ni acceso Production durante build. Una preview READY o un check CI verde no equivalen a aceptación HTTP autenticada en Production.

## Historial y publicación

Commit convencional `fix:` y push de staging permiten el historial automático existente. No se ejecuta DML manual de historial ni de negocio en esta entrega. La cronología anterior se conserva. Candidata, staging y PR deben quedar identificados por SHA y estados comprobados; Main no se modifica ni se mezcla el PR sin una nueva orden escrita de publicación.

## Cierre lateral del interruptor compartido

La revisión independiente detectó que en Main la puerta general también permitía POST manual `/api/admin/crm/isp/vinculos` y GET de `/api/admin/crm/hubspot/historial` al ponerse a `1`. Para respetar «sin HubSpot ni confirmación de vínculos», TANDA 3c mantiene esas vías explícitamente cerradas en Production, tanto en proxy como en sus handlers; la página de historial HubSpot permanece oculta. La lectura local de propuestas ISP sigue disponible. El bloque conserva su interruptor independiente, que esta entrega no cambia ni activa. Ninguno de estos cierres afecta staging.
