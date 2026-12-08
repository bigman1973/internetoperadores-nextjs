-- PR22: namespace ADITIVO exclusivo Red; aplicación manual en una transacción.
-- No modifica ledger legacy, instalaciones, pin18, revisiones financieras ni fuentes.
-- Production empieza vacía: revisión 1 puede acreditar sourceVersion 3 de STAGING.
-- SHA-256 canónico JS se verifica en aplicación; jsonb::text no es canonicalJson.
DO $$ BEGIN
  IF current_database()<>'railway' OR current_user<>'postgres'
    OR current_setting('transaction_read_only')<>'off'
    OR current_setting('session_replication_role')<>'origin'
  THEN RAISE EXCEPTION 'RED_COMPONENTES_MIGRATION_IDENTITY_REQUIRED' USING ERRCODE='55000'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('rentabilidad:production-fast-summary:revision:v1',0));
  PERFORM pg_advisory_xact_lock(hashtextextended('rentabilidad:red-componentes:production:v1',0));
END $$;
CREATE TABLE public.rentabilidad_red_componentes_versiones (
  id text PRIMARY KEY,
  kind text NOT NULL DEFAULT 'reference' CHECK (kind='reference'),
  stable_key text NOT NULL CHECK (stable_key='network-components:config:v1'),
  version integer NOT NULL CHECK (version>0),
  source_hash text NOT NULL CHECK (source_hash ~ '^[a-f0-9]{64}$'),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload)='object'),
  actor_id integer NOT NULL CHECK (actor_id=3) REFERENCES public.usuarios_admin(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (stable_key,version)
);
CREATE INDEX rentabilidad_red_componentes_versiones_key_idx ON public.rentabilidad_red_componentes_versiones(stable_key,version DESC);

CREATE FUNCTION public.rentabilidad_red_componentes_payload_valid(p jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public AS $$
DECLARE c jsonb; r jsonb; b jsonb; h jsonb; e jsonb; s jsonb; v jsonb; k text; previous_tariff text:='';
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object'
    OR NOT (p ?& ARRAY['policy','kind','environment','config','actorId','actorName','execution','requestHash','simulationToken','simulation','changes','previousHash','basis'])
    OR (p - ARRAY['policy','kind','environment','config','actorId','actorName','execution','requestHash','simulationToken','simulation','changes','previousHash','basis','provenance'])<>'{}'::jsonb
    OR p->>'policy' IS DISTINCT FROM 'RED_COMPONENTES_PR22_V1'
    OR p->>'kind' IS DISTINCT FROM 'network_components_config'
    OR p->>'environment' IS DISTINCT FROM 'PRODUCTION' OR p->'actorId' IS DISTINCT FROM '3'::jsonb
    OR jsonb_typeof(p->'actorName') IS DISTINCT FROM 'string' OR length(p->>'actorName') NOT BETWEEN 1 AND 300
    OR jsonb_typeof(p->'requestHash') IS DISTINCT FROM 'string' OR (p->>'requestHash') !~ '^[a-f0-9]{64}$'
    OR jsonb_typeof(p->'simulationToken') IS DISTINCT FROM 'string' OR (p->>'simulationToken') !~ '^[a-f0-9]{64}$'
    OR (p->'previousHash' IS DISTINCT FROM 'null'::jsonb AND (jsonb_typeof(p->'previousHash') IS DISTINCT FROM 'string' OR (p->>'previousHash') !~ '^[a-f0-9]{64}$'))
  THEN RETURN false; END IF;
  e:=p->'execution';
  IF jsonb_typeof(e) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
  IF e->>'method'='PANEL_SESSION' THEN
    IF (e - ARRAY['method'])<>'{}'::jsonb THEN RETURN false; END IF;
  ELSIF e->>'method'='ASSISTED_USER_INSTRUCTION' THEN
    IF (e - ARRAY['method','executor','requestedAt'])<>'{}'::jsonb OR e->>'executor' IS DISTINCT FROM 'Manus'
      OR jsonb_typeof(e->'requestedAt') IS DISTINCT FROM 'string'
      OR (e->>'requestedAt') !~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})$'
    THEN RETURN false; END IF;
  ELSE RETURN false; END IF;
  IF p ? 'provenance' THEN
    r:=p->'provenance';
    IF jsonb_typeof(r) IS DISTINCT FROM 'object'
      OR (r - ARRAY['sourceEnvironment','sourceVersion','sourceConfigHash','sourceRecordHash','requestedAt'])<>'{}'::jsonb
      OR r->>'sourceEnvironment' IS DISTINCT FROM 'STAGING' OR r->'sourceVersion' IS DISTINCT FROM '3'::jsonb
      OR jsonb_typeof(r->'sourceConfigHash') IS DISTINCT FROM 'string' OR (r->>'sourceConfigHash') !~ '^[a-f0-9]{64}$'
      OR jsonb_typeof(r->'sourceRecordHash') IS DISTINCT FROM 'string' OR (r->>'sourceRecordHash') !~ '^[a-f0-9]{64}$'
      OR r->>'requestedAt' IS DISTINCT FROM '2026-12-08T19:27:47+01:00'
      OR e->>'method' IS DISTINCT FROM 'ASSISTED_USER_INSTRUCTION' OR e->>'requestedAt' IS DISTINCT FROM r->>'requestedAt'
    THEN RETURN false; END IF;
  END IF;
  c:=p->'config';
  IF jsonb_typeof(c) IS DISTINCT FROM 'object' OR (c - ARRAY['schema','effectiveFrom','rows'])<>'{}'::jsonb
    OR c->>'schema' IS DISTINCT FROM 'RED_COMPONENTES_PR22_V1'
    OR jsonb_typeof(c->'effectiveFrom') IS DISTINCT FROM 'string' OR (c->>'effectiveFrom') !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'
    OR jsonb_typeof(c->'rows') IS DISTINCT FROM 'array' OR jsonb_array_length(c->'rows')>200
  THEN RETURN false; END IF;
  FOR r IN SELECT value FROM jsonb_array_elements(c->'rows') LIMIT 200 LOOP
    IF jsonb_typeof(r) IS DISTINCT FROM 'object'
      OR NOT (r ?& ARRAY['tariff','group','category','inOwnNetwork','review','templus','xoc','cogent','ripe','mb','ips','templusWeight','xocCircuits'])
      OR (r - ARRAY['tariff','group','category','inOwnNetwork','review','templus','xoc','cogent','ripe','mb','ips','templusWeight','xocCircuits'])<>'{}'::jsonb
      OR jsonb_typeof(r->'tariff') IS DISTINCT FROM 'string' OR length(r->>'tariff') NOT BETWEEN 1 AND 160
      OR (r->>'tariff') !~ '^[A-Z0-9]+$' OR (r->>'tariff') COLLATE "C" <= previous_tariff COLLATE "C"
      OR r->>'tariff' IN ('RDS','APPBBDD')
    THEN RETURN false; END IF;
    previous_tariff:=r->>'tariff';
    FOREACH k IN ARRAY ARRAY['group','category'] LOOP
      IF jsonb_typeof(r->k) IS DISTINCT FROM 'string' OR length(r->>k) NOT BETWEEN 1 AND 160 OR btrim(r->>k) IS DISTINCT FROM r->>k THEN RETURN false; END IF;
    END LOOP;
    FOREACH k IN ARRAY ARRAY['inOwnNetwork','review','templus','xoc','cogent','ripe'] LOOP
      IF jsonb_typeof(r->k) IS DISTINCT FROM 'boolean' THEN RETURN false; END IF;
    END LOOP;
    FOREACH k IN ARRAY ARRAY['mb','ips','templusWeight','xocCircuits'] LOOP
      v:=r->k;
      IF v IS DISTINCT FROM 'null'::jsonb AND (jsonb_typeof(v) IS DISTINCT FROM 'number' OR v::text::numeric<0
        OR v::text::numeric>CASE k WHEN 'ips' THEN 16777216 WHEN 'xocCircuits' THEN 100000 ELSE 1000000 END)
      THEN RETURN false; END IF;
    END LOOP;
  END LOOP;
  b:=p->'basis'; h:=b->'head';
  IF jsonb_typeof(b) IS DISTINCT FROM 'object' OR (b - ARRAY['month','head','sourcePin','reportHash'])<>'{}'::jsonb
    OR jsonb_typeof(b->'month') IS DISTINCT FROM 'string' OR (b->>'month') !~ '^2026-(0[1-9]|1[0-2])$' OR c->>'effectiveFrom'>b->>'month'
    OR jsonb_typeof(b->'sourcePin') IS DISTINCT FROM 'string' OR (b->>'sourcePin') !~ '^[a-f0-9]{64}$'
    OR jsonb_typeof(b->'reportHash') IS DISTINCT FROM 'string' OR (b->>'reportHash') !~ '^[a-f0-9]{64}$'
    OR jsonb_typeof(h) IS DISTINCT FROM 'object' OR (h - ARRAY['revision','id','version','hash'])<>'{}'::jsonb
    OR jsonb_typeof(h->'revision') IS DISTINCT FROM 'string' OR (h->>'revision') !~ '^[1-9][0-9]*$'
    OR jsonb_typeof(h->'id') IS DISTINCT FROM 'string' OR (h->>'id') !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
    OR jsonb_typeof(h->'version') IS DISTINCT FROM 'number' OR (h->>'version') !~ '^[1-9][0-9]*$'
    OR jsonb_typeof(h->'hash') IS DISTINCT FROM 'string' OR (h->>'hash') !~ '^[a-f0-9]{64}$'
  THEN RETURN false; END IF;
  s:=p->'simulation';
  IF jsonb_typeof(s) IS DISTINCT FROM 'object' OR (s - ARRAY['tariffs','components','totals','notes','sourceHash'])<>'{}'::jsonb
    OR jsonb_typeof(s->'tariffs') IS DISTINCT FROM 'array' OR jsonb_array_length(s->'tariffs')>10000
    OR jsonb_typeof(s->'components') IS DISTINCT FROM 'array' OR jsonb_array_length(s->'components')<>4
    OR jsonb_typeof(s->'totals') IS DISTINCT FROM 'object' OR ((s->'totals') - ARRAY['incomeCents','costCents','allocatedCents','unallocatedCents','marginCents'])<>'{}'::jsonb
    OR NOT (s->'totals' ?& ARRAY['incomeCents','costCents','allocatedCents','unallocatedCents','marginCents'])
    OR jsonb_typeof(s->'notes') IS DISTINCT FROM 'array' OR jsonb_array_length(s->'notes')>20
    OR jsonb_typeof(s->'sourceHash') IS DISTINCT FROM 'string' OR (s->>'sourceHash') !~ '^[a-f0-9]{64}$'
    OR jsonb_typeof(p->'changes') IS DISTINCT FROM 'array' OR jsonb_array_length(p->'changes')>401
  THEN RETURN false; END IF;
  FOR r IN SELECT value FROM jsonb_array_elements(s->'components') LIMIT 4 LOOP
    IF jsonb_typeof(r) IS DISTINCT FROM 'object' OR NOT (r ?& ARRAY['component','costCents','allocatedCents','unallocatedCents','realCents','estimatedCents','observed'])
      OR (r - ARRAY['component','costCents','allocatedCents','unallocatedCents','realCents','estimatedCents','observed'])<>'{}'::jsonb
      OR r->>'component' NOT IN ('TEMPLUS','XOC','COGENT','RIPE') OR jsonb_typeof(r->'component') IS DISTINCT FROM 'string'
      OR jsonb_typeof(r->'observed') IS DISTINCT FROM 'boolean'
    THEN RETURN false; END IF;
    FOREACH k IN ARRAY ARRAY['costCents','allocatedCents','unallocatedCents','realCents','estimatedCents'] LOOP
      IF r->k IS DISTINCT FROM 'null'::jsonb AND (jsonb_typeof(r->k) IS DISTINCT FROM 'string' OR (r->>k) !~ '^-?[0-9]+$') THEN RETURN false; END IF;
    END LOOP;
  END LOOP;
  IF (SELECT count(DISTINCT value->>'component') FROM jsonb_array_elements(s->'components') LIMIT 1)<>4 THEN RETURN false; END IF;
  FOR r IN SELECT value FROM jsonb_array_elements(s->'tariffs') LIMIT 10000 LOOP
    IF jsonb_typeof(r) IS DISTINCT FROM 'object'
      OR NOT (r ?& ARRAY['tariff','contracts','incomeCents','costCents','marginCents','beforeCostCents','deltaCostCents','components'])
      OR (r - ARRAY['tariff','contracts','incomeCents','costCents','marginCents','beforeCostCents','deltaCostCents','components'])<>'{}'::jsonb
      OR jsonb_typeof(r->'tariff') IS DISTINCT FROM 'string' OR length(r->>'tariff') NOT BETWEEN 1 AND 160
      OR jsonb_typeof(r->'contracts') IS DISTINCT FROM 'number' OR (r->>'contracts') !~ '^[0-9]+$'
      OR jsonb_typeof(r->'components') IS DISTINCT FROM 'object' OR ((r->'components') - ARRAY['TEMPLUS','XOC','COGENT','RIPE'])<>'{}'::jsonb
      OR NOT (r->'components' ?& ARRAY['TEMPLUS','XOC','COGENT','RIPE'])
    THEN RETURN false; END IF;
    FOREACH k IN ARRAY ARRAY['incomeCents','costCents','marginCents','beforeCostCents','deltaCostCents'] LOOP
      IF r->k IS DISTINCT FROM 'null'::jsonb AND (jsonb_typeof(r->k) IS DISTINCT FROM 'string' OR (r->>k) !~ '^-?[0-9]+$') THEN RETURN false; END IF;
    END LOOP;
    FOREACH k IN ARRAY ARRAY['TEMPLUS','XOC','COGENT','RIPE'] LOOP
      IF r->'components'->k IS DISTINCT FROM 'null'::jsonb AND (jsonb_typeof(r->'components'->k) IS DISTINCT FROM 'string' OR (r->'components'->>k) !~ '^-?[0-9]+$') THEN RETURN false; END IF;
    END LOOP;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['incomeCents','costCents','allocatedCents','unallocatedCents','marginCents'] LOOP
    IF s->'totals'->k IS DISTINCT FROM 'null'::jsonb AND (jsonb_typeof(s->'totals'->k) IS DISTINCT FROM 'string' OR (s->'totals'->>k) !~ '^-?[0-9]+$') THEN RETURN false; END IF;
  END LOOP;
  FOR v IN SELECT value FROM jsonb_array_elements(s->'notes') LIMIT 20 LOOP
    IF jsonb_typeof(v) IS DISTINCT FROM 'string' OR length(v #>> '{}')>2000 THEN RETURN false; END IF;
  END LOOP;
  FOR v IN SELECT value FROM jsonb_array_elements(p->'changes') LIMIT 401 LOOP
    IF jsonb_typeof(v) IS DISTINCT FROM 'string' OR length(v #>> '{}') NOT BETWEEN 1 AND 200 THEN RETURN false; END IF;
  END LOOP;
  RETURN true;
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN false;
END $$;
CREATE FUNCTION public.guard_rentabilidad_red_componentes_versiones() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE previous_version integer; previous_hash text; financial_head record; financial_watermark text;
BEGIN
  IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'RED_COMPONENTES_APPEND_ONLY' USING ERRCODE='55000'; END IF;
  IF current_database()<>'railway' OR current_user<>'postgres' OR current_setting('session_replication_role')<>'origin'
    OR current_setting('transaction_read_only')<>'off' OR current_setting('transaction_isolation')<>'serializable'
  THEN RAISE EXCEPTION 'RED_COMPONENTES_DATABASE_IDENTITY_REQUIRED' USING ERRCODE='55000'; END IF;
  IF NEW.actor_id<>3 OR NOT EXISTS (SELECT id FROM public.usuarios_admin WHERE id=3 AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1 FOR SHARE)
  THEN RAISE EXCEPTION 'RED_COMPONENTES_LIVE_OWNER_REQUIRED' USING ERRCODE='42501'; END IF;
  IF NEW.kind<>'reference' OR NEW.stable_key<>'network-components:config:v1' OR NOT public.rentabilidad_red_componentes_payload_valid(NEW.payload)
  THEN RAISE EXCEPTION 'RED_COMPONENTES_PAYLOAD_INVALID' USING ERRCODE='23514'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('rentabilidad:production-fast-summary:revision:v1',0));
  PERFORM pg_advisory_xact_lock(hashtextextended('rentabilidad:red-componentes:production:v1',0));
  SELECT version,source_hash INTO previous_version,previous_hash FROM public.rentabilidad_red_componentes_versiones
    WHERE stable_key=NEW.stable_key ORDER BY version DESC LIMIT 1;
  IF NEW.version::bigint<>coalesce(previous_version,0)::bigint+1
    OR NEW.payload->'previousHash' IS DISTINCT FROM coalesce(to_jsonb(previous_hash),'null'::jsonb)
  THEN RAISE EXCEPTION 'RED_COMPONENTES_VERSION_CONFLICT' USING ERRCODE='23514'; END IF;
  IF NEW.version=1 AND NOT (NEW.payload ? 'provenance') THEN
    RAISE EXCEPTION 'RED_COMPONENTES_NATIVE_PROMOTION_REQUIRED' USING ERRCODE='23514'; END IF;
  SELECT r.revision::text AS revision,p.id::text AS id,p.version::text AS version,p.manifest_hash AS hash INTO financial_head
    FROM public.rentabilidad_production_fast_revisions r CROSS JOIN LATERAL (
      SELECT id,version,manifest_hash FROM public.rentabilidad_publicaciones_analiticas ORDER BY version DESC,id DESC LIMIT 1
    ) p WHERE r.graph='production-business-blocks-publication-pin18-v1' ORDER BY r.revision DESC LIMIT 1;
  SELECT pg_sequence_last_value(pg_get_serial_sequence('public.rentabilidad_production_fast_revisions','revision')::regclass)::text
    INTO financial_watermark LIMIT 1;
  IF financial_head IS NULL OR financial_watermark IS DISTINCT FROM financial_head.revision
    OR NEW.payload->'basis'->'head'->>'revision' IS DISTINCT FROM financial_head.revision
    OR NEW.payload->'basis'->'head'->>'id' IS DISTINCT FROM financial_head.id
    OR NEW.payload->'basis'->'head'->>'version' IS DISTINCT FROM financial_head.version
    OR NEW.payload->'basis'->'head'->>'hash' IS DISTINCT FROM financial_head.hash
    OR NOT EXISTS (SELECT report_hash FROM public.rentabilidad_public_detail_reports
      WHERE environment='PRODUCTION' AND mode='real' AND period=NEW.payload->'basis'->>'month'
        AND revision::text=financial_head.revision AND head_id::text=financial_head.id
        AND head_version::text=financial_head.version AND head_hash=financial_head.hash
        AND report_hash=NEW.payload->'basis'->>'reportHash' AND source_pin=NEW.payload->'basis'->>'sourcePin' LIMIT 1)
  THEN RAISE EXCEPTION 'RED_COMPONENTES_FINANCIAL_BASIS_CONFLICT' USING ERRCODE='23514'; END IF;
  NEW.created_at:=clock_timestamp(); RETURN NEW;
END $$;
CREATE TRIGGER rentabilidad_red_componentes_versiones_append_only
BEFORE INSERT OR UPDATE OR DELETE ON public.rentabilidad_red_componentes_versiones
FOR EACH ROW EXECUTE FUNCTION public.guard_rentabilidad_red_componentes_versiones();
CREATE TRIGGER rentabilidad_red_componentes_versiones_no_truncate
BEFORE UPDATE OR DELETE OR TRUNCATE ON public.rentabilidad_red_componentes_versiones
FOR EACH STATEMENT EXECUTE FUNCTION public.guard_rentabilidad_red_componentes_versiones();
ALTER TABLE public.rentabilidad_red_componentes_versiones ENABLE ALWAYS TRIGGER rentabilidad_red_componentes_versiones_append_only;
ALTER TABLE public.rentabilidad_red_componentes_versiones ENABLE ALWAYS TRIGGER rentabilidad_red_componentes_versiones_no_truncate;
