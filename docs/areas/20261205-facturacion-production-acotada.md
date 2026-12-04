# Facturación: candidata Production acotada — 05/12/2026

## Autorización y estado

Preparación independiente conforme a la autorización de Víctor del 05/12/2026 a las 00:05 CET, transmitida en esta tarea. La eventual corrección SQL/UI en Production y la carga de **324 facturas exactas** quedan condicionadas a Stage validado, una **copia NUEVA de Production restaurada y contrastada con 0 diferencias**, y un PR normal con los checks verdes. Esta preparación no acredita ninguna de esas condiciones externas ni constituye una declaración de Production Ready.

Base exclusiva: `origin/main` local `7849d9b838f99c625fa1ae66090380ff19e17b6f`. Se exporta con `git archive`, sin cambiar rama ni índice del repositorio compartido, y sin inicializar Git en la candidata. No se incorporan los trabajos ajenos de cinco bloques/materiales ni otros cambios de staging.

## Delta permitido

Los únicos archivos funcionales modificados reproducen exactamente el delta de `d29c47e926743f2f4ebd6982a437070abba46c25` respecto de su padre:

- `app/admin/facturacion/model.ts`: `syncText` sólo acredita «ISP sincronizado» con fecha válida y estado `COMPLETED`. El resto presenta un último intento, sin atribuirle una sincronización correcta.
- `lib/finanzas/sync-jobs/prisma-repository.ts`: el comentario de `counters` pasa de la plantilla SQL a TypeScript. Se conservan la consulta, sus parámetros y la semántica de contadores/errores. No se modifican la guarda ISP ni el tokenizer.

Acompañan únicamente `scripts/test-finance-sync-counters-isp-guard.ts`, el caso añadido a `scripts/test-facturacion-ui.ts` y este documento. El test UI conserva el fichero de main como base; éste coincide con el padre de d29c en ese fichero, por lo que no requiere arrastrar ninguna adaptación ajena. No se cambian migraciones, schema, variables, paquetes, lockfile, versiones ni configuración.

## Revisión del provider real de main

Se conserva sin editar `lib/finanzas/sync-jobs/providers/isp/isp-issued-invoice-provider.ts` y su ensamblado nativo en `assembly.ts`.

El inventario usa exactamente `GET facturacion`, sin payload, con `mostrar=5000`; una respuesta de 5000 o más falla cerrada como potencial truncamiento y no avanza el checkpoint. Un inventario de 324 está por debajo del límite, pero este hecho **no acredita** ni el inventario real ni la selección de 324 concretos. El scope servidor y el filtro delta pueden excluir registros: la igualdad de conjunto/identidades y cantidades debe probarse antes de cualquier carga. No existe en este cambio un selector nuevo ni un override del provider para forzar 324.

El ensamblado real comparte el provider entre Production y Stage de lectura, aplica el scope persistido y `filterIspChangedItems`, mantiene `allowExistingIdentityLink: false` y habilita el catálogo B4 de nuevas facturas en Production. El alta requiere actor B7 autorizado; conserva importes exactos, identidad ISP, auditoría y valores de cobro neutrales. Los desajustes siguen como `REVISAR`; no se deduce cobro ni se escribe en el proveedor ISP. Esta revisión estática no sustituye ensayos PostgreSQL, concurrencia, Stage ni B7 reales.

## Protocolo de validación local

Runner privado: `/home/ubuntu/rentabilidad-20261124/privado/20261205-counters-production-candidate-build.cjs`. Copia exacta a `/home/ubuntu/rentabilidad-20261124/build-facturacion-20261205`, instalación propia con el lockfile congelado y configuración/versiones de main. `prisma generate` se permite sólo en esas dependencias propias, como parte del postinstall/build original. No se ejecutan `db push`, migraciones ni comandos de aplicación de SQL.

Las firmas SHA-256 del conjunto fuente se comparan antes/después en candidata y build; se comprueba que el delta contiene únicamente los cinco archivos anteriores, y que el árbol dirty del repositorio compartido no cambia durante el ensayo. No se copian `.env` reales al árbol de build. El proceso `pnpm build` recibe únicamente la `DATABASE_URL` de Stage verificada por usuario/base, con `default_transaction_read_only=on` forzado; proveedores sin credenciales reales y URLs ficticias loopback. Las pruebas locales no reciben la URL real de Stage.

Se exige `pnpm build` de la candidata exacta antes de cualquier futuro commit/push, seguido de las 15 regresiones de contadores/guarda, 14 casos UI, pruebas offline ISP pertinentes y `pnpm test:areas --local-only`. Se espera el gate lexical de migraciones verde del main, sin excepciones nuevas ni relajación de gates. El informe privado registra resultados efectivos; este documento no anticipa un PASS. Un fallo nuevo detiene el runner sin corregir archivos fuera de alcance.

`--local-only` nunca es evidencia de release: mantiene `publishAllowed: false` y no valida la nueva restauración ni la batería API real. No se inicia carga de 324, no se accede a Production y no se hace commit, push, PR ni merge. Stage, backup/restauración, publicación externa y ejecución posterior corresponden al coordinador, que deberá volver a comprobar todas las condiciones de autorización sobre la candidata exacta.
