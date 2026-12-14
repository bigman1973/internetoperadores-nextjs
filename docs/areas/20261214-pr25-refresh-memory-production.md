# PR25 · corrección de memoria del refresco Production

## Autorización y alcance

Víctor autoriza el 14/12/2026 a las 23:51 CET la rama selectiva `release/pr25-refresh-memory-20261214`, basada en Production `bb5376ef8c4a000a9df3976aa927a6cb303d7fb3`, y publicar sólo si pasan todas las comprobaciones. PR normal hacia `main`, sin push directo ni bypass. No se incorpora staging completo ni otros desarrollos. Backup nuevo `20261214pr25memorypre`, restauración nueva aislada y comparación de todas las tablas antes del merge. La validación definitiva de esos pasos queda en los recibos privados y checks del PR, no se presume por este documento.

Sólo se cambia el hash canónico para calcularlo incrementalmente, la retención/copias del productor de presentaciones y el presupuesto explícito de 300 segundos de la ruta de conciliación. El timeout de publicación transaccional del candidato es 120 segundos; los plazos de lectura permanecen iguales. Pruebas y documentación acompañan el cambio. No hay migraciones, cambios de esquema, reglas nuevas, nuevas asignaciones ni cambios financieros. ISP sigue sólo lectura; sin usuarios, sesiones nuevas, Azure, correos, diario avanzado ni scheduler.

## Incidente y recuperación ya realizados

La primera decisión real de conciliación —Datos 101 VEN/066384, línea 0, 256,10 € al contrato 4744, sin regla— se confirmó antes del refresco. Vercel terminó el POST por agotamiento de memoria; las presentaciones antiguas ya no correspondían a la huella del evento nuevo y el lector devolvió MISS/503. El ensayo anterior no había certificado los límites de memoria/plazo efectivos de Vercel y Prisma.

A las 22:56 CET se recuperó la lectura publicando únicamente doce derivados actuales con el código exacto desplegado, sin rollback ni nuevo despliegue. Un evento humano exacto preservado; contexto, filas derivadas anteriores, 258 tablas nativas y catálogo intactos. Veinticuatro lecturas de servicio válidas. Noviembre conserva 63.208,97 € de ingreso y el total consolidado; 256,10 € pasan de estructura al coste del cliente. Esta recuperación no equivale a publicar el parche.

## Equivalencia y presupuesto observado en copia

El hash incremental conserva exactamente los bytes de `canonicalJson`, el orden de claves, bigint, valores inválidos y Unicode. La validación por fila conserva la normalización JSON, el aislamiento profundo, el sello y la cobertura. Las entradas mensuales comparten referencias sólo antes de proyectores que restauran/clonan antes de mutar. Cuando no hay capacidad anual intermensual, se proyecta y sella un mes antes del siguiente; con capacidad anual no nula se mantiene la orquestación completa anterior. No se atribuye a esta última rama el presupuesto de memoria medido para la rama nula.

La prueba anterior sobre la copia nueva restaurada 5546 reprodujo una sola vez la decisión real mediante Prisma 5.22 real y handlers reales con NextRequest y doble local de autenticación: POST 200, decisión guardada, presentación completa y sin recálculo pendiente, 139.849 ms; GET posterior 200, 669 ms. Pico observado del proceso Node y descendientes: 1.403,48 MiB RSS, sin superar el umbral del supervisor de 2 GiB ni el plazo total de 300 segundos. Old-space limitado a 1.536 MiB. Son mediciones locales por muestreo; no incluyen PostgreSQL servidor ni certifican CPU, memoria, middleware, transporte, concurrencia o tiempos de navegador/Vercel.

La comparación exhaustiva de doce informes y resúmenes detectó sólo tres metadatos temporales por mes: huella del historial cuyo evento de prueba se creó a otra hora, `preparedAt` y sello de resumen derivado. Cada huella se recalculó independientemente con el hash antiguo y el incremental a partir del historial exacto. Sellos completos y 24 lecturas finales PASS; cero diferencias financieras o metadatos sin explicar. Se corrigieron las comprobaciones propias sin repetir asignación ni refresco. Las 258 tablas nativas / 329.735 filas y catálogo de esa copia permanecieron idénticos; un evento, ninguna regla, contexto y usuarios intactos.

## Puertas de publicación

Antes de push/merge se requiere batería financiera completa, inventario de superficies, batería CI local, cero diagnósticos TypeScript propios y `pnpm build` con fuentes estables. Se conserva y declara cualquier diagnóstico global heredado; no se amplía `ignoreBuildErrors`. La release tiene sus propias dependencias bloqueadas y Prisma generado, sin symlink a otro checkout. Se exige backup nuevo restaurado con todos los hashes ROW/C exactos, incluyendo el evento humano, y checks normales verdes del PR. El ensayo de recuperación explícita en la nueva copia no puede añadir eventos ni aceptar fuentes obsoletas. Ante fallo de aplicación, huella o cifras, parar; los errores del lanzador local se corrigen sin repetir decisiones.

## Rollback preparado, no ejecutado

Destino anterior: commit `bb5376ef8c4a000a9df3976aa927a6cb303d7fb3`, deployment `dpl_12f5YhfD5SdFXQoDpVYiS3kDZM7d`. La vuelta atrás de este hotfix consiste únicamente en restaurar ese código/despliegue después de una nueva autorización explícita de Víctor; NO se ejecuta automáticamente.

**No hay SQL inverso para este hotfix. No ejecutar el DOWN de la publicación PR25 anterior:** borraría superficies que ahora contienen una decisión humana válida. El evento y las presentaciones son compatibles con ambos códigos porque hashes, versión, esquema y scope no cambian. Se preservan los datos y derivados recuperados. Volver al código anterior reintroduciría el riesgo de memoria en futuros refrescos, por lo que las cargas deben permanecer paradas hasta decidir la corrección.

## Verificación con la sesión existente

Tras READY y comprobaciones backend, Claude/Víctor verifican primero «Actualizar presentación» en Conciliación, sin repetir la decisión ya guardada, y abren Rentabilidad noviembre real. Debe terminar con presentación publicada, sin 5xx, manteniendo ingreso 63.208,97 € y la asignación de 256,10 € al 4744. Sólo después se prueba una nueva línea validada y se vuelve a leer antes de continuar con el resto. No se afirma humo autenticado ni medición de pantalla realizados por el agente.
