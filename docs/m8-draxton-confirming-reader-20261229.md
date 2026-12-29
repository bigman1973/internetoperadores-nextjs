# M8 · Confirming agrupado Draxton

El lector de propuestas reconoce un abono genérico cuando la factura seleccionada aparece en una liquidación C11 vigente. Busca la cuenta depositaria y el neto exactos dentro de la ventana existente de cero a cuatro días. La propuesta exige confirmación humana; leerla no marca ninguna factura como cobrada.

## Recorte staging

Se añade una vía documental de descubrimiento entre liquidación vigente, sus líneas y el movimiento. El prefiltro conserva fuentes relacionadas inválidas: no exige CUADRA, hash válido, PDF presente ni deducciones completas. C11 mantiene la validación del soporte, identidad fiscal, cantidades, capacidad B4 y unicidad bancaria bidireccional.

La base staging de esta rama carecía de las guardas lectoras del 28/12. Se recuperan sólo en el lector: tablas opcionales, remesas documentales vigentes, universo literal de co-citas, superset Unicode y sentinel 201. No se modifican matcher, core C11, B7, importadores, ACL o autorización. Los grupos conservan nominales completos y diferencias explícitas por intereses, comisión e IVA; no se inventan gastos a partir de un residuo.

## Pruebas y build

El RED real del lector devolvía cero propuestas para el abono genérico documentado; el mismo caso devuelve una propuesta después del cambio. La suite propia termina con 24 pruebas correctas, cero fallos y cero omisiones. Ejecuta el lector y C11 reales en 51 transacciones RO y 509 SELECT sobre PostgreSQL 16 temporal, con fuentes sintéticas. Incluye capacidad, duplicados, ambigüedad, latest, hashes inválidos, Unicode y límites.

El build completo posterior termina con `pnpm build` EXIT 0. Usa un PostgreSQL temporal independiente con esquema propio vacío, salidas financieras bloqueadas y la credencial OpenAI local ya disponible. No usa datos ni variables de producción. Los fallos previos de enlace de dependencias, credencial ausente, aislamiento y base local detenida se conservan en sus logs. Next mantiene la configuración previa de omitir typecheck; un build correcto no acredita tipos globales ni QA autenticada.

La rama propia queda inhibida exactamente en Vercel hasta que M9 vincule y coteje su perfil Preview aislado. Su integración corresponde a A4 tras revisión y CI. La producción del confirming necesita un adelante posterior de Víctor.

## Recuento financiero

La lectura Production RO real conserva 30 facturas cobradas calculadas, por 162.334,95 €. La comparación preliminar de cuenta, neto y fecha encuentra 22 liquidaciones y 69 facturas referidas, pero requiere verificar documentación C11 completa, capacidad y estado bancario antes de comunicar cuántas son confirmables.

Hay dos liquidaciones documentales de diciembre con seis facturas y no hay extractos de diciembre. El corte común de cuentas activas es el 20/11; otras cuentas tienen movimientos hasta el 23/11 o 25/11. La falta de extracto no se convierte en impago. La lectura, los tests y el despliegue no sustituyen la confirmación humana.
