# Área 3 · Resumen rápido de Rentabilidad · 05/12/2026

## Orden y alcance

Víctor autoriza por escrito a las 16:41 CET publicar exclusivamente el resumen rápido de Rentabilidad, con paridad exacta, copia nueva, PR normal con checks verdes y rollback. La candidata parte de main aceptado `d22a4b4988475767c088d284a90c53acad95d8e2`. No integra staging en bloque. El refresco y las propuestas nuevas de material quedan sólo en staging. La nueva decisión sobre licencias se registra separadamente: esta publicación de rendimiento no cambia ninguna cifra, regla, fecha fiscal o criterio financiero aceptado.

El primer SSR conserva la autorización viva y entrega sólo un DTO público agregado precalculado del mes y acumulado. Detalles, alertas, fuentes y Excel se cargan bajo demanda con los permisos actuales. El cliente rápido es siempre de sólo lectura; Contratado y el GET legado conservan su código y restricciones. No se amplían los escritores de fuentes ni se recalcula desde el GET.

## Persistencia separada y validez

Migración nueva y aditiva `20261205_164100_area3_rentabilidad_fast_summary_production`; SHA-256 `0959b86f33611f4bde843b996cc258458f09f853be27a34f53b8a57e8e73faf1`. Aplicación explícita y transaccional de ese único archivo, nunca `prisma migrate deploy` global. Objetos propios `rentabilidad_production_fast_revisions` y `rentabilidad_production_fast_summaries`; no se modifica la migración de staging.

Diecinueve triggers BEFORE statement ALWAYS cubren las dieciocho tablas del pin Production aceptado y su publicación analítica. Invalida también cambios privados sin transportar costes individuales. La preparación lee los doce meses en RepeatableRead READ ONLY mediante el motor y carrier Production existentes; preserva el pin completo de dieciocho tablas. El publicador cache-only comprueba actor 3 existente, owner activo, no suplantación, DSN/identidad exactos, barrera advisory y CAS de revisión/publicación/pin antes de cualquier INSERT. Sólo añade caché; no copia fuentes, material ni grafo privado. La repetición idéntica no altera filas existentes.

El GET comprueba instalación, cobertura real de los diecinueve triggers, revisión y metadatos de la publicación, y valida el DTO sellado. No lee el pin completo ni los payloads de fotos/publicación en cada hit. Miss o revisión sucia conserva el fallback legado; corrupción rechaza. No hay sesión inventada, HTTP a ISP, nueva automatización ni credencial en el código.

## Protocolo y retorno

Copia nueva `20261205resumenpre`, restaurada localmente: 253 tablas, 320.019 filas, cero diferencias; 102.901.109 bytes, SHA-256 `349c7291cf5a39d70ae6cf287ee8f36541e414b3aa962672f1fcddff984e28c5`. Dump y recibos completos privados. Antes de publicar se exige ensayo real del SQL sobre restauración local, paridad mensual y acumulada, build limpio con dependencias propias sin upgrades y check real `areas/publicacion` del PR. No se añaden excepciones al comprobador de áreas ni se modifican workflows, paquetes, lockfile o schema Prisma.

Rollback fijado: `dpl_7Butc2HoFahnpkwpnrFVcCmCXPqN`, main `d22a4b4988475767c088d284a90c53acad95d8e2`, READY y alias Production comprobados a las 16:42 y 16:51 CET. Ante fallo nuevo se detiene la publicación; rollback para fallos del despliegue, no diferencias informativas. Los objetos aditivos pueden permanecer sin servirse al volver al despliegue anterior; no se incluye retirada destructiva automática.

Referencia aceptada noviembre: ingreso 63.208,97 €, margen antes de personal 17.753,80 €, después 9.166,20 €, acumulado enero–noviembre 332.228,32 €. No se cambian estos importes por la decisión nueva sobre licencias. No se tocan fuentes financieras, publicación analítica aceptada, ISP, bancos, cobros, contratos, perfiles, variables, scheduler, correos, Brevo ni Azure.

Las pruebas locales entregadas por desarrollo suman 137 PASS sin skips. La validación final de build, SQL real, datos, PR, READY y humo se recoge tras su ejecución. Las medidas nativas de BD no se presentan como latencia HTTP: Víctor/Claude medirán la carga con su sesión existente tras el aviso READY; no se crean usuarios ni sesiones.
