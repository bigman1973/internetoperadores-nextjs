-- M13: ejecutar SOLO por el canal de staging, después de publicar y comprobar el despliegue.
-- Antes de este archivo, el ejecutor debe fijar (misma conexión, sin credenciales en el archivo):
-- SET io.m13_backend_sha = '<SHA final de feat: M13 grupos y propuestas con auditoría en staging>';
-- SET io.m13_ui_sha = '<SHA final de feat: M13 vista financiera de grupos e informe interno M11>';
-- SET io.m13_tests_sha = '<SHA final de fix: M13 regresiones de identidad y cobertura financiera>';
-- SET io.m13_bootstrap_sha = '<SHA final de fix: M13 crear referencia sin despliegue antes del perfil aislado>';
-- SET io.m13_preview_sha = '<SHA final de fix: M13 activar Preview con perfil financiero aislado>';
-- SET io.m13_publication_verified = '1';
-- Si la Action ya registró alguno, comprobar sus SHA antes de aplicar; no duplicar ni corregir filas ajenas.
BEGIN;
DO $$
DECLARE hashes text[];
BEGIN
  IF current_database() <> 'io_staging_finanzas' OR current_user <> 'io_staging_finanzas' THEN
    RAISE EXCEPTION 'M13 history requires isolated staging database and role';
  END IF;
  hashes := ARRAY[
    current_setting('io.m13_backend_sha', true), current_setting('io.m13_ui_sha', true),
    current_setting('io.m13_tests_sha', true), current_setting('io.m13_bootstrap_sha', true),
    current_setting('io.m13_preview_sha', true)
  ];
  IF current_setting('io.m13_publication_verified', true) IS DISTINCT FROM '1'
    OR EXISTS (SELECT 1 FROM unnest(hashes) AS h(value) WHERE coalesce(value, '') !~ '^[0-9a-f]{40}$') THEN
    RAISE EXCEPTION 'M13 history requires verified publication and five final commit hashes';
  END IF;
  IF (SELECT count(DISTINCT value) FROM unnest(hashes) AS h(value)) <> 5 THEN
    RAISE EXCEPTION 'M13 history requires distinct final development hashes';
  END IF;
END $$;
SELECT pg_advisory_xact_lock(hashtext('m13-historial-staging'));
WITH desarrollos(titulo, descripcion, sha) AS (
  VALUES
    ('M13 grupos y propuestas con auditoría en staging',
     'Mantenimiento de grupos solo por Superadmin, propuestas por NIF, dominio y nombre pendientes de Víctor, membresía única, control de versiones y auditoría transaccional. Cuatro tablas propias en staging; sin modificar ISP ni usuarios.',
     current_setting('io.m13_backend_sha')),
    ('M13 vista financiera de grupos e informe interno M11',
     'Vista consolidada y por empresa de facturación, cobrado de facturas del mes, deuda actual, contratos y margen. Avisos de cambios y revisiones de facturación incompleta. Pantalla responsive e informe interno común M11, sin versión cliente.',
     current_setting('io.m13_ui_sha')),
    ('M13 regresiones de identidad y cobertura financiera',
     'Pruebas de identidad comercial y contractual, céntimos firmados, nulos, propuestas obsoletas y margen provisional. Ensayo PostgreSQL sintético local, inventario y build final. QA sintética local de pantalla y exportaciones M11 a 1440 y 390 px; la comprobación real se consigna por separado.',
     current_setting('io.m13_tests_sha')),
    ('M13 crear referencia sin despliegue antes del perfil aislado',
     'Arranque protegido de la rama propia M13 con dependencia M11 real en Git. Única clave temporal M13=false en Vercel, otras claves y crons conservados, build aprobado y referencia remota creada sin desplegar con valores de producción.',
     current_setting('io.m13_bootstrap_sha')),
    ('M13 activar Preview con perfil financiero aislado',
     'Perfil financiero propio limitado a la rama Preview, base y rol aislados de staging y salidas externas desactivadas. Retirada solo del bloqueo temporal M13 tras asignación acreditada, build y push normales. Sin modificar otros overrides, crons, usuarios ni producción.',
     current_setting('io.m13_preview_sha'))
)
INSERT INTO desarrollo_historial (titulo, descripcion, tipo, estado, autor, commit_hash, rama, fecha)
SELECT d.titulo, d.descripcion, 'privada', 'completado', 'Manus AI (M13)', d.sha, 'staging', now()
FROM desarrollos d
WHERE NOT EXISTS (
  SELECT 1 FROM desarrollo_historial h
  WHERE h.titulo = d.titulo AND h.rama = 'staging' AND h.commit_hash = d.sha
);
COMMIT;
-- Recibo desde una conexión NUEVA, solo lectura, con la identidad verificada:
-- SELECT id,titulo,tipo,estado,commit_hash,rama FROM desarrollo_historial
-- WHERE rama='staging' AND titulo IN (
-- 'M13 grupos y propuestas con auditoría en staging',
-- 'M13 vista financiera de grupos e informe interno M11',
-- 'M13 regresiones de identidad y cobertura financiera',
-- 'M13 crear referencia sin despliegue antes del perfil aislado',
-- 'M13 activar Preview con perfil financiero aislado') ORDER BY id LIMIT 10;
