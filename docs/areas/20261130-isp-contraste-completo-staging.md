# ISP avanzado: contraste completo de lectura en staging

Autorización de Víctor transmitida por Claude el 30/11/2026 a las 21:35 CET: consultar octubre/noviembre de 2026, contrastar toda la población de clientes y contratos, diseñar la sincronización diaria en SIMULACIÓN, sin importaciones, producción ni escritura en ISP.

Se mantiene el lector de muestras con sus límites anteriores. El método separado `readComparisonPage` permite únicamente las cinco familias de contraste, páginas 0–200 y 100 filas por petición. Clientes y contratos no admiten periodo; facturación/cuotas, facturas avanzadas y efectos exigen exactamente `2026-10` o `2026-11`. No hay URL, método, headers, fechas ni tamaño arbitrarios. Se conservan host fijo, lista de doce operaciones, GET, timeout, límite de bytes, semáforo de dos peticiones y reintentos transitorios.

`modo=contraste` reutiliza exclusivamente la rama diagnóstica del cron existente, su Bearer de servicio, el actor SUPER_ADMIN vivo y los controles de Preview/rama staging/base y usuario aislados. Retorna antes de `runRentabilidadDaily`; no añade rutas ni modifica ACL, cookies, sesiones, variables o el cron. Los secretos ISP/Access siguen exclusivamente en runtime Vercel. Se devuelven solo escalares mínimos de negocio y hashes de identidad; no contraseñas, datos de contacto, domicilio, banco ni observaciones.

El extractor externo finito debe parar ante un error, páginas repetidas, solapamientos de identidad, fechas ignoradas o límite sin fin acreditado. Conserva el número de registros recibido y una huella de página; una página corta por sí sola no certifica completitud. Debe pedir la página vacía de terminación y releer las páginas de control. Las ausencias nunca se convierten en bajas, ni se sustituye la fuente local durante este diagnóstico.

Pruebas offline: `scripts/test-area1-isp-comparison.ts` y regresiones de `test-area1-isp-advanced.ts` / `test-area1-isp-advanced-probe.ts`. Sin HTTP/BD reales en esas pruebas. El diseño y los resultados del contraste se entregan por separado; no se activa una ejecución diaria nueva ni se llama a importadores para aplicar cambios.
