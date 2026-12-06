-- OPTIONAL EXPLICIT SINGLE FILE, ONE reviewed operator transaction. Never migrate deploy.
-- New cache objects ONLY. No historical pin, fast DTO/schema/CHECK, source trigger,
-- source row, session/user, private config or historical publication is modified.
-- Stage and Production use the SAME additive DDL in their SEPARATE databases.
DO $guard$
DECLARE is_stage boolean; is_prod boolean; ledger text;
BEGIN
  is_stage := current_database()='io_staging_finanzas' AND current_user='io_staging_finanzas';
  is_prod := current_database()='railway' AND current_user='postgres';
  IF NOT (is_stage OR is_prod) OR current_setting('port')::int IS DISTINCT FROM 5432
    OR current_setting('transaction_read_only')<>'off' OR current_setting('session_replication_role')<>'origin'
    THEN RAISE EXCEPTION 'DETAIL_CACHE_DATABASE_REQUIRED'; END IF;
  ledger := CASE WHEN is_prod THEN 'rentabilidad_production_fast_revisions' ELSE 'rentabilidad_get_revisions' END;
  IF NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    JOIN pg_roles r ON r.oid=c.relowner WHERE n.nspname='public' AND c.relname=ledger AND c.relkind='r'
    AND r.rolname=current_user) THEN RAISE EXCEPTION 'DETAIL_CACHE_REVISION_INSTALLATION_REQUIRED'; END IF;
  IF is_prod AND (to_regclass('public.rentabilidad_instalaciones_versiones') IS NULL
    OR to_regprocedure('public.rentabilidad_production_fast_bump()') IS NULL)
    OR is_stage AND to_regprocedure('public.rentabilidad_get_revision_bump()') IS NULL
    THEN RAISE EXCEPTION 'DETAIL_CACHE_REVISION_INSTALLATION_REQUIRED'; END IF;
END
$guard$;
CREATE TABLE public.rentabilidad_public_detail_reports (
  environment text NOT NULL CHECK(environment IN ('STAGING','PRODUCTION')),
  scope_hash text NOT NULL CHECK(scope_hash ~ '^[a-f0-9]{64}$'),
  revision bigint NOT NULL CHECK(revision>0),
  period text NOT NULL CHECK(period ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'),
  mode text NOT NULL CHECK(mode IN ('real','contratado')),
  head_id uuid NOT NULL,
  head_version integer NOT NULL CHECK(head_version>0),
  head_hash text NOT NULL CHECK(head_hash ~ '^[a-f0-9]{64}$'),
  source_pin text NOT NULL CHECK(source_pin ~ '^[a-f0-9]{64}$'),
  engine text NOT NULL CHECK(length(engine) BETWEEN 1 AND 200),
  schema_version text NOT NULL CHECK(schema_version='io-rentabilidad-public-detail-20261206-v1'),
  conversion_version text NOT NULL CHECK(conversion_version='compact-mode-public-detail-v1'),
  report_hash text NOT NULL CHECK(report_hash ~ '^[a-f0-9]{64}$'),
  payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object' AND octet_length(payload::text)<33554432),
  prepared_at timestamptz NOT NULL,
  actor_id integer NOT NULL CHECK(actor_id=3),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(environment,scope_hash,revision,period,mode,engine,schema_version,conversion_version),
  CHECK(payload->>'schema'=schema_version AND payload->>'conversion'=conversion_version
    AND payload->>'environment'=environment AND payload->>'scope'=scope_hash
    AND payload->>'engine'=engine AND payload->>'period'=period AND payload->>'mode'=mode
    AND payload->>'sourcePin'=source_pin AND payload->>'reportHash'=report_hash AND payload->>'parityHash'=report_hash
    AND payload->'head'->>'revision'=revision::text AND payload->'head'->>'id'=head_id::text
    AND payload->'head'->>'version'=head_version::text AND payload->'head'->>'hash'=head_hash
    AND payload->'report'->>'period'=period AND payload->'report'->>'mode'=mode),
  CHECK(payload ?& ARRAY['schema','conversion','environment','scope','engine','period','mode','sourcePin','reportHash','parityHash','head','report','seal','preparedAt'])
);
CREATE FUNCTION public.rentabilidad_detail_append_only() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN RAISE EXCEPTION 'DETAIL_CACHE_APPEND_ONLY'; END
$$;
CREATE TRIGGER rentabilidad_detail_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON public.rentabilidad_public_detail_reports
  FOR EACH STATEMENT EXECUTE FUNCTION public.rentabilidad_detail_append_only();
ALTER TABLE public.rentabilidad_public_detail_reports ENABLE ALWAYS TRIGGER rentabilidad_detail_immutable;
CREATE FUNCTION public.rentabilidad_detail_insert_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE h record; rev bigint; expected_environment text;
BEGIN
  IF current_database()='railway' AND current_user='postgres' THEN expected_environment:='PRODUCTION';
  ELSIF current_database()='io_staging_finanzas' AND current_user='io_staging_finanzas' THEN expected_environment:='STAGING';
  ELSE RAISE EXCEPTION 'DETAIL_CACHE_DATABASE_REQUIRED'; END IF;
  IF NEW.environment<>expected_environment OR current_setting('transaction_isolation')<>'read committed'
    OR current_setting('transaction_read_only')<>'off' OR current_setting('session_replication_role')<>'origin'
    OR NEW.actor_id<>3 THEN RAISE EXCEPTION 'DETAIL_CACHE_NATIVE_OWNER_REQUIRED'; END IF;
  PERFORM id FROM public.usuarios_admin WHERE id=3 AND activo=true AND rol::text='SUPER_ADMIN' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'DETAIL_CACHE_NATIVE_OWNER_REQUIRED'; END IF;
  IF expected_environment='PRODUCTION' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('rentabilidad:production-fast-summary:revision:v1',0));
    SELECT revision INTO rev FROM public.rentabilidad_production_fast_revisions
      WHERE graph='production-business-blocks-publication-pin18-v1' ORDER BY revision DESC LIMIT 1;
    SELECT id::text AS id,version,manifest_hash AS hash INTO h FROM public.rentabilidad_publicaciones_analiticas
      ORDER BY version DESC,id DESC LIMIT 1;
  ELSE
    PERFORM pg_advisory_xact_lock(hashtextextended('rentabilidad:fast-get-revision:v1',0));
    SELECT revision INTO rev FROM public.rentabilidad_get_revisions
      WHERE graph='stage-business-blocks-material-get-v1' ORDER BY revision DESC LIMIT 1;
    SELECT id::text AS id,version,source_hash AS hash INTO h FROM public.rentabilidad_snapshots WHERE month=NEW.period
      ORDER BY CASE WHEN kind='PROYECCION' THEN 0 ELSE 1 END,kind ASC,version DESC LIMIT 1;
  END IF;
  IF h IS NULL OR rev IS DISTINCT FROM NEW.revision OR h.id IS DISTINCT FROM NEW.head_id::text
    OR h.version IS DISTINCT FROM NEW.head_version OR h.hash IS DISTINCT FROM NEW.head_hash
    THEN RAISE EXCEPTION 'DETAIL_CACHE_SOURCE_CHANGED'; END IF;
  -- Recursive key census, not a text search over user-facing strings. No individual
  -- salary/identity/config is ever accepted in this public full-report ledger.
  IF EXISTS (WITH RECURSIVE walk(v) AS (
    SELECT NEW.payload->'report'
    UNION ALL
    SELECT child.v FROM walk w CROSS JOIN LATERAL (
      SELECT value AS v FROM jsonb_each(CASE WHEN jsonb_typeof(w.v)='object' THEN w.v ELSE '{}'::jsonb END)
      UNION ALL SELECT value AS v FROM jsonb_array_elements(CASE WHEN jsonb_typeof(w.v)='array' THEN w.v ELSE '[]'::jsonb END)
    ) child
  ) SELECT 1 FROM walk w CROSS JOIN LATERAL jsonb_object_keys(CASE WHEN jsonb_typeof(w.v)='object' THEN w.v ELSE '{}'::jsonb END) k(key)
    WHERE k.key ~* '^(employee_?id|empleado_?id|staffKey|people|employees|empleados|staff|payroll|nominas|nóminas|monthlyCostCents|currentConfig|config|salary|salario|costeTotalEmpresa|coste_total_empresa|assignmentIds|assignmentId|personalAsignado|simulationToken|iban|cuentaCargo|rawOcr|datosOcrRaw|datos_ocr_raw|session|sessions)$'
      OR k.key ~* 'password|credential|api[_-]?key|access[_-]?token|refresh[_-]?token|authorization|secret|^(__proto__|constructor|prototype)$'
    LIMIT 1) THEN RAISE EXCEPTION 'DETAIL_CACHE_PRIVATE_DATA'; END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER rentabilidad_detail_insert_guard BEFORE INSERT ON public.rentabilidad_public_detail_reports
  FOR EACH ROW EXECUTE FUNCTION public.rentabilidad_detail_insert_guard();
ALTER TABLE public.rentabilidad_public_detail_reports ENABLE ALWAYS TRIGGER rentabilidad_detail_insert_guard;
REVOKE ALL ON public.rentabilidad_public_detail_reports FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rentabilidad_detail_insert_guard() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rentabilidad_detail_append_only() FROM PUBLIC;
COMMENT ON TABLE public.rentabilidad_public_detail_reports IS 'Independent public full-report append-only cache; per mode, environment, current source revision, head, conversion and business engine. No individual employee costs. Optional: absence is a legacy fallback.';
