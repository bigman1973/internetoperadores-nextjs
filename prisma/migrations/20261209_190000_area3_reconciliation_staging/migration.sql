-- PR25. Aplicación manual autorizada por el padre, SOLO STAGING. No ejecutar desde build.
-- Namespace vacío: ninguna asignación, regla, factura ni alteración de fuentes/totales inicial.
DO $$ BEGIN
  IF current_database()<>'io_staging_finanzas' OR current_user<>'io_staging_finanzas'
    OR current_setting('transaction_read_only')<>'off' OR current_setting('session_replication_role')<>'origin'
  THEN RAISE EXCEPTION 'RENTABILIDAD_STAGING_REQUIRED' USING ERRCODE='55000'; END IF;
END $$;
CREATE TABLE public.rentabilidad_reconciliation_events (
  id text PRIMARY KEY,
  kind text NOT NULL CHECK(kind IN ('assignment','rule','alert','manual_google')),
  provider text NOT NULL CHECK(provider IN ('ZOOM','CLOUD_101','ACENS','GOOGLE_WORKSPACE')),
  stable_key text NOT NULL CHECK(length(btrim(stable_key)) BETWEEN 1 AND 240),
  version integer NOT NULL CHECK(version>0),
  source_hash text NOT NULL CHECK(source_hash ~ '^[a-f0-9]{64}$'),
  payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object' AND coalesce(payload->>'schema','')='PR25_RECONCILIATION_V1'),
  actor_id integer NOT NULL REFERENCES public.usuarios_admin(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 3 AND 1000),
  request_id text NOT NULL UNIQUE CHECK(request_id ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'),
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(kind,provider,stable_key,version)
);
CREATE INDEX rentabilidad_reconciliation_provider_idx ON public.rentabilidad_reconciliation_events(provider,kind,stable_key,version DESC);
CREATE FUNCTION public.rentabilidad_reconciliation_text_valid(v jsonb, maximum integer DEFAULT 240) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,public AS $$
  SELECT coalesce(jsonb_typeof(v)='string' AND length(btrim(v#>>'{}')) BETWEEN 1 AND maximum,false)
$$;
CREATE FUNCTION public.rentabilidad_reconciliation_target_valid(target jsonb, provider text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,public AS $$
  SELECT coalesce(jsonb_typeof(target)='object' AND CASE target->>'kind'
    WHEN 'contract' THEN public.rentabilidad_reconciliation_text_valid(target->'contractCode')
      AND ((target) - ARRAY['kind','contractCode'])='{}'::jsonb
    WHEN 'native_sale' THEN provider='ZOOM' AND public.rentabilidad_reconciliation_text_valid(target->'saleId')
      AND ((target) - ARRAY['kind','saleId'])='{}'::jsonb
    WHEN 'internal' THEN ((target) - ARRAY['kind'])='{}'::jsonb
    WHEN 'no_sale' THEN ((target) - ARRAY['kind'])='{}'::jsonb
    ELSE false END,false)
$$;
CREATE FUNCTION public.rentabilidad_reconciliation_signature_valid(signature jsonb, provider text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,public AS $$
  SELECT coalesce(jsonb_typeof(signature)='object' AND signature->>'provider'=provider
    AND ((signature) - ARRAY['provider','reference','domain'])='{}'::jsonb
    AND jsonb_typeof(signature->'reference') IN ('string','null')
    AND jsonb_typeof(signature->'domain') IN ('string','null')
    AND (signature->'reference'='null'::jsonb OR public.rentabilidad_reconciliation_text_valid(signature->'reference'))
    AND (signature->'domain'='null'::jsonb OR (public.rentabilidad_reconciliation_text_valid(signature->'domain')
      AND signature->>'domain' ~ '^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$'))
    AND (signature->>'reference' IS NOT NULL OR signature->>'domain' IS NOT NULL),false)
$$;
CREATE FUNCTION public.rentabilidad_reconciliation_append_only() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE head integer; prior_hash text; p jsonb; input jsonb; line jsonb; sale jsonb; allowed text[];
BEGIN
  IF current_database()<>'io_staging_finanzas' OR current_user<>'io_staging_finanzas'
    OR current_setting('session_replication_role')<>'origin'
  THEN RAISE EXCEPTION 'RENTABILIDAD_STAGING_REQUIRED' USING ERRCODE='55000'; END IF;
  IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'RENTABILIDAD_APPEND_ONLY' USING ERRCODE='55000'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.usuarios_admin WHERE id=NEW.actor_id AND activo=true AND rol::text='SUPER_ADMIN')
  THEN RAISE EXCEPTION 'RENTABILIDAD_SUPERADMIN_REQUIRED' USING ERRCODE='42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('rentabilidad:reconciliation:v1',0));
  SELECT version,source_hash INTO head,prior_hash FROM public.rentabilidad_reconciliation_events
    WHERE kind=NEW.kind AND provider=NEW.provider AND stable_key=NEW.stable_key ORDER BY version DESC LIMIT 1;
  IF NEW.version<>coalesce(head,0)+1 OR NEW.payload->>'previousHash' IS DISTINCT FROM prior_hash
  THEN RAISE EXCEPTION 'RECONCILIATION_VERSION_CONFLICT' USING ERRCODE='23514'; END IF;
  p:=NEW.payload;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p->>'schema' IS DISTINCT FROM 'PR25_RECONCILIATION_V1'
    OR p->>'provider' IS DISTINCT FROM NEW.provider OR p->>'requestId' IS DISTINCT FROM NEW.request_id
    OR jsonb_typeof(p->'requestHash') IS DISTINCT FROM 'string' OR p->>'requestHash' !~ '^[a-f0-9]{64}$'
    OR NOT (p ? 'previousHash') OR jsonb_typeof(p->'previousHash') NOT IN ('null','string')
    OR (NEW.kind='assignment' AND p->>'action' IS DISTINCT FROM 'assign')
    OR (NEW.kind='rule' AND p->>'action' IS DISTINCT FROM 'rule')
    OR (NEW.kind='alert' AND coalesce(p->>'action','') NOT IN ('resolve','reopen'))
    OR (NEW.kind='manual_google' AND (NEW.provider<>'GOOGLE_WORKSPACE' OR p->>'action' IS DISTINCT FROM 'manual_google'))
  THEN RAISE EXCEPTION 'RECONCILIATION_PAYLOAD_INVALID' USING ERRCODE='23514'; END IF;
  allowed:=ARRAY['schema','action','provider','requestId','requestHash','previousHash'];
  IF NEW.kind='assignment' THEN
    allowed:=allowed||ARRAY['lineKey','sourceHash','sourceVersion','amountCents','target','month','state','sale'];
    IF NOT public.rentabilidad_reconciliation_text_valid(p->'lineKey') OR p->>'lineKey' IS DISTINCT FROM NEW.stable_key
      OR jsonb_typeof(p->'sourceHash') IS DISTINCT FROM 'string' OR p->>'sourceHash' !~ '^[a-f0-9]{64}$'
      OR NOT public.rentabilidad_reconciliation_text_valid(p->'sourceVersion')
      OR jsonb_typeof(p->'amountCents') IS DISTINCT FROM 'string' OR p->>'amountCents' !~ '^-?[0-9]+$'
      OR NOT public.rentabilidad_reconciliation_target_valid(p->'target',NEW.provider)
      OR jsonb_typeof(p->'month') IS DISTINCT FROM 'string' OR p->>'month' !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'
      OR p->>'state' IS DISTINCT FROM 'REAL' OR NOT (p ? 'sale') OR jsonb_typeof(p->'sale') NOT IN ('null','object')
    THEN RAISE EXCEPTION 'RECONCILIATION_ASSIGNMENT_INVALID' USING ERRCODE='23514'; END IF;
    sale:=p->'sale';
    IF jsonb_typeof(sale)='object' AND (NEW.provider<>'ZOOM'
      OR ((sale) - ARRAY['id','number','month','clientCode','clientName','sourceHash'])<>'{}'::jsonb
      OR NOT public.rentabilidad_reconciliation_text_valid(sale->'id') OR NOT public.rentabilidad_reconciliation_text_valid(sale->'number')
      OR NOT public.rentabilidad_reconciliation_text_valid(sale->'clientCode') OR NOT public.rentabilidad_reconciliation_text_valid(sale->'clientName')
      OR jsonb_typeof(sale->'sourceHash') IS DISTINCT FROM 'string' OR sale->>'sourceHash' !~ '^[a-f0-9]{64}$'
      OR sale->>'month' IS DISTINCT FROM p->>'month')
    THEN RAISE EXCEPTION 'RECONCILIATION_NATIVE_SALE_INVALID' USING ERRCODE='23514'; END IF;
    IF (p#>>'{target,kind}'='native_sale' AND (jsonb_typeof(sale) IS DISTINCT FROM 'object' OR p#>>'{target,saleId}' IS DISTINCT FROM sale->>'id'))
      OR (NEW.provider='ZOOM' AND p#>>'{target,kind}'='contract' AND jsonb_typeof(sale) IS DISTINCT FROM 'object')
      OR (p#>>'{target,kind}' IN ('internal','no_sale') AND jsonb_typeof(sale) IS DISTINCT FROM 'null')
    THEN RAISE EXCEPTION 'RECONCILIATION_NATIVE_SALE_INVALID' USING ERRCODE='23514'; END IF;
  ELSIF NEW.kind='rule' THEN
    allowed:=allowed||ARRAY['key','signature','target','effectiveFrom','effectiveTo','active','nativeClient'];
    IF NOT public.rentabilidad_reconciliation_text_valid(p->'key') OR p->>'key' IS DISTINCT FROM NEW.stable_key OR NOT public.rentabilidad_reconciliation_signature_valid(p->'signature',NEW.provider)
      OR NOT public.rentabilidad_reconciliation_target_valid(p->'target',NEW.provider)
      OR jsonb_typeof(p->'effectiveFrom') IS DISTINCT FROM 'string' OR p->>'effectiveFrom' !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'
      OR NOT (p ? 'effectiveTo') OR jsonb_typeof(p->'effectiveTo') NOT IN ('null','string')
      OR (jsonb_typeof(p->'effectiveTo')='string' AND (p->>'effectiveTo' !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$' OR p->>'effectiveTo'<p->>'effectiveFrom'))
      OR jsonb_typeof(p->'active') IS DISTINCT FROM 'boolean'
    THEN RAISE EXCEPTION 'RECONCILIATION_RULE_INVALID' USING ERRCODE='23514'; END IF;
    IF p ? 'nativeClient' AND (p#>>'{target,kind}'<>'native_sale' OR jsonb_typeof(p->'nativeClient') IS DISTINCT FROM 'object'
      OR ((p->'nativeClient') - ARRAY['clientCode','clientName'])<>'{}'::jsonb
      OR NOT public.rentabilidad_reconciliation_text_valid(p#>'{nativeClient,clientCode}')
      OR NOT public.rentabilidad_reconciliation_text_valid(p#>'{nativeClient,clientName}'))
    THEN RAISE EXCEPTION 'RECONCILIATION_RULE_NATIVE_CLIENT_INVALID' USING ERRCODE='23514'; END IF;
    IF p#>>'{target,kind}'='native_sale' AND p->'active'='true'::jsonb AND NOT (p ? 'nativeClient')
    THEN RAISE EXCEPTION 'RECONCILIATION_RULE_NATIVE_CLIENT_INVALID' USING ERRCODE='23514'; END IF;
  ELSIF NEW.kind='alert' THEN
    allowed:=allowed||ARRAY['alertKey','month','state','type'];
    IF NOT public.rentabilidad_reconciliation_text_valid(p->'alertKey') OR p->>'alertKey' IS DISTINCT FROM NEW.stable_key
      OR jsonb_typeof(p->'month') IS DISTINCT FROM 'string' OR p->>'month' !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'
      OR (p->>'action'='resolve' AND p->>'state' IS DISTINCT FROM 'resolved') OR (p->>'action'='reopen' AND p->>'state' IS DISTINCT FROM 'open')
      OR coalesce(p->>'type','') NOT IN ('SALE_WITHOUT_COST','COST_WITHOUT_SALE','PRICE_BELOW_COST','GOOGLE_INVOICE_GAP','SOURCE_REVIEW','CLIENT_NEGATIVE_MARGIN')
      OR (p->>'type'='CLIENT_NEGATIVE_MARGIN' AND NEW.provider<>'ZOOM')
    THEN RAISE EXCEPTION 'RECONCILIATION_ALERT_INVALID' USING ERRCODE='23514'; END IF;
  ELSE
    allowed:=allowed||ARRAY['input']; input:=p->'input';
    IF jsonb_typeof(input) IS DISTINCT FROM 'object'
      OR ((input) - ARRAY['action','provider','requestId','expectedVersion','expectedHash','reason','invoiceNumber','invoiceDate','amount','documentReference','lines','confirmed'])<>'{}'::jsonb
      OR input->>'action' IS DISTINCT FROM 'manual_google' OR input->>'provider' IS DISTINCT FROM 'GOOGLE_WORKSPACE'
      OR input->>'requestId' IS DISTINCT FROM NEW.request_id OR input->>'reason' IS DISTINCT FROM NEW.reason
      OR input->'expectedVersion' IS DISTINCT FROM to_jsonb(NEW.version-1) OR input->'expectedHash' IS DISTINCT FROM coalesce(to_jsonb(prior_hash),'null'::jsonb)
      OR input->'confirmed' IS DISTINCT FROM 'true'::jsonb
      OR NOT public.rentabilidad_reconciliation_text_valid(input->'invoiceNumber') OR NOT public.rentabilidad_reconciliation_text_valid(input->'documentReference')
      OR jsonb_typeof(input->'invoiceDate') IS DISTINCT FROM 'string' OR input->>'invoiceDate' !~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$'
      OR jsonb_typeof(input->'amount') IS DISTINCT FROM 'string' OR input->>'amount' !~ '^-?[0-9]{1,10}(\.[0-9]{1,2})?$'
      OR jsonb_typeof(input->'lines') IS DISTINCT FROM 'array'
    THEN RAISE EXCEPTION 'RECONCILIATION_GOOGLE_INVALID' USING ERRCODE='23514'; END IF;
    BEGIN
      IF to_char((input->>'invoiceDate')::date,'YYYY-MM-DD')<>input->>'invoiceDate' THEN RAISE EXCEPTION 'invalid'; END IF;
    EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'RECONCILIATION_GOOGLE_DATE_INVALID' USING ERRCODE='23514'; END;
    IF jsonb_array_length(input->'lines') NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'RECONCILIATION_GOOGLE_LINES_INVALID' USING ERRCODE='23514'; END IF;
    FOR line IN SELECT value FROM jsonb_array_elements(input->'lines') LOOP
      IF jsonb_typeof(line) IS DISTINCT FROM 'object' OR ((line) - ARRAY['description','amount','reference','domain'])<>'{}'::jsonb
        OR NOT public.rentabilidad_reconciliation_text_valid(line->'description',2000)
        OR jsonb_typeof(line->'amount') IS DISTINCT FROM 'string' OR line->>'amount' !~ '^-?[0-9]{1,10}(\.[0-9]{1,2})?$'
        OR NOT (line ? 'reference') OR NOT (line ? 'domain')
        OR NOT public.rentabilidad_reconciliation_signature_valid(jsonb_build_object('provider','GOOGLE_WORKSPACE','reference',line->'reference','domain',line->'domain'),'GOOGLE_WORKSPACE')
          AND NOT (line->'reference'='null'::jsonb AND line->'domain'='null'::jsonb)
      THEN RAISE EXCEPTION 'RECONCILIATION_GOOGLE_LINES_INVALID' USING ERRCODE='23514'; END IF;
    END LOOP;
    IF (SELECT sum((value->>'amount')::numeric) FROM jsonb_array_elements(input->'lines'))<>(input->>'amount')::numeric
    THEN RAISE EXCEPTION 'RECONCILIATION_INVOICE_BUDGET' USING ERRCODE='23514'; END IF;
  END IF;
  IF ((p) - allowed)<>'{}'::jsonb THEN RAISE EXCEPTION 'RECONCILIATION_PAYLOAD_EXTRA' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER rentabilidad_reconciliation_no_mutation
BEFORE INSERT OR UPDATE OR DELETE ON public.rentabilidad_reconciliation_events
FOR EACH ROW EXECUTE FUNCTION public.rentabilidad_reconciliation_append_only();
CREATE TRIGGER rentabilidad_reconciliation_no_truncate
BEFORE TRUNCATE ON public.rentabilidad_reconciliation_events
FOR EACH STATEMENT EXECUTE FUNCTION public.rentabilidad_reconciliation_append_only();
ALTER TABLE public.rentabilidad_reconciliation_events ENABLE ALWAYS TRIGGER rentabilidad_reconciliation_no_mutation;
ALTER TABLE public.rentabilidad_reconciliation_events ENABLE ALWAYS TRIGGER rentabilidad_reconciliation_no_truncate;
