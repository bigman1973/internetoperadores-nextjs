# PR23b · período aplicado y ámbito de Red propia

## Autorización de Víctor

Víctor autorizó el 09/12/2026 a las 13:57:17 CET publicar únicamente la corrección PR23b revisada en staging `78bddba15b6f647db6c84625c01727abd548902a`. La candidata parte de Production PR23 `a39ba7a1cf2288d046f5b52bd045146426052bbc`. No se fusiona staging completo.

Los únicos cambios de aplicación son `SubidaClient.tsx` y `lib/subida-precios/calc.ts`: recarga automática de rangos válidos, aviso del período realmente aplicado, control de respuestas antiguas y bloqueo de guardar/exportar hasta disponer de ese período. El saldo sin contrato queda fuera del ámbito Red propia, del contador y del CSV filtrado. Se conserva en el dataset, con su coste original y sin recibir subida ni bajas.

No se modifican dataset backend, lectores ni motores financieros, reparto de componentes, matriz, fuentes, cachés, ledger, Draxton, Dominios, migraciones, dependencias o configuración. No se ejecuta ningún guardado financiero, replay, sincronización o invalidación. No se toca ISP ni se crean usuarios o sesiones.

## Copia nueva y rollback

Se prepara la copia nueva `20261209pr23bpre` desde un snapshot Production READ ONLY. Se restaura en la base local nueva `io_pr23b_restore`, por socket 5432, y se comparan todas las tablas. Se conservan intactas las copias y ensayos anteriores. Sus resultados efectivos se registrarán tras finalizar.

El rollback consiste únicamente en devolver el alias Production al despliegue PR23 `dpl_DgojduiLtXEguBR4HsbAtQ2CpatT`, SHA `a39ba7a1cf2288d046f5b52bd045146426052bbc`. PR23b no cambia datos financieros ni esquema: no requiere append de matriz, rollback SQL, SAVE o replay. Un rollback del código se hará mediante PR normal desde el nuevo main, nunca push directo ni bypass.

## Puertas y verificación

Se exigen pruebas, inventario, puerta completa de áreas, build obligatorio y PR normal con checks verdes. Las fuentes se vinculan a los recibos y al commit de la candidata. No se declara TypeScript global verde cuando haya diagnósticos heredados; los archivos de PR23b deben estar libres de diagnósticos.

Antes de publicar se prueba sobre la copia restaurada el dataset nativo con PR23 y con la candidata. Sus datos e importes deben ser idénticos. El ámbito nuevo excluye únicamente el saldo sintético; todos los contratos originales permanecen. La reversión al cálculo PR23 debe reproducir su resultado original, sin escrituras.

Tras READY se comprueba en lectura nativa Production el rango enero–noviembre y el corte 30/11. El censo no se fuerza al total de staging: se acredita el resultante real, sus pendientes y su subconjunto sin ingreso. La UI se comprueba sin crear sesión; el humo HTTP es anónimo y no se presenta como revisión visual autenticada.

Paridad requerida: noviembre Red propia 7.659,89 € de ingreso, 2.987,53 € de coste y 61,0 % en pantalla. Margen anual Red propia 57.788,10 € por suma mensual e IO después de personal 69.239,28 €. Se preservan además los doce meses y acumulados financieros publicados. Si falla el ensayo restaurado, la aplicación o la paridad Production, se para; si falla la paridad tras publicar, se ejecuta rollback y se avisa.

El historial de desarrollo se actualiza después del cierre verificado, con deduplicación del SHA publicado. No se repite el asiento PR23 anterior.
