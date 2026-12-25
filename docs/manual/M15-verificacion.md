# Verificación M15 · Copias y vuelta atrás

## Control documental

| Campo | Valor |
|---|---|
| Fecha | 25 de diciembre de 2026 |
| Rama de trabajo | `feat/m15-copias-vuelta-atras`; destino de fusión `staging` |
| Estado | Implementado y verificado localmente; integración y aceptación real en staging pendientes |
| Manual | [Anexo M15](M15-copias-y-vuelta-atras.md) |
| Producción | Sin conexiones, variables ni restauraciones de esta tarea |

## Resultado del procedimiento

La copia completa y su restauración se han probado con PostgreSQL 17.12 en un clúster local nuevo, sin TCP. Se ha recuperado después ese mismo archivo guardado en otra base nueva. No se capturó de nuevo el origen para recuperarlo. Ambos clústeres de ensayo quedaron detenidos.

| Medida | Copia y ensayo local |
|---|---:|
| Duración de copia, restauración y comprobaciones | 0,359 segundos |
| Duración del ensayo, incluida preparación y parada | 1,373 segundos |
| Tamaño total de los archivos verificados | 84.212 bytes |
| Archivos verificados | 13 |
| Tablas y vistas materializadas comprobadas | 7 |
| Secuencias comprobadas | 3 |
| Objetos grandes comprobados | 2 |
| Filas del conjunto sintético, contando cada partición una vez | 10.123 |
| Recuperación posterior del mismo archivo | 0,221 segundos |

La prueba incluyó tres esquemas, texto Unicode, particiones, restricciones, vista, función, secuencias y objetos grandes. El archivo conserva metadatos de permisos. El ensayo no aplica propietarios ni ACL y no acredita que los permisos de una recuperación productiva sean iguales.

El conjunto es sintético y pequeño. **La copia completa de producción en menos de diez minutos sigue pendiente de medición autorizada por Víctor mediante Claude.** Una copia de producción puede ensayarse en el clúster local aislado con una orden vigente. Nunca se restaura sobre producción.

## Pruebas de código

| Batería | Resultado |
|---|---|
| Copia, integridad, recuperación histórica y CLI real | 31/31 correctas |
| Vuelta atrás de staging y errores negativos | 159/159 correctas |
| Modelo, acceso, pantalla y registro privado | 21/21 correctas |
| Inventario histórico de superficies del proyecto | 12/12 correctas |
| TypeScript acotado al módulo y sus dependencias | Correcto |
| Build completo con PostgreSQL local vacío | Correcto; repetir tras incorporar cambios de integración |
| Prueba visual React en escritorio y 390 px | 8/8 correctas |

La revisión independiente encontró que una configuración local podía cambiar el alias de staging. Se corrigió para rechazarla antes de consultar archivos, adquirir un lock, obtener credenciales o realizar HTTP. Una regresión demuestra cero accesos y cero peticiones. El plan local sin aplicación permanece disponible.

También se probó el proceso CLI real de ayuda y configuración de recuperación. Esa comprobación detectó y corrigió un ciclo de importación que las pruebas de funciones no mostraban.

El registro de una copia buena exige volver a comprobar el manifiesto y el archivo real antes de conectar a la base de metadatos. Un intento fallido puede registrarse con tamaño cero, pero bloquea la publicación. Los datos públicos admitidos son una lista cerrada; no incluyen nombres de tablas, rutas privadas, usuarios, conexiones o credenciales.

El chequeo global de TypeScript agotó el heap predeterminado antes de devolver diagnósticos. El chequeo acotado a M15 terminó correctamente con memoria suficiente, sin cambiar `tsconfig.json`. El build usa la configuración heredada del repositorio, que omite la validación global de tipos.

## Interfaz y permisos

La prueba visual local cubrió estados vacío, intento fallido, ensayo local y registro no disponible. Todos muestran un aviso permanente «LOCAL / SINTÉTICA» y «Publicación bloqueada». Ningún fixture local se presenta como copia buena de staging ni autoriza publicar. Se comprobó que no hay desbordamiento horizontal a 390 px, que el plan se despliega y que los comandos se copian. No hubo errores JavaScript.

La pantalla y la API exigen el propietario Superadmin activo, identidad viva y sesión sin «Actuar como». Solo se habilitan en staging y en el Preview de la rama exacta de M15. Producción y otras ramas permanecen cerradas. La API tiene únicamente GET y la lectura de metadatos usa una transacción READ ONLY, identidad exacta de la base y un límite de 20 registros. La interfaz no ejecuta copias, restauraciones ni cambios de alias.

El Preview propio también exige `M15_PREVIEW_ISOLATED=1`, configurado únicamente en esa rama y target Preview tras acreditar su perfil PostgreSQL de staging. Si falta, página y API se cierran antes de consultar la sesión. Tener un despliegue READY no acredita ese perfil ni una sesión real del propietario. No se usan conexiones de producción, capturas o consultas financieras para la QA.

La prueba visual usa el componente React real en un entorno aislado. Las sesiones reales y la API desplegada deben comprobarse después del despliegue. No se crearon usuarios, no se cambiaron roles y no se hizo un login de prueba que pudiera modificar datos.

## Pendientes de integración

Las normas v2 permiten desarrollar y probar la rama propia y su Preview sin turno. Se verifica build, pruebas propias y revisión rápida. La integradora «WEB INTERNET OPERADORES» revisa conflictos y CI y fusiona en staging; M15 no hace push directo a esa rama. La prioridad de nuevas fusiones es M11 → M15 después de la transición productiva pendiente. No se exige copia de producción para el Preview, ni aprobaciones por fases o huellas por archivo de código.

La tabla de metadatos requiere exclusivamente `docs/M15-registro-staging.sql`, con base y usuario `io_staging_finanzas`. No se aplican migraciones atrasadas ni `prisma db push` en Railway. El historial requiere tres entradas de los desarrollos completados, deduplicadas y verificadas después de publicar. El éxito de GitHub Actions no acredita el registro si falta su conexión de staging.

El anexo M15 debe enlazarse desde el apartado 7.2 del manual M7 cuando su PR documental esté integrado. No se modificaron los archivos originales de M7.

## Qué comprobar al publicar

En escritorio y móvil de 390 px, abrir **Herramientas → Copias de seguridad** con el propietario Superadmin. Revisar fecha, tamaño, integridad y prueba; actualizar; abrir el plan de vuelta atrás y copiar el comando. Sin una copia válida de staging debe mantenerse «Publicación bloqueada». El ensayo local debe aparecer separado.

Comprobar que los demás perfiles y una sesión «Actuar como» no leen la página ni la API. Confirmar los registros de metadatos e historial en staging. El cambio real del alias Vercel no se ha ejecutado en las pruebas de esta tarea.
