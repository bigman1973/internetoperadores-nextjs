-- VICTOR 20261206 11:34 / rollback ONLY the new cache dependency.
-- Operator-reviewed explicit transaction; FIRST restore/quiesce old-engine code
-- (no new installation rule/BASE writes), THEN execute this file BEFORE the
-- separate table rollback. No CASCADE, historical hash repair, source DML,
-- revision/cache removal, old-trigger change, function change or analytical write.
-- Historical pin18, 19 ALWAYS triggers and graph/schema checks remain intact.
-- New-engine code without this dependency must miss/fail closed; rollback code
-- with the old engine and its original 19-dependency check remains compatible.
DO $guard$
BEGIN
  IF current_database()<>'railway' OR current_user<>'postgres'
    OR current_setting('port')::int IS DISTINCT FROM 5432
    OR current_setting('transaction_read_only')<>'off'
    OR current_setting('session_replication_role')<>'origin' THEN
    RAISE EXCEPTION 'FAST_SUMMARY_PRODUCTION_REQUIRED';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    JOIN pg_roles r ON r.oid=c.relowner
    WHERE n.nspname='public' AND c.relname='rentabilidad_instalaciones_versiones'
      AND c.relkind='r' AND r.rolname=current_user) THEN
    RAISE EXCEPTION 'FAST_SUMMARY_DEPENDENCY_OWNER_REQUIRED';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger t
    WHERE t.tgrelid='public.rentabilidad_instalaciones_versiones'::regclass
      AND t.tgname='rentabilidad_production_fast_revision'
      AND t.tgenabled='A' AND t.tgtype=62 AND NOT t.tgisinternal
      AND t.tgqual IS NULL AND t.tgnargs=0
      AND t.tgfoid=to_regprocedure('public.rentabilidad_production_fast_bump()')) THEN
    RAISE EXCEPTION 'FAST_SUMMARY_NEW_DEPENDENCY_REVIEW_REQUIRED';
  END IF;
END
$guard$;
DROP TRIGGER rentabilidad_production_fast_revision
  ON public.rentabilidad_instalaciones_versiones;
