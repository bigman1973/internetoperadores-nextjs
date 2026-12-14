-- Derived public presentation only. Controlled staging application, never from build.
DO $$ BEGIN
  IF current_database()<>'io_staging_finanzas' OR current_user<>'io_staging_finanzas'
    OR current_setting('transaction_read_only')<>'off' OR current_setting('session_replication_role')<>'origin'
  THEN RAISE EXCEPTION 'RENTABILIDAD_STAGING_REQUIRED' USING ERRCODE='55000'; END IF;
END $$;
CREATE TABLE public.rentabilidad_runtime_presentations (
  scope_hash text NOT NULL CHECK (scope_hash ~ '^[a-f0-9]{64}$'),
  schema_version text NOT NULL CHECK (schema_version='PR25_RUNTIME_PRESENTATION_V1'),
  period text NOT NULL CHECK (period ~ '^2026-(0[1-9]|1[0-2])$'),
  revision bigint NOT NULL CHECK (revision>0),
  source_hash text NOT NULL CHECK (source_hash ~ '^[a-f0-9]{64}$'),
  snapshot_id uuid NOT NULL,
  snapshot_version integer NOT NULL CHECK (snapshot_version>0),
  snapshot_hash text NOT NULL CHECK (snapshot_hash ~ '^[a-f0-9]{64}$'),
  summary jsonb NOT NULL CHECK (jsonb_typeof(summary)='object' AND octet_length(summary::text)<=1048576),
  summary_hash text NOT NULL CHECK (summary_hash ~ '^[a-f0-9]{64}$'),
  report jsonb NOT NULL CHECK (jsonb_typeof(report)='object' AND report->>'mode'='real' AND octet_length(report::text)<=33554432),
  report_hash text NOT NULL CHECK (report_hash ~ '^[a-f0-9]{64}$'),
  actor_id integer NOT NULL CHECK (actor_id=3),
  prepared_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(scope_hash,period,source_hash)
);
CREATE FUNCTION public.rentabilidad_runtime_append_only() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF current_database()<>'io_staging_finanzas' OR current_user<>'io_staging_finanzas'
    OR current_setting('session_replication_role')<>'origin'
  THEN RAISE EXCEPTION 'RENTABILIDAD_STAGING_REQUIRED' USING ERRCODE='55000'; END IF;
  IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'RENTABILIDAD_APPEND_ONLY' USING ERRCODE='55000'; END IF;
  IF NEW.actor_id<>3 OR NOT EXISTS(SELECT 1 FROM public.usuarios_admin WHERE id=3 AND activo=true AND rol::text='SUPER_ADMIN')
  THEN RAISE EXCEPTION 'RENTABILIDAD_SUPERADMIN_REQUIRED' USING ERRCODE='55000'; END IF;
  IF NEW.summary->>'period' IS DISTINCT FROM NEW.period OR NEW.summary->>'revision' IS DISTINCT FROM NEW.revision::text
    OR NEW.report->>'period' IS DISTINCT FROM NEW.period
    OR NEW.summary->'snapshot'->>'id' IS DISTINCT FROM NEW.snapshot_id::text
    OR NEW.summary->'snapshot'->>'version' IS DISTINCT FROM NEW.snapshot_version::text
    OR NEW.summary->'snapshot'->>'sourceHash' IS DISTINCT FROM NEW.snapshot_hash
    OR NEW.report->'snapshot'->>'id' IS DISTINCT FROM NEW.snapshot_id::text
    OR NEW.report->'snapshot'->>'version' IS DISTINCT FROM NEW.snapshot_version::text
    OR NEW.report->'snapshot'->>'sourceHash' IS DISTINCT FROM NEW.snapshot_hash
  THEN RAISE EXCEPTION 'RUNTIME_PRESENTATION_HEAD_MISMATCH' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER rentabilidad_runtime_immutable BEFORE INSERT OR UPDATE OR DELETE
ON public.rentabilidad_runtime_presentations FOR EACH ROW EXECUTE FUNCTION public.rentabilidad_runtime_append_only();
CREATE TRIGGER rentabilidad_runtime_no_truncate BEFORE TRUNCATE
ON public.rentabilidad_runtime_presentations FOR EACH STATEMENT EXECUTE FUNCTION public.rentabilidad_runtime_append_only();
ALTER TABLE public.rentabilidad_runtime_presentations ENABLE ALWAYS TRIGGER rentabilidad_runtime_immutable;
ALTER TABLE public.rentabilidad_runtime_presentations ENABLE ALWAYS TRIGGER rentabilidad_runtime_no_truncate;
