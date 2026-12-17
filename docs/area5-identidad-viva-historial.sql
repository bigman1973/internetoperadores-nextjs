-- Ejecutar únicamente después de pruebas/build del SHA final, SOLO staging.
DO $$ BEGIN
  IF current_database() <> 'io_staging_finanzas' OR current_user <> 'io_staging_finanzas' THEN
    RAISE EXCEPTION 'Este historial exige identidad de staging';
  END IF;
END $$;
INSERT INTO desarrollo_historial (titulo, descripcion, tipo, estado, autor, commit_hash, rama, fecha)
SELECT v.titulo, v.descripcion, 'fix', 'completado', 'Manus (Área 5)', NULL, 'staging', NOW()
FROM (VALUES
('Área 5 · Identidad SQL viva para salarios y coste individual',
 'Personal lista/ficha/PATCH coste y project-select usan usuarios_admin por id, activo, rol y email vivos, con area4CanManagePayroll. JWT no concede salarios; actor inválido/inactivo/inexistente devuelve 403 sin proyección. RRHH activo no revisor conserva ficha plana tras ACL y no obtiene coste.'),
('Área 5 · Autorización viva de APIs antiguas y documento de nómina propio',
 'Sync GET lectura/POST escritura y upload usan helper salarial vivo con capacidad exacta. Download admite privilegio autorizado o propiedad documental SQL por email vivo, sin actuación; no Graph/parse/sync al denegar. Debug permanece retirado con 404. Pruebas offline; ninguna sincronización real ni cambios de proxy/registry/auth.')
) AS v(titulo, descripcion)
WHERE NOT EXISTS (SELECT 1 FROM desarrollo_historial h WHERE h.titulo=v.titulo AND h.rama='staging');
