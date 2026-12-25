# M1 · Presentación móvil de producción

Promoción selectiva de la entrega móvil aprobada en staging por Víctor el 24/12/2026 a las 20:59:53, tras comprobación de Claude a 390 px. Incluye la señal de deslizamiento de las pestañas Draxton y el año completo de Actualizaciones. No requiere repetir iframe ni la aceptación móvil de staging.

## Cambios

Se incorporan `AdminMobileContent` y sus dos hojas CSS. El shell admin, las dos ramas nativas del portal de empleado y Peticiones reciben marcadores y wrappers exclusivamente visuales. La cabecera y el cajón móvil mantienen los callbacks y el árbol autorizado, añadiendo etiquetas, límites de anchura, gestión del foco, cierre con Escape y scroll local. Guardias añade cuatro nombres accesibles. Renovaciones se clasifica en Dinero sin alterar su ruta ni sus permisos; Finanzas Draxton conserva su ruta canónica y Sistemas su clasificación previa.

Los tres archivos móviles proceden de la versión final de M1, con el correctivo CSS ya incluido una sola vez. No se traslada staging en bloque, ni sus motores de autenticación, puentes, hashes, baselines o baterías dependientes de Stage. No se modifican roles, grants, autenticación, lógica de negocio, variables, Azure, usuarios, ISP o sincronizaciones.

## Verificación

Los tres harness propios de contenido, drawer y Peticiones ejecutan componentes reales con fixtures locales. Son pruebas sintéticas, no nuevas sesiones de producción ni aceptación global de todas las páginas móviles. El harness del drawer monta los dos CSS móviles y conserva su modelo independiente de foco y sus aserciones. Los tests de producción existentes conservan sus negativas; los imports de presentación se aíslan únicamente en sus loaders cuando es necesario.

Antes del push: pruebas propias sobre el candidato final, `pnpm build`, revisión rápida y PR normal a `main` con CI correcto. La publicación reutiliza la copia M3 PostgreSQL 17 restaurable confirmada por WEB conforme a las normas v2. El despliegue anterior entregado por M6 se anota para la vuelta atrás. Después de READY se realiza lectura breve con la sesión legítima ya existente, sin nuevas credenciales, iframe ni procesos de negocio.

El historial de staging permanece intacto; el registro de la publicación se comprueba sin duplicados. Los resultados efectivos de pruebas, build, PR, despliegue y comprobación se documentan en el cierre, no se presuponen por este archivo.
