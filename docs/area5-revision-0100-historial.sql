-- Solo staging, después de pruebas y build del SHA exacto. No ejecutar en Production.
DO $$ BEGIN
  IF current_database() <> 'io_staging_finanzas' OR current_user <> 'io_staging_finanzas' THEN
    RAISE EXCEPTION 'Este historial exige identidad de staging';
  END IF;
END $$;
INSERT INTO desarrollo_historial (titulo, descripcion, tipo, estado, autor, commit_hash, rama, fecha)
SELECT v.titulo, v.descripcion, 'fix', 'completado', 'Manus (Área 5)', NULL, 'staging', NOW()
FROM (VALUES
('Área 5 · Foto móvil directa y aprobación en un toque',
 'Entrada de foto con cámara trasera sugerida, galería y PDF separados, revisión humana obligatoria y tres pasos visibles. Aprobación directa con estado accesible y bloqueo de doble pulsación y gasto propio. Pruebas de interacción con dobles; cámara y sesión reales pendientes de mañana.'),
('Área 5 · Diagnóstico seguro de la importación de nóminas',
 'Comparación offline del parser productivo d55 frente al arreglo staging y lector defensivo de respuestas de importación para distinguir bloqueo, sesión, permisos, proveedor y validación. Sin abrir guardas ni ejecutar Graph o sincronización. Incidente concreto de Production todavía pendiente de respuesta correlacionada.'),
('Área 5 · Pantallas de Personal compatibles con RRHH sin salarios',
 'Lista y ficha distinguen la proyección RRHH de ocho campos de la respuesta salarial autorizada, sin relaciones inventadas ni tarjetas o acciones de nóminas y costes para RRHH. Dependencia separada para el candidato de Área 4; sin cambios de permisos o APIs.')
) AS v(titulo, descripcion)
WHERE NOT EXISTS (SELECT 1 FROM desarrollo_historial h WHERE h.titulo=v.titulo AND h.rama='staging');
