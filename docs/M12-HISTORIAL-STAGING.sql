-- Sólo ejecutar tras publicar M12 y verificar READY del SHA final en staging.
-- La integradora aporta los SHA FINALES después del rebase, en esta misma sesión:
-- SET io.m12.sha_backend = '<40 hex>'; SET io.m12.sha_frontend = '<40 hex>';
-- SET io.m12.sha_pruebas = '<40 hex>';
BEGIN;
DO $$ BEGIN
  IF current_database() <> 'io_staging_finanzas' OR current_user <> 'io_staging_finanzas' THEN
    RAISE EXCEPTION 'M12 exige base y usuario exclusivos de staging';
  END IF;
  IF COALESCE(current_setting('io.m12.sha_backend', true), '') !~ '^[0-9a-f]{40}$'
    OR COALESCE(current_setting('io.m12.sha_frontend', true), '') !~ '^[0-9a-f]{40}$'
    OR COALESCE(current_setting('io.m12.sha_pruebas', true), '') !~ '^[0-9a-f]{40}$' THEN
    RAISE EXCEPTION 'Faltan los tres SHA finales de M12';
  END IF;
END $$;
INSERT INTO desarrollo_historial (titulo, descripcion, tipo, estado, autor, commit_hash, rama, fecha)
SELECT v.titulo, v.descripcion, 'privada', 'completado', 'Manus (M12)', v.sha, 'staging', NOW()
FROM (VALUES
  ('M12 lectura segura por bloques de la ficha de cliente',
   'API GET privada sin caché, identidad efectiva viva y permisos por fuente. CRM sin Clientes no consulta cuentas ISP/Web; Clientes sin CRM no deriva empresa. Contratos ISP local solo lectura, facturas/deuda/antigüedad y vencimiento por FK, margen por servicio, permanencias/periodos, actuaciones/notas y Outlook propio de lectura. Sin escrituras ISP, usuarios, Azure ni variables de producción.',
   current_setting('io.m12.sha_backend')),
  ('M12 ficha única responsive con notas e informes M11',
   'Una pantalla desde CRM y Clientes, cabecera independiente y carga diferida con cola de dos. Aislamiento A-B-A y cancelación por identidad. Notas mediante POST CRM existente idempotente y refresco exclusivo de actividad. Cronología de eventos ya cargados. Puente real M11 interna/cliente por allowlist; informes incompletos o sin exportación agregada bloqueados, sin fallback genérico.',
   current_setting('io.m12.sha_frontend')),
  ('M12 pruebas y guía de comprobación en staging',
   'Pruebas sintéticas de ACL y ausencia de consultas al denegar, fuentes y completitud, FK, deuda, Outlook y proyección cliente. Registro de dos superficies aditivas con oráculo histórico intacto. TypeScript dirigido, build completo sobre PostgreSQL local vacío y QA Chromium 1440/390 con notas idempotentes y Excel cliente M11 real. La QA aislada no acredita rendimiento ni roles reales de staging. Guía y recibo de historial exclusivo staging.',
   current_setting('io.m12.sha_pruebas'))
) AS v(titulo, descripcion, sha)
-- Compatible con el workflow automático: mismo título, aun si usa el SHA del push completo.
WHERE NOT EXISTS (SELECT 1 FROM desarrollo_historial h WHERE h.titulo = v.titulo AND h.rama = 'staging');
COMMIT;
-- Verificar después mediante conexión NUEVA de sólo lectura y devolver recibo de los tres títulos.
SELECT titulo, commit_hash, rama, estado FROM desarrollo_historial
WHERE rama = 'staging' AND titulo IN (
  'M12 lectura segura por bloques de la ficha de cliente',
  'M12 ficha única responsive con notas e informes M11',
  'M12 pruebas y guía de comprobación en staging'
) ORDER BY titulo LIMIT 3;
