-- PR25 Production, NEW EMPTY namespaces only. Base main 3a560a3c.
-- Manual, separately authorized ONE explicit BEGIN/COMMIT transaction; NOT migrate deploy.
-- Execute only after external endpoint proof and reviewed catalog/source preflight receipt.
-- No native function/trigger replacement, no financial source writes, no initial data.
-- Session assertions below are coordination gates, NOT authentication of a SQL superuser.
DO $preflight$
DECLARE object_name text;
BEGIN
  IF current_database()<>'railway' OR current_user<>'postgres' OR session_user<>'postgres'
    OR current_setting('port')::integer IS DISTINCT FROM 5432
    OR current_setting('transaction_read_only')<>'off'
    OR current_setting('transaction_isolation')<>'read committed'
    OR current_setting('session_replication_role')<>'origin'
    OR current_setting('rentabilidad.pr25_ddl_authorized',true) IS DISTINCT FROM 'yes'
    OR current_setting('rentabilidad.pr25_preflight_catalog_reviewed',true) IS DISTINCT FROM 'yes'
  THEN RAISE EXCEPTION 'PR25_PRODUCTION_DDL_PRECONDITIONS_REQUIRED' USING ERRCODE='55000'; END IF;
  PERFORM id FROM public.usuarios_admin WHERE id=3 AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1 FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'RENTABILIDAD_SUPERADMIN_REQUIRED' USING ERRCODE='42501'; END IF;
  FOREACH object_name IN ARRAY ARRAY[
    'rentabilidad_reconciliation_events','rentabilidad_pr25_panel_context','rentabilidad_runtime_presentations',
    'rentabilidad_reconciliation_provider_idx',
    'rentabilidad_reconciliation_events_pkey','rentabilidad_reconciliation_events_request_id_key',
    'rentabilidad_reconciliation_event_version_key',
    'rentabilidad_pr25_panel_context_pkey','rentabilidad_runtime_presentations_pkey'
  ] LOOP
    IF EXISTS(SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relname=object_name)
      OR EXISTS(SELECT 1 FROM pg_catalog.pg_type t JOIN pg_catalog.pg_namespace n ON n.oid=t.typnamespace
      WHERE n.nspname='public' AND t.typname=object_name)
    THEN RAISE EXCEPTION 'PR25_OBJECT_NAME_PREEXISTS: %',object_name USING ERRCODE='55000'; END IF;
  END LOOP;
  -- Any overload of a NEW function name is a blocker: never replace an unknown preimage.
  FOREACH object_name IN ARRAY ARRAY[
    'rentabilidad_reconciliation_text_valid','rentabilidad_reconciliation_shared_valid',
    'rentabilidad_reconciliation_target_valid','rentabilidad_reconciliation_signature_valid',
    'rentabilidad_reconciliation_append_only','rentabilidad_pr25_panel_context_append_only',
    'rentabilidad_runtime_append_only'
  ] LOOP
    IF EXISTS(SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.proname=object_name)
    THEN RAISE EXCEPTION 'PR25_FUNCTION_NAME_PREEXISTS: %',object_name USING ERRCODE='55000'; END IF;
  END LOOP;
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_trigger WHERE tgname=ANY(ARRAY[
    'rentabilidad_reconciliation_no_mutation','rentabilidad_reconciliation_no_truncate',
    'rentabilidad_pr25_panel_context_no_mutation','rentabilidad_pr25_panel_context_no_truncate',
    'rentabilidad_runtime_immutable','rentabilidad_runtime_no_truncate']))
  THEN RAISE EXCEPTION 'PR25_TRIGGER_NAME_PREEXISTS' USING ERRCODE='55000'; END IF;
  FOREACH object_name IN ARRAY ARRAY[
    'usuarios_admin','facturas','facturas_emitidas','facturas_recibidas','vinculaciones_facturas',
    'componentes_venta_servicio','proveedores_venta_referencia','contratos_draxton',
    'contratos_proveedor_draxton','personal_contratos_draxton','nominas','guardia_asignaciones',
    'guardia_config','empresas_grupo_draxton','clientes_web','rentabilidad_versiones',
    'rentabilidad_lineas','rentabilidad_snapshots','rentabilidad_versiones_privadas',
    'rentabilidad_publicaciones_analiticas','rentabilidad_instalaciones_versiones',
    'rentabilidad_production_fast_revisions','rentabilidad_production_fast_summaries',
    'rentabilidad_public_detail_reports'
  ] LOOP
    IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relname=object_name AND c.relkind='r'
      AND pg_catalog.pg_get_userbyid(c.relowner)='postgres')
    THEN RAISE EXCEPTION 'PR25_DEPENDENCY_OWNER_REQUIRED: %',object_name USING ERRCODE='55000'; END IF;
  END LOOP;
  IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure('public.rentabilidad_production_fast_bump()')
    AND p.proowner=(SELECT oid FROM pg_catalog.pg_roles WHERE rolname='postgres')
    AND NOT p.prosecdef AND p.prorettype='trigger'::regtype AND p.pronargs=0
    AND p.proconfig=ARRAY['search_path=pg_catalog, public']::text[])
    OR NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc p WHERE p.oid=to_regprocedure('public.rentabilidad_detail_insert_guard()')
    AND p.proowner=(SELECT oid FROM pg_catalog.pg_roles WHERE rolname='postgres')
    AND NOT p.prosecdef AND p.prorettype='trigger'::regtype AND p.pronargs=0)
  THEN RAISE EXCEPTION 'PR25_NATIVE_FUNCTION_REVIEW_REQUIRED' USING ERRCODE='55000'; END IF;
  IF (SELECT count(*) FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.proname IN ('rentabilidad_production_fast_bump','rentabilidad_detail_insert_guard'))<>2
  THEN RAISE EXCEPTION 'PR25_NATIVE_FUNCTION_OVERLOAD_REVIEW_REQUIRED' USING ERRCODE='55000'; END IF;
  IF (SELECT count(*) FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid=t.tgrelid
    JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public'
    AND c.relname=ANY(ARRAY['facturas','facturas_emitidas','facturas_recibidas','vinculaciones_facturas',
      'componentes_venta_servicio','proveedores_venta_referencia','contratos_draxton',
      'contratos_proveedor_draxton','personal_contratos_draxton','nominas','guardia_asignaciones',
      'guardia_config','empresas_grupo_draxton','clientes_web','rentabilidad_versiones','rentabilidad_lineas',
      'rentabilidad_snapshots','rentabilidad_versiones_privadas','rentabilidad_publicaciones_analiticas',
      'rentabilidad_instalaciones_versiones']) AND t.tgname='rentabilidad_production_fast_revision'
    AND t.tgtype=62 AND t.tgenabled='A' AND NOT t.tgisinternal AND t.tgqual IS NULL AND t.tgnargs=0
    AND t.tgfoid=to_regprocedure('public.rentabilidad_production_fast_bump()'))<>20
    OR (SELECT count(*) FROM pg_catalog.pg_trigger t WHERE t.tgrelid=to_regclass('public.rentabilidad_public_detail_reports')
      AND t.tgenabled='A' AND NOT t.tgisinternal AND t.tgqual IS NULL AND t.tgnargs=0
      AND ((t.tgname='rentabilidad_detail_immutable' AND t.tgtype=58
        AND t.tgfoid=to_regprocedure('public.rentabilidad_detail_append_only()'))
        OR (t.tgname='rentabilidad_detail_insert_guard' AND t.tgtype=7
        AND t.tgfoid=to_regprocedure('public.rentabilidad_detail_insert_guard()'))))<>2
  THEN RAISE EXCEPTION 'PR25_NATIVE_TRIGGER_COVERAGE_REQUIRED' USING ERRCODE='55000'; END IF;
END
$preflight$;

CREATE TABLE public.rentabilidad_reconciliation_events (
  id text PRIMARY KEY CHECK(id ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'),
  kind text NOT NULL CHECK(kind IN ('assignment','rule','alert','manual_google')),
  provider text NOT NULL CHECK(provider IN ('ZOOM','CLOUD_101','ACENS','GOOGLE_WORKSPACE')),
  stable_key text NOT NULL CHECK(length(btrim(stable_key)) BETWEEN 1 AND 240),
  version integer NOT NULL CHECK(version>0),
  source_hash text NOT NULL CHECK(source_hash ~ '^[a-f0-9]{64}$'),
  payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object' AND coalesce(payload->>'schema','')='PR25_RECONCILIATION_V1' AND octet_length(payload::text)<=128000),
  actor_id integer NOT NULL CHECK(actor_id=3) REFERENCES public.usuarios_admin(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 3 AND 1000),
  request_id text NOT NULL UNIQUE CHECK(request_id ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'),
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT rentabilidad_reconciliation_event_version_key UNIQUE(kind,provider,stable_key,version)
);
CREATE INDEX rentabilidad_reconciliation_provider_idx ON public.rentabilidad_reconciliation_events(provider,kind,stable_key,version DESC);
CREATE FUNCTION public.rentabilidad_reconciliation_text_valid(v jsonb, maximum integer DEFAULT 240) RETURNS boolean
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog,public AS $$
  SELECT coalesce(jsonb_typeof(v)='string' AND length(btrim(v#>>'{}')) BETWEEN 1 AND maximum,false)
$$;
CREATE FUNCTION public.rentabilidad_reconciliation_shared_valid(target jsonb, provider text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog,public AS $$
DECLARE recipient jsonb; item jsonb; code text; group_key text;
  clients text[]:=ARRAY[]::text[]; groups text[]:=ARRAY[]::text[]; contracts text[]:=ARRAY[]::text[];
  local_contracts text[]; provenance text[];
BEGIN
  IF provider NOT IN ('CLOUD_101','ACENS','GOOGLE_WORKSPACE') OR provider IS NULL
    OR jsonb_typeof(target) IS DISTINCT FROM 'object' OR target->>'kind' IS DISTINCT FROM 'shared'
    OR (target - ARRAY['kind','recipients'])<>'{}'::jsonb
    OR jsonb_typeof(target->'recipients') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
  IF jsonb_array_length(target->'recipients') NOT BETWEEN 1 AND 200 THEN RETURN false; END IF;
  FOR recipient IN SELECT value FROM jsonb_array_elements(target->'recipients') LOOP
    IF jsonb_typeof(recipient) IS DISTINCT FROM 'object'
      OR (recipient - ARRAY['clientCodes','contractCode','provenanceContractCodes','groupKey','groupName'])<>'{}'::jsonb
      OR NOT public.rentabilidad_reconciliation_text_valid(recipient->'contractCode')
      OR jsonb_typeof(recipient->'clientCodes') IS DISTINCT FROM 'array'
      OR jsonb_typeof(recipient->'provenanceContractCodes') IS DISTINCT FROM 'array'
    THEN RETURN false; END IF;
    IF jsonb_array_length(recipient->'clientCodes') NOT BETWEEN 1 AND 200
      OR jsonb_array_length(recipient->'provenanceContractCodes')>200 THEN RETURN false; END IF;
    IF recipient ? 'groupKey' THEN
      IF NOT public.rentabilidad_reconciliation_text_valid(recipient->'groupKey') THEN RETURN false; END IF;
      group_key:=btrim(recipient->>'groupKey');
      IF group_key=ANY(groups) THEN RETURN false; END IF;
      groups:=array_append(groups,group_key);
    ELSIF jsonb_array_length(recipient->'clientCodes')<>1 OR recipient ? 'groupName' THEN RETURN false;
    END IF;
    IF recipient ? 'groupName' AND NOT public.rentabilidad_reconciliation_text_valid(recipient->'groupName') THEN RETURN false; END IF;
    FOR item IN SELECT value FROM jsonb_array_elements(recipient->'clientCodes') LOOP
      IF NOT public.rentabilidad_reconciliation_text_valid(item) THEN RETURN false; END IF;
      code:=btrim(item#>>'{}');
      IF code=ANY(clients) THEN RETURN false; END IF;
      clients:=array_append(clients,code);
    END LOOP;
    local_contracts:=ARRAY[btrim(recipient->>'contractCode')]; provenance:=ARRAY[]::text[];
    FOR item IN SELECT value FROM jsonb_array_elements(recipient->'provenanceContractCodes') LOOP
      IF NOT public.rentabilidad_reconciliation_text_valid(item) THEN RETURN false; END IF;
      code:=btrim(item#>>'{}');
      IF code=ANY(provenance) THEN RETURN false; END IF;
      provenance:=array_append(provenance,code);
      IF NOT code=ANY(local_contracts) THEN local_contracts:=array_append(local_contracts,code); END IF;
    END LOOP;
    FOREACH code IN ARRAY local_contracts LOOP
      IF code=ANY(contracts) THEN RETURN false; END IF;
      contracts:=array_append(contracts,code);
    END LOOP;
  END LOOP;
  RETURN true;
END $$;
CREATE FUNCTION public.rentabilidad_reconciliation_target_valid(target jsonb, provider text) RETURNS boolean
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog,public AS $$
  SELECT coalesce(jsonb_typeof(target)='object' AND CASE target->>'kind'
    WHEN 'contract' THEN public.rentabilidad_reconciliation_text_valid(target->'contractCode')
      AND (target - ARRAY['kind','contractCode'])='{}'::jsonb
    WHEN 'native_sale' THEN provider='ZOOM' AND public.rentabilidad_reconciliation_text_valid(target->'saleId')
      AND (target - ARRAY['kind','saleId'])='{}'::jsonb
    WHEN 'internal' THEN (target - ARRAY['kind'])='{}'::jsonb
    WHEN 'no_sale' THEN (target - ARRAY['kind'])='{}'::jsonb
    WHEN 'shared' THEN public.rentabilidad_reconciliation_shared_valid(target,provider)
    ELSE false END,false)
$$;
CREATE FUNCTION public.rentabilidad_reconciliation_signature_valid(signature jsonb, provider text) RETURNS boolean
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path=pg_catalog,public AS $$
  SELECT coalesce(jsonb_typeof(signature)='object' AND signature->>'provider'=provider
    AND (signature - ARRAY['provider','reference','domain'])='{}'::jsonb
    AND jsonb_typeof(signature->'reference') IN ('string','null')
    AND jsonb_typeof(signature->'domain') IN ('string','null')
    AND (signature->'reference'='null'::jsonb OR public.rentabilidad_reconciliation_text_valid(signature->'reference'))
    AND (signature->'domain'='null'::jsonb OR (public.rentabilidad_reconciliation_text_valid(signature->'domain')
      AND signature->>'domain' ~ '^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$'))
    AND (signature->>'reference' IS NOT NULL OR signature->>'domain' IS NOT NULL),false)
$$;

CREATE FUNCTION public.rentabilidad_reconciliation_append_only() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
DECLARE head integer; prior_hash text; p jsonb; input jsonb; line jsonb; sale jsonb; allowed text[];
BEGIN
  IF current_database()<>'railway' OR current_user<>'postgres' OR session_user<>'postgres'
    OR current_setting('port')::integer IS DISTINCT FROM 5432
    OR current_setting('transaction_read_only')<>'off'
    OR current_setting('transaction_isolation')<>'read committed'
    OR current_setting('session_replication_role')<>'origin'
  THEN RAISE EXCEPTION 'PR25_PRODUCTION_REQUIRED' USING ERRCODE='55000'; END IF;
  IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'RENTABILIDAD_APPEND_ONLY' USING ERRCODE='55000'; END IF;
  IF NEW.actor_id IS DISTINCT FROM 3
    OR current_setting('rentabilidad.pr25_actor_id',true) IS DISTINCT FROM '3'
    OR current_setting('rentabilidad.pr25_principal_id',true) IS DISTINCT FROM '3'
    OR current_setting('rentabilidad.pr25_is_impersonating',true) IS DISTINCT FROM 'false'
    OR current_setting('rentabilidad.pr25_global_read_only',true) IS DISTINCT FROM 'false'
    OR current_setting('rentabilidad.pr25_finance_deployment_read_only',true) IS DISTINCT FROM 'false'
    OR current_setting('rentabilidad.pr25_io_production_read_only',true) IS DISTINCT FROM 'false'
    OR current_setting('rentabilidad.pr25_external_actions_disabled',true) IS DISTINCT FROM 'true'
    OR current_setting('rentabilidad.pr25_write_authorized',true) IS DISTINCT FROM 'yes'
  THEN RAISE EXCEPTION 'PR25_OPERATIONAL_ACTOR_REQUIRED' USING ERRCODE='42501'; END IF;
  PERFORM id FROM public.usuarios_admin WHERE id=3 AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1 FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'RENTABILIDAD_SUPERADMIN_REQUIRED' USING ERRCODE='42501'; END IF;
  -- Caller must compute canonicalJson/sourceHash and requestHash AFTER validating
  -- the real authenticated request. SQL compares the reviewed per-row receipt;
  -- GUCs are not credentials and cannot authenticate an arbitrary postgres session.
  IF current_setting('rentabilidad.pr25_validated_payload_hash',true) IS DISTINCT FROM NEW.source_hash
    OR current_setting('rentabilidad.pr25_validated_request_hash',true) IS DISTINCT FROM NEW.payload->>'requestHash'
    OR current_setting('rentabilidad.pr25_validated_request_id',true) IS DISTINCT FROM NEW.request_id
  THEN RAISE EXCEPTION 'RECONCILIATION_HASH_RECEIPT_REQUIRED' USING ERRCODE='23514'; END IF;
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


-- Income-only context. No actor invented in root payload; executor remains declared
-- preparation metadata (e.g. Manus), while actor_id and operational principal are 3.
CREATE TABLE public.rentabilidad_pr25_panel_context (
  year text NOT NULL CHECK(year='2026'),
  version integer NOT NULL CHECK(version>0),
  source_hash text NOT NULL CHECK(source_hash ~ '^[a-f0-9]{64}$'),
  previous_hash text CHECK(previous_hash ~ '^[a-f0-9]{64}$'),
  payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object' AND coalesce(payload->>'schema','')='PR25_PANEL_CONTEXT_V1'
    AND coalesce(payload->>'year','')=year AND payload->'sourceManifest' IS NOT DISTINCT FROM '[]'::jsonb
    AND payload->'lines' IS NOT DISTINCT FROM '[]'::jsonb AND payload->'groups' IS NOT DISTINCT FROM '[]'::jsonb
    AND octet_length(payload::text)<=6000000),
  executor text NOT NULL CHECK(length(btrim(executor)) BETWEEN 3 AND 240),
  authorization_note text NOT NULL CHECK(length(btrim(authorization_note)) BETWEEN 10 AND 1000),
  actor_id integer NOT NULL DEFAULT 3 CHECK(actor_id=3) REFERENCES public.usuarios_admin(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(year,version)
);
CREATE FUNCTION public.rentabilidad_pr25_panel_context_append_only() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
DECLARE head integer; prior_hash text; p jsonb; income jsonb; coverage jsonb; ref jsonb;
  contracts text[]:=ARRAY[]::text[]; expected text[]; covered text[];
  all_expected text[]:=ARRAY[]::text[]; all_covered text[]:=ARRAY[]::text[];
BEGIN
  IF current_database()<>'railway' OR current_user<>'postgres' OR session_user<>'postgres'
    OR current_setting('port')::integer IS DISTINCT FROM 5432
    OR current_setting('transaction_read_only')<>'off'
    OR current_setting('transaction_isolation')<>'read committed'
    OR current_setting('session_replication_role')<>'origin'
  THEN RAISE EXCEPTION 'PR25_PRODUCTION_REQUIRED' USING ERRCODE='55000'; END IF;
  IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'RENTABILIDAD_APPEND_ONLY' USING ERRCODE='55000'; END IF;
  IF NEW.actor_id IS DISTINCT FROM 3
    OR current_setting('rentabilidad.pr25_actor_id',true) IS DISTINCT FROM '3'
    OR current_setting('rentabilidad.pr25_principal_id',true) IS DISTINCT FROM '3'
    OR current_setting('rentabilidad.pr25_is_impersonating',true) IS DISTINCT FROM 'false'
    OR current_setting('rentabilidad.pr25_global_read_only',true) IS DISTINCT FROM 'false'
    OR current_setting('rentabilidad.pr25_finance_deployment_read_only',true) IS DISTINCT FROM 'false'
    OR current_setting('rentabilidad.pr25_io_production_read_only',true) IS DISTINCT FROM 'false'
    OR current_setting('rentabilidad.pr25_external_actions_disabled',true) IS DISTINCT FROM 'true'
    OR current_setting('rentabilidad.pr25_write_authorized',true) IS DISTINCT FROM 'yes'
  THEN RAISE EXCEPTION 'PR25_OPERATIONAL_ACTOR_REQUIRED' USING ERRCODE='42501'; END IF;
  PERFORM id FROM public.usuarios_admin WHERE id=3 AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1 FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'RENTABILIDAD_SUPERADMIN_REQUIRED' USING ERRCODE='42501'; END IF;
  IF current_setting('rentabilidad.pr25_context_income_only_authorized',true) IS DISTINCT FROM 'yes'
    OR current_setting('rentabilidad.pr25_validated_payload_hash',true) IS DISTINCT FROM NEW.source_hash
    OR current_setting('rentabilidad.pr25_context_executor',true) IS DISTINCT FROM NEW.executor
  THEN RAISE EXCEPTION 'PR25_CONTEXT_APPROVED_RECEIPT_REQUIRED' USING ERRCODE='42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('rentabilidad:pr25:panel-context',0));
  SELECT version,source_hash INTO head,prior_hash FROM public.rentabilidad_pr25_panel_context
    WHERE year=NEW.year ORDER BY version DESC LIMIT 1;
  IF NEW.version<>coalesce(head,0)+1 OR NEW.previous_hash IS DISTINCT FROM prior_hash
  THEN RAISE EXCEPTION 'PR25_CONTEXT_VERSION_CONFLICT' USING ERRCODE='23514'; END IF;
  p:=NEW.payload;
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p->>'schema' IS DISTINCT FROM 'PR25_PANEL_CONTEXT_V1'
    OR p->>'year' IS DISTINCT FROM NEW.year OR p->>'executor' IS DISTINCT FROM NEW.executor
    OR (p - ARRAY['schema','year','authorizedAt','declaredBy','executor','sourceManifest','groups','lines','income'])<>'{}'::jsonb
    OR NOT public.rentabilidad_reconciliation_text_valid(p->'authorizedAt')
    OR NOT public.rentabilidad_reconciliation_text_valid(p->'declaredBy')
    OR p->'sourceManifest' IS DISTINCT FROM '[]'::jsonb OR p->'lines' IS DISTINCT FROM '[]'::jsonb
    OR p->'groups' IS DISTINCT FROM '[]'::jsonb OR NOT (p ? 'income')
    OR jsonb_typeof(p->'income') NOT IN ('null','object')
  THEN RAISE EXCEPTION 'PR25_CONTEXT_INCOME_ONLY_REQUIRED' USING ERRCODE='23514'; END IF;
  income:=p->'income';
  IF income='null'::jsonb THEN RETURN NEW; END IF;
  IF (income - ARRAY['month','complete','sourceHash','matchingPolicy','contractCoverage','invoices'])<>'{}'::jsonb
    OR jsonb_typeof(income->'month') IS DISTINCT FROM 'string' OR income->>'month' !~ '^2026-(0[1-9]|1[0-2])$'
    OR jsonb_typeof(income->'complete') IS DISTINCT FROM 'boolean'
    OR jsonb_typeof(income->'sourceHash') IS DISTINCT FROM 'string' OR income->>'sourceHash' !~ '^[a-f0-9]{64}$'
    OR income->>'matchingPolicy' IS DISTINCT FROM 'SAFE_ONLY_V2'
    OR jsonb_typeof(income->'contractCoverage') IS DISTINCT FROM 'array'
    OR jsonb_typeof(income->'invoices') IS DISTINCT FROM 'array' OR octet_length(income::text)>5500000
  THEN RAISE EXCEPTION 'PR25_CONTEXT_CENSUS_INVALID' USING ERRCODE='23514'; END IF;
  IF jsonb_array_length(income->'contractCoverage')>5000 OR jsonb_array_length(income->'invoices')>1000
  THEN RAISE EXCEPTION 'PR25_CONTEXT_CENSUS_INVALID' USING ERRCODE='23514'; END IF;
  -- Incomplete entries are mandatory source metadata when present. Do NOT filter
  -- them away or require all complete=true. Only complete contracts may substitute.
  FOR coverage IN SELECT value FROM jsonb_array_elements(income->'contractCoverage') LOOP
    IF jsonb_typeof(coverage) IS DISTINCT FROM 'object'
      OR (coverage - ARRAY['contractCode','complete','expectedReferenceKeys','coveredReferenceKeys'])<>'{}'::jsonb
      OR NOT public.rentabilidad_reconciliation_text_valid(coverage->'contractCode')
      OR jsonb_typeof(coverage->'complete') IS DISTINCT FROM 'boolean'
      OR jsonb_typeof(coverage->'expectedReferenceKeys') IS DISTINCT FROM 'array'
      OR jsonb_typeof(coverage->'coveredReferenceKeys') IS DISTINCT FROM 'array'
    THEN RAISE EXCEPTION 'PR25_CONTEXT_COVERAGE_INVALID' USING ERRCODE='23514'; END IF;
    IF coverage->>'contractCode'=ANY(contracts)
      OR jsonb_array_length(coverage->'expectedReferenceKeys')>5000
      OR jsonb_array_length(coverage->'coveredReferenceKeys')>5000
    THEN RAISE EXCEPTION 'PR25_CONTEXT_COVERAGE_INVALID' USING ERRCODE='23514'; END IF;
    contracts:=array_append(contracts,coverage->>'contractCode');
    expected:=ARRAY[]::text[]; covered:=ARRAY[]::text[];
    FOR ref IN SELECT value FROM jsonb_array_elements(coverage->'expectedReferenceKeys') LOOP
      IF jsonb_typeof(ref) IS DISTINCT FROM 'string' OR ref#>>'{}' !~ '^[a-f0-9]{64}$'
        OR ref#>>'{}'=ANY(expected) OR ref#>>'{}'=ANY(all_expected)
      THEN RAISE EXCEPTION 'PR25_CONTEXT_COVERAGE_INVALID' USING ERRCODE='23514'; END IF;
      expected:=array_append(expected,ref#>>'{}');
    END LOOP;
    FOR ref IN SELECT value FROM jsonb_array_elements(coverage->'coveredReferenceKeys') LOOP
      IF jsonb_typeof(ref) IS DISTINCT FROM 'string' OR ref#>>'{}' !~ '^[a-f0-9]{64}$'
        OR ref#>>'{}'=ANY(covered) OR ref#>>'{}'=ANY(all_covered)
      THEN RAISE EXCEPTION 'PR25_CONTEXT_COVERAGE_INVALID' USING ERRCODE='23514'; END IF;
      covered:=array_append(covered,ref#>>'{}');
    END LOOP;
    IF coverage->'complete'='true'::jsonb AND (cardinality(expected)=0 OR cardinality(covered)=0
      OR NOT(expected @> covered AND covered @> expected))
    THEN RAISE EXCEPTION 'PR25_CONTEXT_COMPLETE_COVERAGE_REQUIRED' USING ERRCODE='23514'; END IF;
    all_expected:=all_expected||expected; all_covered:=all_covered||covered;
  END LOOP;
  -- Invoice/line identities are business document IDs, not coerced numeric FK IDs.
  -- The approved adapter must revalidate real Production IDs, raw variants, decimal
  -- nets, SAFE matches and per-contract ownership against its separate manifest.
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(income->'invoices') i(value)
    WHERE jsonb_typeof(i.value) IS DISTINCT FROM 'object'
      OR NOT public.rentabilidad_reconciliation_text_valid(i.value->'invoiceId')
      OR NOT public.rentabilidad_reconciliation_text_valid(i.value->'clientCode')
      OR NOT public.rentabilidad_reconciliation_text_valid(i.value->'number')
      OR jsonb_typeof(i.value->'baseNet') IS DISTINCT FROM 'string'
      OR i.value->>'baseNet' !~ '^-?[0-9]{1,40}(\.[0-9]{1,40})?$'
      OR NOT(i.value ? 'lines') OR jsonb_typeof(i.value->'lines') NOT IN ('array','null') LIMIT 1)
  THEN RAISE EXCEPTION 'PR25_CONTEXT_INVOICE_SHAPE_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER rentabilidad_pr25_panel_context_no_mutation BEFORE INSERT OR UPDATE OR DELETE
ON public.rentabilidad_pr25_panel_context FOR EACH ROW EXECUTE FUNCTION public.rentabilidad_pr25_panel_context_append_only();
CREATE TRIGGER rentabilidad_pr25_panel_context_no_truncate BEFORE TRUNCATE
ON public.rentabilidad_pr25_panel_context FOR EACH STATEMENT EXECUTE FUNCTION public.rentabilidad_pr25_panel_context_append_only();
ALTER TABLE public.rentabilidad_pr25_panel_context ENABLE ALWAYS TRIGGER rentabilidad_pr25_panel_context_no_mutation;
ALTER TABLE public.rentabilidad_pr25_panel_context ENABLE ALWAYS TRIGGER rentabilidad_pr25_panel_context_no_truncate;

-- The global publication is NOT the period's effective report snapshot.
-- Twelve period heads/source hashes and approved projection parity are sealed by
-- the Production adapter; snapshot_* below refers ONLY to report.snapshot.
CREATE TABLE public.rentabilidad_runtime_presentations (
  scope_hash text NOT NULL CHECK(scope_hash='9eba035e51ce8b85a6eeec409b2d1eeec58b1df775b1641168ac50c70ac37d66'),
  schema_version text NOT NULL CHECK(schema_version='PR25_RUNTIME_PRESENTATION_PRODUCTION_V1'),
  period text NOT NULL CHECK(period ~ '^2026-(0[1-9]|1[0-2])$'),
  revision bigint NOT NULL CHECK(revision>0),
  source_hash text NOT NULL CHECK(source_hash ~ '^[a-f0-9]{64}$'),
  publication_id uuid NOT NULL,
  publication_version integer NOT NULL CHECK(publication_version>0),
  publication_hash text NOT NULL CHECK(publication_hash ~ '^[a-f0-9]{64}$'),
  snapshot_id uuid NOT NULL,
  snapshot_version integer NOT NULL CHECK(snapshot_version>0),
  snapshot_hash text NOT NULL CHECK(snapshot_hash ~ '^[a-f0-9]{64}$'),
  summary jsonb NOT NULL CHECK(jsonb_typeof(summary)='object' AND octet_length(summary::text)<=1048576),
  summary_hash text NOT NULL CHECK(summary_hash ~ '^[a-f0-9]{64}$'),
  report jsonb NOT NULL CHECK(jsonb_typeof(report)='object' AND coalesce(report->>'mode','')='real' AND octet_length(report::text)<=33554432),
  report_hash text NOT NULL CHECK(report_hash ~ '^[a-f0-9]{64}$'),
  actor_id integer NOT NULL CHECK(actor_id=3) REFERENCES public.usuarios_admin(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  prepared_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(scope_hash,period,source_hash)
);
CREATE FUNCTION public.rentabilidad_runtime_append_only() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
DECLARE h record; rev bigint; effective record; published jsonb; seen record;
BEGIN
  IF current_database()<>'railway' OR current_user<>'postgres' OR session_user<>'postgres'
    OR current_setting('port')::integer IS DISTINCT FROM 5432
    OR current_setting('transaction_read_only')<>'off'
    OR current_setting('transaction_isolation')<>'read committed'
    OR current_setting('session_replication_role')<>'origin'
  THEN RAISE EXCEPTION 'PR25_PRODUCTION_REQUIRED' USING ERRCODE='55000'; END IF;
  IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'RENTABILIDAD_APPEND_ONLY' USING ERRCODE='55000'; END IF;
  IF NEW.actor_id IS DISTINCT FROM 3
    OR current_setting('rentabilidad.pr25_actor_id',true) IS DISTINCT FROM '3'
    OR current_setting('rentabilidad.pr25_principal_id',true) IS DISTINCT FROM '3'
    OR current_setting('rentabilidad.pr25_is_impersonating',true) IS DISTINCT FROM 'false'
    OR current_setting('rentabilidad.pr25_global_read_only',true) IS DISTINCT FROM 'false'
    OR current_setting('rentabilidad.pr25_finance_deployment_read_only',true) IS DISTINCT FROM 'false'
    OR current_setting('rentabilidad.pr25_io_production_read_only',true) IS DISTINCT FROM 'false'
    OR current_setting('rentabilidad.pr25_external_actions_disabled',true) IS DISTINCT FROM 'true'
    OR current_setting('rentabilidad.pr25_write_authorized',true) IS DISTINCT FROM 'yes'
  THEN RAISE EXCEPTION 'PR25_OPERATIONAL_ACTOR_REQUIRED' USING ERRCODE='42501'; END IF;
  PERFORM id FROM public.usuarios_admin WHERE id=3 AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1 FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'RENTABILIDAD_SUPERADMIN_REQUIRED' USING ERRCODE='42501'; END IF;
  IF current_setting('rentabilidad.pr25_runtime_coverage_validated',true) IS DISTINCT FROM '12'
    OR current_setting('rentabilidad.pr25_validated_source_hash',true) IS DISTINCT FROM NEW.source_hash
    OR current_setting('rentabilidad.pr25_validated_summary_hash',true) IS DISTINCT FROM NEW.summary_hash
    OR current_setting('rentabilidad.pr25_validated_report_hash',true) IS DISTINCT FROM NEW.report_hash
  THEN RAISE EXCEPTION 'RUNTIME_PRESENTATION_HASH_RECEIPT_REQUIRED' USING ERRCODE='23514'; END IF;
  IF (SELECT count(*) FROM pg_trigger t WHERE t.tgenabled='A' AND NOT t.tgisinternal
    AND t.tgqual IS NULL AND t.tgnargs=0 AND (
      (t.tgrelid=to_regclass('public.rentabilidad_reconciliation_events')
        AND t.tgfoid=to_regprocedure('public.rentabilidad_reconciliation_append_only()')
        AND ((t.tgname='rentabilidad_reconciliation_no_mutation' AND t.tgtype=31)
          OR (t.tgname='rentabilidad_reconciliation_no_truncate' AND t.tgtype=34)))
      OR (t.tgrelid=to_regclass('public.rentabilidad_pr25_panel_context')
        AND t.tgfoid=to_regprocedure('public.rentabilidad_pr25_panel_context_append_only()')
        AND ((t.tgname='rentabilidad_pr25_panel_context_no_mutation' AND t.tgtype=31)
          OR (t.tgname='rentabilidad_pr25_panel_context_no_truncate' AND t.tgtype=34)))))<>4
  THEN RAISE EXCEPTION 'RUNTIME_PRESENTATION_SOURCE_TRIGGERS_REQUIRED' USING ERRCODE='55000'; END IF;
  -- Same native fence, without replacing/invalidation of any native cache trigger.
  PERFORM pg_advisory_xact_lock(hashtextextended('rentabilidad:production-fast-summary:revision:v1',0));
  PERFORM pg_advisory_xact_lock(hashtextextended('rentabilidad:reconciliation:v1',0));
  PERFORM pg_advisory_xact_lock(hashtextextended('rentabilidad:pr25:panel-context',0));
  SELECT revision INTO rev FROM public.rentabilidad_production_fast_revisions
    WHERE graph='production-business-blocks-publication-pin18-v1' ORDER BY revision DESC LIMIT 1;
  SELECT id,version,manifest_hash,payload INTO h FROM public.rentabilidad_publicaciones_analiticas
    ORDER BY version DESC,id DESC LIMIT 1;
  IF h IS NULL OR rev IS DISTINCT FROM NEW.revision OR h.id IS DISTINCT FROM NEW.publication_id
    OR h.version IS DISTINCT FROM NEW.publication_version OR h.manifest_hash IS DISTINCT FROM NEW.publication_hash
  THEN RAISE EXCEPTION 'RUNTIME_PRESENTATION_PUBLICATION_CHANGED' USING ERRCODE='23514'; END IF;
  -- Published snapshots have priority; otherwise mirror the accepted native order.
  SELECT s.value INTO published FROM jsonb_array_elements(h.payload->'snapshots') s(value)
    WHERE s.value->>'month'=NEW.period LIMIT 1;
  IF published IS NOT NULL THEN
    SELECT published->>'id' AS id,published->>'version' AS version,
      published->>'sourceHash' AS hash INTO effective;
  ELSE
    SELECT id::text AS id,version::text AS version,source_hash AS hash INTO effective
      FROM public.rentabilidad_snapshots WHERE month=NEW.period
      ORDER BY CASE WHEN kind='PROYECCION' THEN 0 ELSE 1 END,kind ASC,version DESC LIMIT 1;
  END IF;
  IF effective IS NULL OR effective.id IS DISTINCT FROM NEW.snapshot_id::text
    OR effective.version IS DISTINCT FROM NEW.snapshot_version::text OR effective.hash IS DISTINCT FROM NEW.snapshot_hash
  THEN RAISE EXCEPTION 'RUNTIME_PRESENTATION_EFFECTIVE_SNAPSHOT_CHANGED' USING ERRCODE='23514'; END IF;
  IF NEW.scope_hash IS DISTINCT FROM '9eba035e51ce8b85a6eeec409b2d1eeec58b1df775b1641168ac50c70ac37d66'
    OR NEW.schema_version IS DISTINCT FROM 'PR25_RUNTIME_PRESENTATION_PRODUCTION_V1'
    OR NEW.summary->>'schema' IS DISTINCT FROM 'io-production-fast-summary-pr25-v1'
    OR NEW.summary->>'scope' IS DISTINCT FROM 'e2e8e6aa7bbc00c61f52e1d988ea4a7b0196c08bd8eeb075103de94b1eb920b2'
    OR NEW.summary->>'engine' IS DISTINCT FROM '2026-12-06.business-blocks-v9-pr18-invoice-classification'
    OR NEW.summary->'selectedMaterial' IS DISTINCT FROM 'null'::jsonb
    OR NEW.summary->'ytdMaterial' IS DISTINCT FROM 'null'::jsonb
    OR NEW.summary->>'graph' IS DISTINCT FROM 'production-business-blocks-publication-pin18-v1'
    OR NEW.summary->>'period' IS DISTINCT FROM NEW.period OR NEW.summary->>'revision' IS DISTINCT FROM NEW.revision::text
    OR NEW.report->>'period' IS DISTINCT FROM NEW.period OR NEW.report->>'mode' IS DISTINCT FROM 'real'
    OR NEW.summary#>>'{snapshot,id}' IS DISTINCT FROM NEW.snapshot_id::text
    OR NEW.summary#>>'{snapshot,version}' IS DISTINCT FROM NEW.snapshot_version::text
    OR NEW.summary#>>'{snapshot,sourceHash}' IS DISTINCT FROM NEW.snapshot_hash
    OR NEW.report#>>'{snapshot,id}' IS DISTINCT FROM NEW.snapshot_id::text
    OR NEW.report#>>'{snapshot,version}' IS DISTINCT FROM NEW.snapshot_version::text
    OR NEW.report#>>'{snapshot,sourceHash}' IS DISTINCT FROM NEW.snapshot_hash
  THEN RAISE EXCEPTION 'RUNTIME_PRESENTATION_HEAD_MISMATCH' USING ERRCODE='23514'; END IF;
  -- Native DETAIL proves publication revision, not the identity of summary.snapshot.
  IF NOT EXISTS(SELECT 1 FROM public.rentabilidad_public_detail_reports d WHERE d.environment='PRODUCTION'
    AND d.mode='real' AND d.period=NEW.period AND d.revision=NEW.revision
    AND d.head_id=NEW.publication_id AND d.head_version=NEW.publication_version AND d.head_hash=NEW.publication_hash
    AND d.scope_hash='8b719a4f428879a3878f69eb25dc247faf36fb250c72bf3be2e9c43fa6bd8d61'
    AND d.engine='2026-12-06.business-blocks-v9-pr18-invoice-classification'
    AND d.schema_version='io-rentabilidad-public-detail-20261206-v1'
    AND d.conversion_version='compact-mode-public-detail-v1' LIMIT 1)
    OR NOT EXISTS(SELECT 1 FROM public.rentabilidad_production_fast_summaries f WHERE f.period=NEW.period
    AND f.revision=NEW.revision AND f.publication_id=NEW.publication_id
    AND f.publication_version=NEW.publication_version AND f.publication_manifest_hash=NEW.publication_hash
    AND f.scope_hash='93040b20c5c7c2b6570ddbaec02d4b837a7d5ac4dbe59ea3c521e9f75d863911'
    AND f.engine='2026-12-06.business-blocks-v9-pr18-invoice-classification'
    AND f.schema_version='io-production-fast-summary-20261205-v1' LIMIT 1)
  THEN RAISE EXCEPTION 'RUNTIME_PRESENTATION_NATIVE_BASE_MISSING' USING ERRCODE='23514'; END IF;
  -- No generic root expansion and no private financial/person-bearing payloads.
  IF (NEW.report - ARRAY['period','mode','generatedAt','summary','products','monthly','clients','comparison',
    'alerts','rules','productCatalog','externalCosts','controls','references','referenceSummary',
    'initialCostByInvoiceMonth','notices','imputaciones','consolidated','draxtonProjects','draxtonBillingSource',
    'serviceDevengo','businessBlockMonthlyCostsVersion','businessBlockMonthlyCosts','businessBlocks',
    'snapshot','snapshots','periodState','nativeInstallationDocuments','meetingProjection'])<>'{}'::jsonb
    OR EXISTS(WITH RECURSIVE walk(v) AS (
      SELECT jsonb_build_array(NEW.report,NEW.summary)
      UNION ALL SELECT child.v FROM walk w CROSS JOIN LATERAL (
        SELECT value AS v FROM jsonb_each(CASE WHEN jsonb_typeof(w.v)='object' THEN w.v ELSE '{}'::jsonb END)
        UNION ALL SELECT value AS v FROM jsonb_array_elements(CASE WHEN jsonb_typeof(w.v)='array' THEN w.v ELSE '[]'::jsonb END)
      ) child
    ) SELECT 1 FROM walk w CROSS JOIN LATERAL jsonb_object_keys(CASE WHEN jsonb_typeof(w.v)='object' THEN w.v ELSE '{}'::jsonb END) k(key)
      WHERE k.key ~* '^(employee_?id|empleado_?id|staffKey|personalContratoDraxtonId|personal_contrato_draxton_id|people|persons|employees|empleados|staff|payroll|nominas|nóminas|monthlyCostCents|currentConfig|config|configuration|imputacionesByMonth|draxtonCostsByMonth|salary|salario|costeTotalEmpresa|coste_total_empresa|coste_hora_actual|gastosDesplazamiento|gastos_desplazamiento|personalAsignado|assignmentIds|assignmentId|employeeCosts|individualCosts|simulationToken|requestHash|iban|cuentaCargo|rawOcr|datosOcrRaw|datos_ocr_raw|session|sessions|reconciliationBase|billedIncomeProjectionBase|annualServicesProjectionBase|contentKey|contractReferenceKeys)$'
        OR k.key ~* 'password|credential|api[_-]?key|access[_-]?token|refresh[_-]?token|authorization|secret|^(__proto__|constructor|prototype)$' LIMIT 1)
  THEN RAISE EXCEPTION 'RUNTIME_PRESENTATION_PRIVATE_DATA' USING ERRCODE='23514'; END IF;
  SELECT revision,publication_id,publication_version,publication_hash,snapshot_id,snapshot_version,snapshot_hash,
    summary_hash,report_hash,summary,report,actor_id INTO seen FROM public.rentabilidad_runtime_presentations
    WHERE scope_hash=NEW.scope_hash AND period=NEW.period AND source_hash=NEW.source_hash LIMIT 1;
  IF seen IS NOT NULL AND (seen.revision IS DISTINCT FROM NEW.revision
    OR seen.publication_id IS DISTINCT FROM NEW.publication_id OR seen.publication_version IS DISTINCT FROM NEW.publication_version
    OR seen.publication_hash IS DISTINCT FROM NEW.publication_hash OR seen.snapshot_id IS DISTINCT FROM NEW.snapshot_id
    OR seen.snapshot_version IS DISTINCT FROM NEW.snapshot_version OR seen.snapshot_hash IS DISTINCT FROM NEW.snapshot_hash
    OR seen.report_hash IS DISTINCT FROM NEW.report_hash
    OR (seen.summary - ARRAY['preparedAt','projectionHash']) IS DISTINCT FROM (NEW.summary - ARRAY['preparedAt','projectionHash'])
    OR seen.report IS DISTINCT FROM NEW.report OR seen.actor_id IS DISTINCT FROM NEW.actor_id)
  THEN RAISE EXCEPTION 'RUNTIME_PRESENTATION_CONFLICT' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER rentabilidad_runtime_immutable BEFORE INSERT OR UPDATE OR DELETE
ON public.rentabilidad_runtime_presentations FOR EACH ROW EXECUTE FUNCTION public.rentabilidad_runtime_append_only();
CREATE TRIGGER rentabilidad_runtime_no_truncate BEFORE TRUNCATE
ON public.rentabilidad_runtime_presentations FOR EACH STATEMENT EXECUTE FUNCTION public.rentabilidad_runtime_append_only();
ALTER TABLE public.rentabilidad_runtime_presentations ENABLE ALWAYS TRIGGER rentabilidad_runtime_immutable;
ALTER TABLE public.rentabilidad_runtime_presentations ENABLE ALWAYS TRIGGER rentabilidad_runtime_no_truncate;

REVOKE ALL ON public.rentabilidad_reconciliation_events,public.rentabilidad_pr25_panel_context,public.rentabilidad_runtime_presentations FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rentabilidad_reconciliation_text_valid(jsonb,integer),
  public.rentabilidad_reconciliation_shared_valid(jsonb,text),public.rentabilidad_reconciliation_target_valid(jsonb,text),
  public.rentabilidad_reconciliation_signature_valid(jsonb,text),public.rentabilidad_reconciliation_append_only(),
  public.rentabilidad_pr25_panel_context_append_only(),public.rentabilidad_runtime_append_only() FROM PUBLIC;
-- Direct default grants to non-owner roles must be rejected, not silently expanded.
DO $acl$
BEGIN
  IF EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
    WHERE n.nspname='public' AND c.relname=ANY(ARRAY['rentabilidad_reconciliation_events','rentabilidad_pr25_panel_context','rentabilidad_runtime_presentations'])
    AND a.grantee<>c.relowner)
    OR EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    WHERE n.nspname='public' AND p.proname=ANY(ARRAY['rentabilidad_reconciliation_text_valid','rentabilidad_reconciliation_shared_valid',
      'rentabilidad_reconciliation_target_valid','rentabilidad_reconciliation_signature_valid','rentabilidad_reconciliation_append_only',
      'rentabilidad_pr25_panel_context_append_only','rentabilidad_runtime_append_only']) AND a.grantee<>p.proowner)
  THEN RAISE EXCEPTION 'PR25_UNEXPECTED_DEFAULT_GRANTS_REVIEW_REQUIRED' USING ERRCODE='42501'; END IF;
END
$acl$;
COMMENT ON TABLE public.rentabilidad_reconciliation_events IS 'PR25_NEW_20261214_161500_PRODUCTION; append-only human decision ledger; preserve on rollback unless empty';
COMMENT ON TABLE public.rentabilidad_pr25_panel_context IS 'PR25_NEW_20261214_161500_PRODUCTION; approved income-only; export and preserve legitimate income on rollback';
COMMENT ON TABLE public.rentabilidad_runtime_presentations IS 'PR25_NEW_20261214_161500_PRODUCTION; derived PR25 only, never native DETAIL; effective snapshot differs from global publication';
