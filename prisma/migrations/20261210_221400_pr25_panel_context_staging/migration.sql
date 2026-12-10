-- PR25: contexto explícito de prueba, no facturas, asignaciones nativas ni sesiones.
-- Aplicación controlada sólo staging; nunca se ejecuta desde build.
DO $$ BEGIN
  IF current_database()<>'io_staging_finanzas' OR current_user<>'io_staging_finanzas'
    OR current_setting('transaction_read_only')<>'off' OR current_setting('session_replication_role')<>'origin'
  THEN RAISE EXCEPTION 'RENTABILIDAD_STAGING_REQUIRED' USING ERRCODE='55000'; END IF;
END $$;
CREATE TABLE public.rentabilidad_pr25_panel_context (
  year text NOT NULL CHECK (year ~ '^20[0-9]{2}$'),
  version integer NOT NULL CHECK (version>0),
  source_hash text NOT NULL CHECK (source_hash ~ '^[a-f0-9]{64}$'),
  previous_hash text CHECK (previous_hash ~ '^[a-f0-9]{64}$'),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload)='object' AND payload->>'schema'='PR25_PANEL_CONTEXT_V1'
    AND payload->>'year'=year AND jsonb_typeof(payload->'lines')='array'
    AND jsonb_typeof(payload->'groups')='array' AND jsonb_typeof(payload->'sourceManifest')='array'
    AND octet_length(payload::text)<=6000000),
  executor text NOT NULL CHECK (length(btrim(executor)) BETWEEN 3 AND 240),
  authorization_note text NOT NULL CHECK (length(btrim(authorization_note)) BETWEEN 10 AND 1000),
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (year,version)
);
CREATE FUNCTION public.rentabilidad_pr25_panel_context_append_only() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE head integer; prior_hash text;
BEGIN
  IF current_database()<>'io_staging_finanzas' OR current_user<>'io_staging_finanzas'
    OR current_setting('session_replication_role')<>'origin'
  THEN RAISE EXCEPTION 'RENTABILIDAD_STAGING_REQUIRED' USING ERRCODE='55000'; END IF;
  IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'RENTABILIDAD_APPEND_ONLY' USING ERRCODE='55000'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('rentabilidad:pr25:panel-context',0));
  SELECT version,source_hash INTO head,prior_hash FROM public.rentabilidad_pr25_panel_context
    WHERE year=NEW.year ORDER BY version DESC LIMIT 1;
  IF NEW.version<>coalesce(head,0)+1 OR NEW.previous_hash IS DISTINCT FROM prior_hash
  THEN RAISE EXCEPTION 'PR25_CONTEXT_VERSION_CONFLICT' USING ERRCODE='23514'; END IF;
  IF NEW.payload->>'executor' IS DISTINCT FROM NEW.executor
    OR jsonb_typeof(NEW.payload->'authorizedAt') IS DISTINCT FROM 'string'
    OR jsonb_typeof(NEW.payload->'declaredBy') IS DISTINCT FROM 'string'
    OR NOT NEW.payload ? 'income' OR jsonb_typeof(NEW.payload->'income') NOT IN ('null','object')
  THEN RAISE EXCEPTION 'PR25_CONTEXT_PAYLOAD_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER rentabilidad_pr25_panel_context_no_mutation
BEFORE INSERT OR UPDATE OR DELETE ON public.rentabilidad_pr25_panel_context
FOR EACH ROW EXECUTE FUNCTION public.rentabilidad_pr25_panel_context_append_only();
CREATE TRIGGER rentabilidad_pr25_panel_context_no_truncate
BEFORE TRUNCATE ON public.rentabilidad_pr25_panel_context
FOR EACH STATEMENT EXECUTE FUNCTION public.rentabilidad_pr25_panel_context_append_only();
ALTER TABLE public.rentabilidad_pr25_panel_context ENABLE ALWAYS TRIGGER rentabilidad_pr25_panel_context_no_mutation;
ALTER TABLE public.rentabilidad_pr25_panel_context ENABLE ALWAYS TRIGGER rentabilidad_pr25_panel_context_no_truncate;
