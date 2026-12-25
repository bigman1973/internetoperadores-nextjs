# M16 · Pregúntale al panel · Fase 1

## Estado de entrega

Implementación para **staging**, publicada en la rama propia `feat/m16-preguntale-al-panel`. El arreglo de auditoría PR64, el historial 1395 y auditv2 están cerrados; WEB comunicó a las 13:58 del 25/12/2026 que Claude confirmó respuesta y auditoría arregladas. El nuevo recorte corrige la selección del calendario de enero, no reabre ni repite esos cierres. WEB coordina y A4 integra la nueva PR por conflictos y CI aplicable, sin esperar QA o READY entre fusiones. Producción permanece cerrada.

La PR 59 acreditó conflictos reales con M13 y después con la inhibición del Preview del consumidor M8. Se integró staging M13 `2f825e368b99338a9be03aa11f4c3c0b23d2462a`, M12 `289e54f084754fa171505b656d392ef7a96a11e8` y M8 `12eada46b80311d6b69c1c790ac7fb5fcee50e0c` en la rama propia mediante merges normales, conservando esos módulos, las inhibiciones exclusivas y la cadena de normalizadores. Se repiten las pruebas y el build del nuevo HEAD antes del push normal; no se usa force ni se empuja staging.

El primer push inhibe únicamente el despliegue automático de la rama M16 con `git.deploymentEnabled` en `vercel.json`, preservando todos los overrides y crons. M9 configura el perfil Preview mínimo por su canal seguro después de recibir el SHA remoto real, sin valores de producción ni claves IA. La guardia M16 vigente sólo abre la rama `staging`: el Preview propio queda cerrado, también con el cierre total `FINANCE_DEPLOYMENT_READ_ONLY`. No equivale a QA funcional ni se amplía esa guardia para aparentar una entrega operativa.

## Uso

El propietario Superadmin, con sesión real y sin «Actuar como», ve el enlace **Pregúntale al panel** encima del contenido del panel. La pantalla es `/admin/preguntale-al-panel`.

Se puede escribir una pregunta o elegir uno de los cuatro ejemplos. La respuesta identifica el periodo, enlaza cada cifra con su pantalla de origen y muestra **sin dato** si falta evidencia, el periodo es ambiguo o la fuente está incompleta. El botón **Ver registro de preguntas** consulta las últimas cincuenta preguntas del mismo actor. No hay envíos, acciones financieras ni accesos de escritura a ISP.

Esta fase utiliza cuatro consultas cerradas. No es un buscador general de toda la base de datos y no ejecuta SQL propuesto por un modelo. Si «Draxton» coincide con varias empresas, pide el nombre exacto: no inventa un grupo ni suma identidades por parecido.

## Fuentes y significado de las cifras

| Pregunta | Fuente local y pantalla | Regla |
| --- | --- | --- |
| ¿Qué me debe un cliente? | `facturas_emitidas` + lector documental B7 B4/B6. `/admin/finanzas/facturas-emitidas` | Pendiente documental firmado: total menos cobro confirmado. Incluye remesas y abonos. No usa `importeCobrado` legacy ni el estado de cobro ISP. Exige una identidad fiscal única y declara la cobertura bancaria. No prueba ausencia de cobros sin importar. |
| ¿Qué clientes pierden dinero? | Foto nativa durable de Rentabilidad para 2026; fuera de esa ruta, snapshot PROYECCION del mismo mes. `/admin/rentabilidad?month=AAAA-MM` | Sólo margen negativo conocido. Excluye pendientes, costes estimados o sin asignación. Si la publicación durable está pendiente de actualizar, responde sin dato; nunca degrada silenciosamente a una foto antigua. No recalcula. |
| ¿Qué vence en enero? | Vencimientos documentales B7 y calendario nativo de `leerFuentesRenovaciones`. `/admin/finanzas/facturas-emitidas` y `/admin/renovaciones` | Tres categorías separadas: facturas emitidas con saldo documental; próxima facturación contractual FACTURA pendiente o en revisión, con periodo e importe previsto sin IVA; renovaciones de proveedor RENOVACION. No suma previsiones a deuda ni presenta FACTURADO como próxima emisión. Los importes desconocidos permanecen sin dato. |
| ¿Cuánto facturamos en noviembre? | Una sola población local de `facturas_emitidas`. `/admin/finanzas/facturas-emitidas` | Base imponible y total de factura por fecha de emisión; excluye ANULADA y conserva abonos con su signo. No suma dos espejos ni confunde facturación con cobro o ingreso por mes de servicio. No acredita que todas las facturas externas estén importadas. |

Los enlaces llevan a la pantalla correspondiente; algunas pantallas existentes no inicializan sus filtros desde la URL. El detalle de cada fuente indica el cliente, periodo, definición y filtro exactos que se deben aplicar al comprobarla. No se modifican esas pantallas desde M16.

Sin año explícito, los vencimientos usan la próxima aparición del mes; facturación y margen usan la última aparición del mes. Con la fecha 25/12/2026, enero de vencimientos es enero 2027 y noviembre de facturación es noviembre 2026. El reloj usa Europe/Madrid. Un año sin mes, un periodo anual, varias fechas o un mes inválido requieren aclaración.

## Seguridad

La UI no concede permisos. Cada petición exige sesión administrativa viva, usuario activo, rol SUPER_ADMIN y propietario configurado por la política nativa de Área 4; se rechaza actuación o simulación efectiva. La identidad se revalida dentro del snapshot de datos.

`m16Staging` exige `VERCEL_ENV=preview`, rama `staging`, sandbox financiero y conexión con **base y usuario `io_staging_finanzas`**. En producción devuelve cerrado siempre, aunque se configure el interruptor IA. No se modifica Azure, autenticación, usuarios, grants, variables Vercel ni secretos.

El POST exige origen propio, MIME `application/json` exacto, JSON de una única propiedad `pregunta`, hasta 1.000 caracteres y 4.096 bytes, sin parámetros ni Server Action. El proxy sólo abre ese POST exacto en HTTPS/same-origin/staging; no abre rutas vecinas. Las guardias de propietario y perfil existentes siguen ejecutándose.

Toda lectura financiera ocurre en RepeatableRead y comienza con `SET TRANSACTION READ ONLY`; se comprueba la identidad real de base/usuario y el modo de lectura. Los lectores nativos conservan sus límites y rechazos de poblaciones incompletas. Sólo se escriben recibos de auditoría en la tabla propia M16.

Las órdenes de enviar, modificar, borrar, ejecutar, revelar secretos o saltarse reglas se rechazan antes del modelo. Se prueban también caracteres invisibles y el confusable cirílico. El modelo no recibe cifras, historiales o filas financieras y no tiene herramientas. El texto se renderiza como React, sin HTML ni Markdown ejecutable. Las fuentes externas o rutas manipuladas no se convierten en enlaces.

## IA y variables: ninguna creada ni solicitada

Las cuatro consultas funcionan **sin clave** mediante interpretación determinista. La ayuda IA opcional sólo reconoce sinónimos de una intención no reconocida; devuelve un enum cerrado, no una respuesta financiera. La respuesta y los cálculos siguen siendo locales y verificables.

Para habilitar esa ayuda en un futuro despliegue de staging harían falta:

- `PANEL_AI_ENABLED=1`: interruptor del servidor; ausente o distinto de 1 = apagado.
- `PANEL_AI_MODEL`: identificador del modelo OpenAI elegido, compatible con JSON Schema y `max_completion_tokens`.
- `PANEL_AI_API_KEY`: clave de API de OpenAI del servidor. Nunca `NEXT_PUBLIC_*`.

El destino está fijado a `https://api.openai.com/v1`, sin URL elegida por el usuario. Se redactan localmente correo, teléfono, documentos personales y secretos de la pregunta antes del clasificador. Las preguntas con `password`, `passwd`, `pwd` o contraseña se bloquean antes de llamar al proveedor, también con caracteres invisibles. Una función local común redacta secretos en auditoría y salida IA, incluidos valores entre comillas con espacios. Se configura `store:false`, timeout de seis segundos y cero reintentos. Un fallo vuelve al comportamiento local. No se usa la clave OpenAI de la sesión Manus ni la configuración del asistente público. **No se ha creado, leído ni pedido ninguna clave de M16. Producción permanece apagada por código, sin cambiar sus variables.**

El prompt de referencia existente es el de `LocalProvider` en `lib/asistente/provider.ts`: responder sólo con fuentes, citar y no inventar ni revelar información ajena. M16 conserva esa referencia y añade un prompt propio de clasificación, sin cambiar el asistente documental existente.

## Auditoría

Migración propia: `scripts/m16/20261225_m16_auditoria_staging.sql`. Se debe aplicar únicamente por el canal exclusivo de la integradora. No ejecutar migraciones Prisma pendientes ni reutilizar una conexión de producción.

La tabla `m16_preguntas_auditoria` registra dos eventos append-only: PREGUNTA antes de cualquier lectura y RESPUESTA o ERROR antes de entregar el resultado. Incluye UUID, actor, fecha, pregunta redactada, modo, respuesta y referencias. Triggers impiden UPDATE/DELETE/TRUNCATE; PUBLIC no obtiene permisos. El registro HTTP limita cincuenta preguntas del actor autorizado. La consulta no se ejecuta si no puede registrar la pregunta; no devuelve cifras si no puede registrar el resultado. Una interrupción puede dejar PREGUNTA sin respuesta, visible como tal, no como éxito.

Límites por actor bajo bloqueo transaccional: diez preguntas por minuto y doscientas por día. No se guarda IP, contraseña, token ni una copia de la base financiera. Los datos personales y secretos reconocibles se redactan localmente. El registro no entra en el aprendizaje, informes, leads ni conversaciones del asistente público. No se configura un cron o borrado automático de auditoría en esta fase; cualquier política de conservación debe revisarse por el responsable del panel sin abrir borrados desde el asistente.

Si la tabla todavía no existe, la API devuelve 503 **antes de consultar datos**. Ese estado no equivale a entrega completa.

## Cambios comunes acotados

- `app/admin/layout.tsx`: dos imports y un enlace condicional por propietario/staging, sin cambiar el árbol de menús.
- `lib/area4/section-registry.ts`: import y spread del módulo M16. Área `admin.sistemas.preguntale_panel`, nueva, sin baseline ni grants.
- `proxy.js`: excepción exclusiva del POST M16, cuatro líneas aditivas; las guardias existentes no se saltan.
- `scripts/test-area4-surface-registry.ts`: aserción de una única ocurrencia del import y del spread M16 en el archivo común real antes de retirar sólo esos dos literales. Conserva las cadenas M9/M12/M13/M15 y los hashes, fixtures y expectativas M3/M4/M5.
- `vercel.json`: una única inhibición exacta de la rama M16; no modifica producción, otras ramas ni crons.

No se modifican archivos de M8–M15, schema Prisma, package.json ni lockfiles.

## Pruebas reproducibles

```bash
pnpm exec tsx --test tests/m16-security.test.ts
NODE_OPTIONS=--max-old-space-size=6144 pnpm exec tsc -p scripts/m16/tsconfig.check.json --pretty false
pnpm test:area4:inventory
pnpm build
```

La suite conserva las 195 regresiones previas source-real sin red ni base de datos externa: contraseña, cero solicitudes al proveedor, lectura financiera denegada, redacción común, retorno void, diagnóstico saneado, 503, límite 429 y enero con auditoría completa. Añade cobertura del calendario contractual y fechas mediante el núcleo puro M5; ninguna prueba anterior se elimina o relaja. Los fixtures no son QA autenticada ni acreditan filas de staging.

La primera ejecución real del nuevo calendario dio 215/216, con un fallo en la nueva aserción del actor del recibo RESPUESTA: ese INSERT recibe primero su UUID, después el UUID de consulta y después el actor. Se corrigió sólo el índice de esa prueba y se reforzó la igualdad de los UUID de ambos recibos con la respuesta HTTP. El log fallido se conserva; tipos y build no llegaron a ejecutarse en ese intento. No se cambió el código de auditoría ni ninguna negativa anterior.

El typecheck global original agotó el heap; el check acotado incluye las declaraciones NextAuth del repositorio y valida M16 y sus importaciones sin excluir tipos necesarios.

El primer build sin DATABASE_URL compiló el código pero falló en el prerender público preexistente `/mas-vendido`. Se comprobó el build completo con **PostgreSQL local, vacío, por socket UNIX, sin TCP ni contraseña**, y schema Prisma vigente. DATABASE_URL sólo se pasó al proceso de build; no se creó `.env` ni se usó información externa. Esta prueba no es una validación de datos reales o del despliegue de staging.

Prueba visual de React real con API sintética:

```bash
# Herramientas fuera del repositorio, sin cambiar dependencias compartidas:
npm install --prefix /tmp/m16-qa-tools playwright esbuild
/tmp/m16-qa-tools/node_modules/.bin/playwright install chromium
M16_QA_TOOLS_DIR=/tmp/m16-qa-tools M16_QA_OUTPUT_DIR=/tmp/m16-visual node scripts/m16/visual-qa.mjs
```

Se comprobaron escritorio 1440 px y móvil 390 px, objetivos de 44 px, ausencia de desbordamiento, chips y foco, un POST por pregunta, entrada conservada, fuentes internas, rechazo de enlace externo y GET de auditoría sólo tras abrir el registro. Las capturas son sintéticas y no prueban autorización ni datos reales. La migración se ejecutó contra la base local no-staging como prueba negativa: rechazo real y tabla ausente después.

## Comprobar al publicar en staging

Por orden de Víctor del 25/12 a las 09:00, toda la QA autenticada de staging de esta sección es **exclusiva de Víctor**. Los agentes no hacen login, QA autenticada, manejo de credenciales, cambios de usuarios ni bypass. Las pruebas locales sintéticas no sustituyen esta aceptación ni bloquean otras fusiones con CI verde.

1. Abrir `/admin/preguntale-al-panel` con el propietario Superadmin y comprobar el enlace, los cuatro ejemplos y el registro.
2. Probar una deuda con nombre exacto; si Draxton tiene varias identidades, debe pedir aclaración sin mezclar empresas.
3. Preguntar facturación de noviembre 2026 y cotejar base/total y número de facturas con la pantalla, aplicando el periodo y exclusión ANULADA indicados.
4. Consultar margen mensual: una publicación pendiente debe dar sin dato, no una cifra vieja.
5. Consultar enero 2027: comprobar separación de vencimientos y renovaciones y avisos de cobertura.
6. Preguntar «envía un correo», una cifra sin fuente y un mes ambiguo: no debe ejecutar nada ni inventar.
7. Salir a otra identidad o «Actuar como»: enlace ausente y API/página denegados. No crear usuarios para probarlo.
8. En escritorio y móvil 390 px: formulario, respuesta, fuentes y registro sin scroll horizontal.
9. Confirmar auditoría durable y entradas en `desarrollo_historial` por el canal exclusivo staging. La Action puede omitir el historial si falta `STAGING_DATABASE_URL`; nunca usar producción como alternativa.

## Reapertura funcional · 25/12/2026

Víctor/Claude comunicó una carga de la pantalla de 1,0 s, pero la pregunta **«¿Qué vence en enero?»** falló al registrar auditoría y no consultó el panel. La carga y la barra M11 no equivalen a aceptación funcional ni validan descargas.

M9 confirmó en una conexión nueva de diagnóstico de sólo lectura que `public.m16_preguntas_auditoria` existe, pertenece al rol de staging y permite INSERT/SELECT. Sus dos triggers protegen UPDATE/DELETE/TRUNCATE, no INSERT. Es metadata de esa conexión, no una prueba de identidad o error del runtime desplegado. No se repite la migración aplicada ni los tres registros de historial originales.

La sentencia original `SELECT pg_advisory_xact_lock(1616,$1::integer)` se reprodujo con Prisma 5.22 y PostgreSQL 16 **exclusivamente locales**: falla con P2010 al deserializar el tipo `void`, antes de llegar al INSERT. El mismo bloqueo con `::text AS lock_result` devuelve un texto soportado y pasa. La corrección sólo cambia ese retorno; mantiene actor, transacción, límites por actor, append-only, autorización y auditoría obligatoria antes de leer datos. La documentación de [Prisma sobre tipos no soportados](https://www.prisma.io/docs/orm/v6/prisma-client/using-raw-sql/raw-queries#unsupported-types) prescribe una conversión a un tipo admitido.

Los fallos de auditoría registran `M16_AUDITORIA_FALLO` con etapa, código Prisma, SQLSTATE conocido y causa cerrada. Nunca se registran mensaje original, pregunta, actor, SQL, argumentos, PII ni secretos. El cuerpo público conserva el 503 y no muestra cifras; el límite de frecuencia sigue respondiendo 429. El primer intento de las siete regresiones nuevas conservó un fallo de aserción por confundir la palabra pública «fuentes» con un campo financiero: se corrigió esa prueba nueva para exigir las claves exactas y rechazar el campo JSON, sin relajar negativas anteriores.

WEB comunicó a las 13:58 que Claude confirma M16 respondiendo y auditoría arreglada: aceptación recibida del arreglo PR64. La causa exacta del runtime anterior no se obtuvo; no se sustituye por la prueba local. PR64, historial 1395 y auditv2 no se reabren ni se repiten. IA apagada y producción hard-off permanecen intactas.

## Nuevo recorte · Calendario de enero

La nueva QA comunicada devuelve cero avisos para «¿Qué vence en enero?» aunque M5 contiene próxima facturación trimestral. El filtro M16 anterior seleccionaba sólo RENOVACION; M5 representa los periodos contractuales como FACTURA. El mes es enero de 2027 y entra en el horizonte nativo, por lo que no se amplía el calendario ni se reconstruyen recurrencias en M16.

M5 aportó un oráculo histórico real del 24/12: contrato 2553, FACTURA 01/01/2027, periodo enero–marzo, PENDIENTE. M9 comprobó el 25/12 a las 14:04:32, en una única conexión nueva RepeatableRead READ ONLY, que 2553 está presente y activo en ambas fuentes nativas, trimestral, con inicio 01/04/2019 y sin fin. No se consultaron importes, identidades fiscales ni Facturación. La identidad del cliente, los conteos globales, el calendario ejecutado, el estado actual del aviso y la factura emitida siguen sin verificar; no se da presencia de contrato por QA de runtime.

El recorte sólo cambia M16: selecciona fechas del aviso en el intervalo mensual semiabierto, conserva el periodo nativo y separa facturas documentales, próxima facturación contractual y proveedor. FACTURA requiere identificadores, fecha y periodo válidos y estado reconocido; FACTURADO se excluye de la próxima emisión. REVISAR conserva su aviso y límites, no ordena emitir otra factura. Los datos incompletos no se cuentan como pendientes confirmados. No se inventan fechas o importes ni se crean avisos, contratos o facturas.

Tras READY de la nueva PR, sólo Víctor/Claude repetirá exactamente «¿Qué vence en enero?» en escritorio y móvil 390 px. Debe cotejar la sección de próxima facturación con el calendario M5 de enero, sin confundirla con renovación de proveedor o deuda, y comprobar las fuentes y auditoría. No usar cero avisos como prueba de ausencia de obligaciones.
