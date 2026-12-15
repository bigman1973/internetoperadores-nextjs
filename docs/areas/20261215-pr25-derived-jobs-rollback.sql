-- Controlled manual rollback, NEVER invoked by application/build/migrate deploy.
-- Pause the existing worker externally and wait for active transactions first.
-- This drops only PR25 queue/AFTER triggers. Existing published derivative rows,
-- source data, native bump functions, ISP guards, users and sessions are preserved.
BEGIN;
DO $$
DECLARE env text; ledger text; red text; t text;
BEGIN
  IF NOT ((current_database()='io_staging_finanzas' AND current_user='io_staging_finanzas')
    OR (current_database()='railway' AND current_user='postgres'))
    OR current_setting('port')::int IS DISTINCT FROM 5432 OR current_setting('transaction_read_only')<>'off'
    OR current_setting('session_replication_role')<>'origin'
  THEN RAISE EXCEPTION 'DERIVED_IDENTITY_REQUIRED' USING ERRCODE='55000'; END IF;
  env:=CASE current_database() WHEN 'io_staging_finanzas' THEN 'STAGING' ELSE 'PRODUCTION' END;
  ledger:=CASE env WHEN 'STAGING' THEN 'rentabilidad_get_revisions' ELSE 'rentabilidad_production_fast_revisions' END;
  red:=CASE env WHEN 'STAGING' THEN 'rentabilidad_versiones' ELSE 'rentabilidad_red_componentes_versiones' END;
  PERFORM pg_advisory_xact_lock(hashtextextended('rentabilidad:derived-jobs:'||env,0));
  EXECUTE format('DROP TRIGGER IF EXISTS rentabilidad_derived_revision ON public.%I',ledger);
  FOREACH t IN ARRAY ARRAY['rentabilidad_reconciliation_events','rentabilidad_pr25_panel_context',red] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS rentabilidad_derived_runtime_source ON public.%I',t);
  END LOOP;
  IF env='PRODUCTION' THEN
    DROP TRIGGER IF EXISTS rentabilidad_derived_dacast_bank ON public.movimientos_bancarios;
  END IF;
END $$;
DROP FUNCTION IF EXISTS rentabilidad_derived.after_revision_insert();
DROP FUNCTION IF EXISTS rentabilidad_derived.after_runtime_source_insert();
DROP FUNCTION IF EXISTS rentabilidad_derived.after_dacast_bank_change();
DROP FUNCTION IF EXISTS rentabilidad_derived.enqueue(bigint,boolean);
DROP FUNCTION IF EXISTS rentabilidad_derived.assert_identity();
DROP TABLE IF EXISTS rentabilidad_derived.publication_jobs;
DROP SCHEMA IF EXISTS rentabilidad_derived;
COMMIT;
-- Restore the six authorized modified TS files from the protected PR25 backup,
-- preserving unrelated concurrent changes. Never reset/clean the shared worktree.
