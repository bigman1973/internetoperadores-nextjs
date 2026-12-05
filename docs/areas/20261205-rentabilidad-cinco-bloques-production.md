# Rentabilidad: cinco bloques públicos — 05/12/2026

## Autorización y origen

Orden escrita de Víctor del 05/12/2026, 13:27 CET: validar los dos subgrupos de Instalaciones en staging y publicar Rentabilidad en cinco bloques con copia nueva verificada, PR normal con checks verdes y rollback preparado. Esta candidata mínima parte de `main` `b7824f1d1e0797ac38bd3acadd0b21f89fae8635`; no es un merge general de staging. Se conserva la protección de main y se exige el check nativo `areas/publicacion`. La orden concreta permite preparar su rama de release; el trabajo restante sigue en staging.

Staging validado y READY: `47bf9f2ad0a5db5c6062fba789ae01357f599b2d`. El ensayo de lectura real conserva las huellas de origen y los importes previamente aceptados, demuestra la partición exacta mensual y acumulada de Instalaciones y la misma matriz anual para cualquier mes seleccionado. Humo anónimo sin 5xx, sin crear usuarios ni sesiones.

## Delta permitido

Se añaden motor derivado de cinco bloques, lector de SELECT cerrados, DTO allowlist de agregados, presentación y Excel agregado (Mensual, Acumulado, Fuente/cobertura). Instalaciones se divide en «Instalaciones Draxton» e «Instalaciones resto de clientes»; la suma de ambos es el bloque, no ingreso adicional. Las cuotas recurrentes y Mayorista no cambian por la partición. La identidad Draxton procede del censo nativo de sociedades y del mapa nativo de cliente ISP.

Costes sin dato no son cero. Los ingresos sin coste completo siguen visibles y pesan en el total, pero quedan excluidos del margen calculable, con su importe y etiqueta. Los costes estimados y la bolsa pública mensual estimada conservan sus etiquetas. El acumulado suma los meses al céntimo y la comisión comercial se incluye una sola vez en el coste agregado del módulo Draxton.

Se conserva intacto el cálculo/rebuild nativo de main, la lectura privada, autenticación, permisos, readonly persistente del cliente, guardas POST/recalcular/sincronizar y precedencia de la publicación pública existente. El modo contratado conserva su presentación anterior. El único añadido al core mensual de Facturación es una función pura de identidad Mayorista que no modifica ningún cálculo ni llamada existente.

Fuera: editores, materiales, vista granular, devengos nuevos de staging, escritura ISP, sincronización, cron, scheduler, variables, correo, Brevo, Azure, perfiles, bancos, cobros, contratos, nóminas y DDL. No se cambian schema/migraciones, paquetes, lockfile, configuración, workflows ni runner de áreas.

## Matriz pública anual Production

Las fotos históricas Production no contienen la matriz de costes públicos de staging. No se importan fotos de Stage ni su grafo privado. Un preparado nativo, en una transacción RepeatableRead READ ONLY autorizada de SUPER_ADMIN, proyecta exclusivamente doce meses públicos de costes y fuentes de Production. El grafo privado permanece en memoria y no se guarda. El carrier usa esquema cerrado, huella canónica, fuentes REAL identificadas y flags explícitos: comisión incluida, Internet Draxton y bolsa compartida excluidos del agregado de externalización para no duplicarlos.

La publicación posterior al READY del código sólo añade `batch.businessBlocksPublicYear` dentro del envelope público existente. Conserva referencias, fotos octubre/noviembre, sus hashes y las demás claves batch. Requiere manifiesto sellado, SHA candidato, head CAS y pin de 18 tablas de origen; deriva si cambia cualquiera. Un único INSERT append-only en `rentabilidad_publicaciones_analiticas`, sin config, fotos ni fuentes escritas. Repetición: cero escrituras. Rollback: append del payload anterior exacto, nunca DELETE/UPDATE. El writer sólo se usa por el operador offline autorizado en esta tarea; no se importa por HTTP/SSR y no crea ni simula sesiones de Víctor.

El código es compatible antes de añadir el carrier: ausencia = informe legado con aviso; carrier inválido = rechazo cerrado. El lector Production exige entorno/DSN exactos, identidad SQL y READ ONLY antes de consultar fuentes. Sólo usa el carrier público cerrado, proyecciones nativas y precedencia de las dos fotos ya publicadas; no lee tablas privadas, personal o nóminas ni recurre a Stage.

## Evidencia y protocolo de publicación

Copia nueva `20261205cinco`, 05/12 12:46:49–12:49:44 UTC: 101.991.248 bytes, 253 tablas, restauración local ejecutada, todas las tablas comparadas desde el mismo snapshot exportado READ ONLY, cero diferencias. SHA-256 del dump: `91fafd36c130dbd8d32379fb5ef413d9cc1f206eb071932fb59051676ab25827`. El dump y los recibos completos son privados.

La batería de esta candidata contiene 268 pruebas PASS sin skips/TODO, incluida regresión de guards main, lector, DTO, subgrupos, costes y publicador. El control local de áreas pasa con migraciones intactas y 17/17 suites puras; conserva `publishAllowed:false`, no se presenta como autorización de release. No se introduce excepción al comprobador de migraciones.

Antes del push se exige `pnpm build` limpio con dependencias propias y las versiones/configuración existentes. Antes del merge: ensayo PostgreSQL real exclusivamente local del INSERT, replay, aborto transaccional, lector y rollback; PR normal y checks reales verdes sobre SHA exacto; reconfirmar main y el deployment previo READY. Antes del INSERT público: código Production READY, recibos coherentes, manifiesto y pin sin deriva. Ante fallo nuevo se detiene la publicación; la vuelta atrás corresponde a fallos del despliegue, no a diferencias informativas Stage/Production. Las verificaciones posteriores comparan fuentes/config/fotos y agregados. El humo autenticado y las capturas corresponden exclusivamente a Víctor/Claude con la sesión existente.

## Materiales ISP: entrega independiente sólo en staging

El preset cerrado `material-v1` de siete campos se probó realmente por el puente en staging, sólo GET, sin cambiar nginx. Las quince INST objetivo se localizaron por número, fecha y base. La respuesta saneada no contiene líneas en los contenedores reconocidos; no hay `precio_costo` utilizable ni coste inventado. El diagnóstico del formato inesperado se mantiene separado: no se afirma que ISP nunca pueda devolver líneas y no se amplía por ello esta publicación Production ni se suma material a compras dos veces.
