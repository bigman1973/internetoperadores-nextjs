-- Área 5: historial SOLO staging. Ejecutado en esta entrega tras verificar identidad.
-- Conserva registros existentes; no duplica títulos ya registrados en staging.
DO $$ BEGIN
  IF current_database() <> 'io_staging_finanzas' OR current_user <> 'io_staging_finanzas' THEN
    RAISE EXCEPTION 'Este historial solo se ejecuta con la identidad de staging';
  END IF;
END $$;
INSERT INTO desarrollo_historial (titulo, descripcion, tipo, estado, autor, commit_hash, rama, fecha)
SELECT v.titulo, v.descripcion, v.tipo, 'completado', 'Manus (Área 5)', NULL, 'staging', NOW()
FROM (VALUES
('Área 5 · Gastos del trabajador: Mis gastos con OCR y kilometraje',
 'Portal privado: foto/PDF, OCR como propuesta revisada, fecha, importe, IVA, concepto, cliente/proyecto y kilometraje. Borrador, envío explícito y avisos.', 'feat'),
('Área 5 · Revisión de gastos por David y Víctor',
 'Aprobar, rechazar con motivo, pedir aclaración y reabrir. Prohibida aprobación propia. Eventos y avisos privados; migración aditiva area5_.', 'feat'),
('Área 5 · Cierre mensual y paquete para la gestoría',
 'Cierre de gastos aprobados por trabajador, Excel y PDF con tickets. Correo borrador: una persona lo envía y marca el cierre enviado.', 'feat'),
('Área 5 · Cuadre de gastos aprobados con las nóminas',
 'Importación de conceptos de nóminas individuales sin modificar nominas; cuadre, diferencias y revisión manual de líneas ambiguas.', 'feat'),
('Área 5 · Interfaz móvil y revisión humana de tickets',
 'Subir gasto, revisar datos y confirmar. Cifras claras, una lista principal, detalles plegados y avisos con acción; capturas sintéticas móvil/escritorio. Sin envío automático.', 'ui'),
('Área 5 · Personal RRHH sin salarios ni costes individuales',
 'GET lista y ficha explícitos sin salario para RRHH; costeHora reservado a David/Víctor nativos, nunca Lorena ni impersonación. Guardas globales y menú corresponden a Área 4.', 'fix'),
('Área 5 · Parser mensual y dryRun de sincronización de nóminas',
 'PERIODO DE LIQUIDACION no es finiquito; PDF extraído una vez; conflictos de documento se validan antes de éxito/dryRun y en transacción. Regresiones sintéticas; incidente concreto Production no confirmado.', 'fix'),
('Área 5 · Protección de gastos y cierres ante cambios concurrentes',
 'Edición/envío condicionados por propietario, estado y cierre, con rowcount estricto; deshacer cierre bajo FOR UPDATE y solo PREPARADO. Pruebas de handlers y SQL staging con rollback.', 'fix'),
('Área 5 · Evidencia de nóminas sin conceptos de gasto',
 'Tabla aditiva area5_nomina_importaciones y UPSERT transaccional: conserva evidencia y conteo de PDF sin conceptos. Migración explícita solo staging, sin migrate deploy global.', 'feat')
) AS v(titulo, descripcion, tipo)
WHERE NOT EXISTS (SELECT 1 FROM desarrollo_historial h WHERE h.titulo = v.titulo AND h.rama = 'staging');
