-- VICTOR 20261206 11:34 / PRODUCTION ONLY / OPTIONAL EXPLICIT SINGLE FILE.
-- Apply AFTER the separately reviewed creation/append-only guards of
-- public.rentabilidad_instalaciones_versiones, in ONE operator transaction.
-- No migrate deploy. No existing guard, function, CHECK, graph or schema changes.
DO $guard$
DECLARE t text; coverage integer;
BEGIN
  IF current_database()<>'railway' OR current_user<>'postgres'
    OR current_setting('port')::int IS DISTINCT FROM 5432
    OR current_setting('transaction_read_only')<>'off'
    OR current_setting('session_replication_role')<>'origin' THEN
    RAISE EXCEPTION 'FAST_SUMMARY_PRODUCTION_REQUIRED';
  END IF;
  FOREACH t IN ARRAY ARRAY['rentabilidad_instalaciones_versiones',
    'rentabilidad_production_fast_revisions','rentabilidad_production_fast_summaries'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      JOIN pg_roles r ON r.oid=c.relowner WHERE n.nspname='public' AND c.relname=t
      AND c.relkind='r' AND r.rolname=current_user) THEN
      RAISE EXCEPTION 'FAST_SUMMARY_DEPENDENCY_OWNER_REQUIRED';
    END IF;
  END LOOP;
  -- Reuse ONLY the known invoker/trigger function with its exact existing fence
  -- and closed pin18 graph. An altered implementation is a review stop, not an
  -- excuse to CREATE OR REPLACE it or broaden any historical CHECK.
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_roles r ON r.oid=p.proowner
    JOIN pg_language l ON l.oid=p.prolang
    WHERE p.oid=to_regprocedure('public.rentabilidad_production_fast_bump()')
      AND r.rolname=current_user AND l.lanname='plpgsql' AND NOT p.prosecdef
      AND p.prokind='f' AND p.pronargs=0 AND p.prorettype='trigger'::regtype
      AND array_length(p.proconfig,1)=1
      AND p.proconfig[1] IN ('search_path=pg_catalog, public','search_path=pg_catalog,public')
      AND regexp_replace(p.prosrc,'[[:space:]]','','g')=regexp_replace($expected$
BEGIN
  IF current_database()<>'railway' OR current_user<>'postgres' THEN
    RAISE EXCEPTION 'FAST_SUMMARY_PRODUCTION_REQUIRED';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('rentabilidad:production-fast-summary:revision:v1',0));
  INSERT INTO public.rentabilidad_production_fast_revisions(graph) VALUES('production-business-blocks-publication-pin18-v1');
  RETURN NULL;
END
$expected$,'[[:space:]]','','g')
  ) THEN
    RAISE EXCEPTION 'FAST_SUMMARY_EXISTING_BUMP_REVIEW_REQUIRED';
  END IF;
  SELECT count(t.oid)::int INTO coverage FROM pg_trigger t
    JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND t.tgname='rentabilidad_production_fast_revision'
      AND t.tgenabled='A' AND t.tgtype=62 AND NOT t.tgisinternal
      AND t.tgqual IS NULL AND t.tgnargs=0
      AND t.tgfoid=to_regprocedure('public.rentabilidad_production_fast_bump()')
      AND c.relname=ANY(ARRAY[
        'facturas','facturas_emitidas','facturas_recibidas','vinculaciones_facturas',
        'componentes_venta_servicio','proveedores_venta_referencia','contratos_draxton',
        'contratos_proveedor_draxton','personal_contratos_draxton','nominas',
        'guardia_asignaciones','guardia_config','empresas_grupo_draxton','clientes_web',
        'rentabilidad_versiones','rentabilidad_lineas','rentabilidad_snapshots',
        'rentabilidad_versiones_privadas','rentabilidad_publicaciones_analiticas']);
  IF coverage<>19 THEN RAISE EXCEPTION 'FAST_SUMMARY_LEGACY_COVERAGE_REQUIRED'; END IF;
END
$guard$;
CREATE TRIGGER rentabilidad_production_fast_revision
  BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE
  ON public.rentabilidad_instalaciones_versiones FOR EACH STATEMENT
  EXECUTE FUNCTION public.rentabilidad_production_fast_bump();
ALTER TABLE public.rentabilidad_instalaciones_versiones
  ENABLE ALWAYS TRIGGER rentabilidad_production_fast_revision;
-- Fence cache publication and invalidate pre-extension cache rows by an APPEND.
-- The graph remains exactly the historical closed graph; engine v8 + the derived
-- cache-only pin separate installations from old engines/analytical manifests.
DO $fence$ BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('rentabilidad:production-fast-summary:revision:v1',0));
END $fence$;
INSERT INTO public.rentabilidad_production_fast_revisions(graph)
  VALUES('production-business-blocks-publication-pin18-v1');
