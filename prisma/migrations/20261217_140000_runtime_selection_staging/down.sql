-- Manual OFFLINE review first. Switch compatible readers back with selector OFF BEFORE this down.
-- Destructive only to selector metadata; never erases native DETAIL/SUMMARY/runtime or source evidence.
DO $$ BEGIN
  IF current_database()<>'io_staging_finanzas' OR current_user<>'io_staging_finanzas'
    OR current_setting('port')::int<>5432 OR current_setting('transaction_read_only')<>'off'
    OR current_setting('session_replication_role')<>'origin'
    OR NOT EXISTS(SELECT 1 FROM public.usuarios_admin WHERE id=3 AND activo AND rol::text='SUPER_ADMIN')
  THEN RAISE EXCEPTION 'RUNTIME_SELECTION_STAGING_REQUIRED' USING ERRCODE='55000'; END IF;
END $$;
-- Deliberately no CASCADE and no edits to existing/native triggers or tables.
DROP TABLE public.rentabilidad_runtime_selection_events;
DROP TABLE public.rentabilidad_runtime_selection_manifests;
DROP FUNCTION public.rentabilidad_selection_event_guard();
DROP FUNCTION public.rentabilidad_selection_manifest_guard();
DROP FUNCTION public.rentabilidad_selection_manifest_validate(jsonb);
DROP FUNCTION public.rentabilidad_selection_current_source(bigint);
DROP FUNCTION public.rentabilidad_selection_gate();
DROP FUNCTION public.rentabilidad_selection_locks();
DROP FUNCTION public.rentabilidad_selection_digest(jsonb);
DROP FUNCTION public.rentabilidad_selection_canonical(jsonb);
