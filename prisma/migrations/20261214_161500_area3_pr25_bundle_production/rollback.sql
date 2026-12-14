-- PR25 NEW-installation rollback only, post-COMMIT of reviewed forward SQL.
-- Operator supplies ONE BEGIN/COMMIT transaction. NO CASCADE / IF EXISTS / retry.
-- Before opening it: restore exact main 3a560a3cd72ce8ac5ab12c21383fb7c1a82f8ad5
-- compatible code, stop all PR25 writers/publishers, review pre-DDL absence receipt,
-- capture current definitions/ACL/owner/catalog hash and export context if nonempty.
-- Only the approved INITIAL derived income projection may be retired, not any
-- assignment/source/census. Original census/source data are never touched here.
DO $guard$
BEGIN
  IF current_database()<>'railway' OR current_user<>'postgres' OR session_user<>'postgres'
    OR current_setting('port')::integer IS DISTINCT FROM 5432
    OR current_setting('transaction_read_only')<>'off'
    OR current_setting('transaction_isolation')<>'read committed'
    OR current_setting('session_replication_role')<>'origin'
    OR current_setting('rentabilidad.pr25_rollback_old_restored',true) IS DISTINCT FROM '3a560a3cd72ce8ac5ab12c21383fb7c1a82f8ad5'
    OR current_setting('rentabilidad.pr25_rollback_publishers_stopped',true) IS DISTINCT FROM 'yes'
    OR current_setting('rentabilidad.pr25_rollback_all_objects_were_new',true) IS DISTINCT FROM 'yes'
    OR current_setting('rentabilidad.pr25_rollback_authorized',true) IS DISTINCT FROM 'yes'
  THEN RAISE EXCEPTION 'PR25_ROLLBACK_PRECONDITIONS_REQUIRED' USING ERRCODE='55000'; END IF;
  PERFORM id FROM public.usuarios_admin WHERE id=3 AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1 FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'RENTABILIDAD_SUPERADMIN_REQUIRED' USING ERRCODE='42501'; END IF;
END
$guard$;
-- Objects must all exist. Missing objects = stop and reconcile receipt, NOT partial drop.
LOCK TABLE public.rentabilidad_reconciliation_events IN ACCESS EXCLUSIVE MODE;
LOCK TABLE public.rentabilidad_pr25_panel_context IN ACCESS EXCLUSIVE MODE;
LOCK TABLE public.rentabilidad_runtime_presentations IN ACCESS EXCLUSIVE MODE;
DO $locked_guard$
DECLARE
  catalog_hash text;
  initial_context public.rentabilidad_pr25_panel_context%ROWTYPE;
  initial_income_hash text;
BEGIN
  IF (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relname=ANY(ARRAY['rentabilidad_reconciliation_events',
      'rentabilidad_pr25_panel_context','rentabilidad_runtime_presentations'])
    AND c.relkind='r' AND pg_get_userbyid(c.relowner)='postgres'
    AND obj_description(c.oid,'pg_class') LIKE 'PR25_NEW_20261214_161500_PRODUCTION;%')<>3
    OR (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.proname=ANY(ARRAY['rentabilidad_reconciliation_text_valid',
      'rentabilidad_reconciliation_shared_valid','rentabilidad_reconciliation_target_valid',
      'rentabilidad_reconciliation_signature_valid','rentabilidad_reconciliation_append_only',
      'rentabilidad_pr25_panel_context_append_only','rentabilidad_runtime_append_only']))<>7
    OR (SELECT count(*) FROM pg_proc p WHERE p.oid=ANY(ARRAY[
      to_regprocedure('public.rentabilidad_reconciliation_text_valid(jsonb,integer)'),
      to_regprocedure('public.rentabilidad_reconciliation_shared_valid(jsonb,text)'),
      to_regprocedure('public.rentabilidad_reconciliation_target_valid(jsonb,text)'),
      to_regprocedure('public.rentabilidad_reconciliation_signature_valid(jsonb,text)'),
      to_regprocedure('public.rentabilidad_reconciliation_append_only()'),
      to_regprocedure('public.rentabilidad_pr25_panel_context_append_only()'),
      to_regprocedure('public.rentabilidad_runtime_append_only()')])
    AND pg_get_userbyid(p.proowner)='postgres' AND NOT p.prosecdef)<>7
  THEN RAISE EXCEPTION 'PR25_ROLLBACK_EXACT_OBJECTS_REQUIRED' USING ERRCODE='55000'; END IF;
  IF (SELECT count(*) FROM pg_trigger t WHERE t.tgrelid=ANY(ARRAY[
      to_regclass('public.rentabilidad_reconciliation_events'),
      to_regclass('public.rentabilidad_pr25_panel_context'),to_regclass('public.rentabilidad_runtime_presentations')])
      AND NOT t.tgisinternal)<>6
    OR (SELECT count(*) FROM pg_trigger t WHERE t.tgenabled='A' AND NOT t.tgisinternal
      AND t.tgqual IS NULL AND t.tgnargs=0 AND (
      (t.tgrelid=to_regclass('public.rentabilidad_reconciliation_events')
        AND t.tgfoid=to_regprocedure('public.rentabilidad_reconciliation_append_only()')
        AND ((t.tgname='rentabilidad_reconciliation_no_mutation' AND t.tgtype=31)
          OR (t.tgname='rentabilidad_reconciliation_no_truncate' AND t.tgtype=34)))
      OR (t.tgrelid=to_regclass('public.rentabilidad_pr25_panel_context')
        AND t.tgfoid=to_regprocedure('public.rentabilidad_pr25_panel_context_append_only()')
        AND ((t.tgname='rentabilidad_pr25_panel_context_no_mutation' AND t.tgtype=31)
          OR (t.tgname='rentabilidad_pr25_panel_context_no_truncate' AND t.tgtype=34)))
      OR (t.tgrelid=to_regclass('public.rentabilidad_runtime_presentations')
        AND t.tgfoid=to_regprocedure('public.rentabilidad_runtime_append_only()')
        AND ((t.tgname='rentabilidad_runtime_immutable' AND t.tgtype=31)
          OR (t.tgname='rentabilidad_runtime_no_truncate' AND t.tgtype=34)))))<>6
  THEN RAISE EXCEPTION 'PR25_ROLLBACK_TRIGGER_DRIFT' USING ERRCODE='55000'; END IF;
  -- Exact reviewed post-forward function/table/constraint/index/trigger preimage.
  -- Stable DDL attributes only: never heap statistics, visibility/freeze counters,
  -- physical file identifiers or whole catalog rows affected by VACUUM/ANALYZE.
  -- --new-catalog-sql extracts this EXACT literal, byte for byte (single contract).
  -- Store its actual result privately after forward COMMIT; old receipts are invalid.
  EXECUTE $pr25_catalog_receipt$
WITH new_tables AS (
  SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relname=ANY(ARRAY['rentabilidad_reconciliation_events',
    'rentabilidad_pr25_panel_context','rentabilidad_runtime_presentations'])
), objects AS (
  SELECT 'table:'||c.relname AS key,jsonb_build_object(
    'namespace',c.relnamespace::regnamespace::text,'name',c.relname,'kind',c.relkind,
    'owner',pg_get_userbyid(c.relowner),'acl',c.relacl,'persistence',c.relpersistence,
    'accessMethod',(SELECT amname FROM pg_am WHERE oid=c.relam),
    'tablespace',(SELECT spcname FROM pg_tablespace WHERE oid=c.reltablespace),
    'rowType',c.reltype::regtype::text,'ofType',nullif(c.reloftype,0)::regtype::text,
    'columns',c.relnatts,'checks',c.relchecks,'rowSecurity',c.relrowsecurity,
    'forceRowSecurity',c.relforcerowsecurity,'replicaIdentity',c.relreplident,
    'partition',c.relispartition,'partitionBound',pg_get_expr(c.relpartbound,c.oid),
    'options',c.reloptions,'comment',obj_description(c.oid,'pg_class'))::text AS value
    FROM pg_class c WHERE c.oid IN(SELECT oid FROM new_tables)
  UNION ALL SELECT 'column:'||a.attrelid::regclass::text||':'||a.attnum,jsonb_build_object(
    'number',a.attnum,'name',a.attname,'type',format_type(a.atttypid,a.atttypmod),
    'typeModifier',a.atttypmod,'dimensions',a.attndims,'length',a.attlen,
    'byValue',a.attbyval,'alignment',a.attalign,'storage',a.attstorage,
    'compression',a.attcompression,'notNull',a.attnotnull,'hasDefault',a.atthasdef,
    'identity',a.attidentity,'generated',a.attgenerated,'dropped',a.attisdropped,
    'local',a.attislocal,'inheritanceCount',a.attinhcount,
    'collation',nullif(a.attcollation,0)::regcollation::text,'acl',a.attacl,
    'options',a.attoptions,'fdwOptions',a.attfdwoptions,'statisticsTarget',a.attstattarget,
    'hasMissing',a.atthasmissing,'missingValue',a.attmissingval::text,
    'comment',col_description(a.attrelid,a.attnum))::text FROM pg_attribute a
    WHERE a.attrelid IN(SELECT oid FROM new_tables) AND a.attnum>0
  UNION ALL SELECT 'default:'||d.adrelid::regclass::text||':'||d.adnum,
    jsonb_build_object('definition',pg_get_expr(d.adbin,d.adrelid),
      'comment',obj_description(d.oid,'pg_attrdef'))::text
    FROM pg_attrdef d WHERE d.adrelid IN(SELECT oid FROM new_tables)
  UNION ALL SELECT 'constraint:'||c.conrelid::regclass::text||':'||c.conname,jsonb_build_object(
    'namespace',c.connamespace::regnamespace::text,'name',c.conname,'type',c.contype,
    'definition',pg_get_constraintdef(c.oid,true),'validated',c.convalidated,
    'deferrable',c.condeferrable,'deferred',c.condeferred,'local',c.conislocal,
    'inheritanceCount',c.coninhcount,'noInherit',c.connoinherit,'columns',c.conkey,
    'index',nullif(c.conindid,0)::regclass::text,
    'foreignRelation',nullif(c.confrelid,0)::regclass::text,'foreignColumns',c.confkey,
    'foreignUpdate',c.confupdtype,'foreignDelete',c.confdeltype,'foreignMatch',c.confmatchtype,
    'parent',(SELECT pc.conrelid::regclass::text||':'||pc.conname FROM pg_constraint pc WHERE pc.oid=c.conparentid),
    'comment',obj_description(c.oid,'pg_constraint'))::text
    FROM pg_constraint c WHERE c.conrelid IN(SELECT oid FROM new_tables)
  UNION ALL SELECT 'index:'||i.indexrelid::regclass::text,jsonb_build_object(
    'definition',pg_get_indexdef(i.indexrelid),'name',c.relname,'kind',c.relkind,
    'owner',pg_get_userbyid(c.relowner),'acl',c.relacl,'persistence',c.relpersistence,
    'accessMethod',(SELECT amname FROM pg_am WHERE oid=c.relam),
    'tablespace',(SELECT spcname FROM pg_tablespace WHERE oid=c.reltablespace),
    'options',c.reloptions,'comment',obj_description(c.oid,'pg_class'),
    'attributes',i.indnatts,'keyAttributes',i.indnkeyatts,'unique',i.indisunique,
    'nullsNotDistinct',i.indnullsnotdistinct,'primary',i.indisprimary,
    'exclusion',i.indisexclusion,'immediate',i.indimmediate,'clustered',i.indisclustered,
    'valid',i.indisvalid,'ready',i.indisready,'live',i.indislive,
    'replicaIdentity',i.indisreplident)::text
    FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid WHERE i.indrelid IN(SELECT oid FROM new_tables)
  UNION ALL SELECT 'trigger:'||t.tgrelid::regclass::text||':'||t.tgname,jsonb_build_object(
    'definition',pg_get_triggerdef(t.oid,true),'name',t.tgname,
    'function',t.tgfoid::regprocedure::text,'type',t.tgtype,'enabled',t.tgenabled,
    'internal',t.tgisinternal,'argumentsCount',t.tgnargs,'arguments',encode(t.tgargs,'hex'),
    'when',pg_get_expr(t.tgqual,t.tgrelid),'deferrable',t.tgdeferrable,'deferred',t.tginitdeferred,
    'constraint',(SELECT conrelid::regclass::text||':'||conname FROM pg_constraint WHERE oid=t.tgconstraint),
    'constraintRelation',nullif(t.tgconstrrelid,0)::regclass::text,
    'constraintIndex',nullif(t.tgconstrindid,0)::regclass::text,
    'oldTable',t.tgoldtable,'newTable',t.tgnewtable,'comment',obj_description(t.oid,'pg_trigger'))::text
    FROM pg_trigger t WHERE t.tgrelid IN(SELECT oid FROM new_tables)
  UNION ALL SELECT 'function:'||p.oid::regprocedure::text,jsonb_build_object(
    'definition',pg_get_functiondef(p.oid),'namespace',p.pronamespace::regnamespace::text,
    'name',p.proname,'owner',pg_get_userbyid(p.proowner),'acl',p.proacl,
    'language',(SELECT lanname FROM pg_language WHERE oid=p.prolang),'kind',p.prokind,
    'arguments',pg_get_function_arguments(p.oid),'identityArguments',pg_get_function_identity_arguments(p.oid),
    'result',pg_get_function_result(p.oid),'argumentNames',p.proargnames,'argumentModes',p.proargmodes,
    'variadicType',nullif(p.provariadic,0)::regtype::text,'argumentCount',p.pronargs,
    'defaultArguments',p.pronargdefaults,'securityDefiner',p.prosecdef,'leakproof',p.proleakproof,
    'strict',p.proisstrict,'returnsSet',p.proretset,'volatility',p.provolatile,'parallel',p.proparallel,
    'cost',p.procost,'rows',p.prorows,'support',nullif(p.prosupport,0)::regprocedure::text,
    'config',p.proconfig,'source',p.prosrc,'binary',p.probin,'comment',obj_description(p.oid,'pg_proc'))::text
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='public' AND p.proname=ANY(ARRAY['rentabilidad_reconciliation_text_valid','rentabilidad_reconciliation_shared_valid',
      'rentabilidad_reconciliation_target_valid','rentabilidad_reconciliation_signature_valid','rentabilidad_reconciliation_append_only',
      'rentabilidad_pr25_panel_context_append_only','rentabilidad_runtime_append_only'])
  UNION ALL SELECT 'policy:'||p.polrelid::regclass::text||':'||p.polname,jsonb_build_object(
    'name',p.polname,'command',p.polcmd,'permissive',p.polpermissive,
    'roles',p.polroles::regrole[]::text,'using',pg_get_expr(p.polqual,p.polrelid),
    'check',pg_get_expr(p.polwithcheck,p.polrelid),'comment',obj_description(p.oid,'pg_policy'))::text
    FROM pg_policy p WHERE p.polrelid IN(SELECT oid FROM new_tables)
  UNION ALL SELECT 'rule:'||r.ev_class::regclass::text||':'||r.rulename,jsonb_build_object(
    'definition',pg_get_ruledef(r.oid,true),'enabled',r.ev_enabled,
    'comment',obj_description(r.oid,'pg_rewrite'))::text
    FROM pg_rewrite r WHERE r.ev_class IN(SELECT oid FROM new_tables)
  UNION ALL SELECT 'inheritance:'||i.inhrelid::regclass::text||':'||i.inhseqno,
    i.inhparent::regclass::text FROM pg_inherits i
    WHERE i.inhrelid IN(SELECT oid FROM new_tables) OR i.inhparent IN(SELECT oid FROM new_tables)
) SELECT md5(coalesce(string_agg(key||':'||value,E'\n' ORDER BY key COLLATE "C"),'')) AS catalog_hash FROM objects;
$pr25_catalog_receipt$ INTO catalog_hash;
  IF current_setting('rentabilidad.pr25_rollback_expected_catalog_hash',true) IS DISTINCT FROM catalog_hash
  THEN RAISE EXCEPTION 'PR25_ROLLBACK_CATALOG_RECEIPT_MISMATCH' USING ERRCODE='55000'; END IF;
  -- Human decisions always win. Never remove an event ledger with ANY row, shared or not.
  IF EXISTS(SELECT 1 FROM public.rentabilidad_reconciliation_events LIMIT 1)
  THEN RAISE EXCEPTION 'PR25_ROLLBACK_LEDGER_NOT_EMPTY' USING ERRCODE='55000'; END IF;
  -- Check/export context BEFORE removing even the derived runtime namespace.
  IF EXISTS(SELECT 1 FROM public.rentabilidad_pr25_panel_context LIMIT 1) THEN
    IF current_setting('rentabilidad.pr25_rollback_context_exported_sha256',true) IS NULL
      OR current_setting('rentabilidad.pr25_rollback_context_exported_sha256',true) !~ '^[a-f0-9]{64}$'
    THEN RAISE EXCEPTION 'PR25_ROLLBACK_CONTEXT_EXPORT_REQUIRED' USING ERRCODE='55000'; END IF;
    -- ANY second/historical/compensatory version must survive. The only removable
    -- nonempty history is its initial actor-3 row, never a later human context.
    IF (SELECT count(*) FROM public.rentabilidad_pr25_panel_context)<>1
    THEN RAISE EXCEPTION 'PR25_ROLLBACK_CONTEXT_HISTORY_PRESERVE' USING ERRCODE='55000'; END IF;
    SELECT * INTO STRICT initial_context FROM public.rentabilidad_pr25_panel_context LIMIT 1;
    IF initial_context.year::text IS DISTINCT FROM '2026' OR initial_context.version IS DISTINCT FROM 1
      OR initial_context.previous_hash IS NOT NULL OR initial_context.actor_id IS DISTINCT FROM 3
      OR initial_context.payload->>'schema' IS DISTINCT FROM 'PR25_PANEL_CONTEXT_V1'
      OR initial_context.payload->>'year' IS DISTINCT FROM '2026'
      OR initial_context.payload->'sourceManifest' IS DISTINCT FROM '[]'::jsonb
      OR initial_context.payload->'lines' IS DISTINCT FROM '[]'::jsonb
      OR initial_context.payload->'groups' IS DISTINCT FROM '[]'::jsonb
    THEN RAISE EXCEPTION 'PR25_ROLLBACK_LEGITIMATE_INCOME_PRESERVE' USING ERRCODE='55000'; END IF;
    IF initial_context.payload->'income' IS DISTINCT FROM 'null'::jsonb THEN
      -- Narrow initial-approval exception, NOT a generic license to drop income.
      -- Parent may set these ONLY after revalidating its own Production manifest /
      -- source, recalculating sourceHash(actual stored payload) by the reader's
      -- canonical SHA256 algorithm, and hashing the REAL context export above.
      -- No approved hash is hardcoded here. Any changed payload/head, human event
      -- or shared decision requires preservation, even after a neutral compensation.
      initial_income_hash := current_setting('rentabilidad.pr25_rollback_initial_income_hash',true);
      IF current_setting('rentabilidad.pr25_rollback_initial_income_authorized',true) IS DISTINCT FROM 'yes'
        OR initial_income_hash IS NULL OR initial_income_hash !~ '^[a-f0-9]{64}$'
        OR initial_context.source_hash IS DISTINCT FROM initial_income_hash
        OR jsonb_typeof(initial_context.payload->'income') IS DISTINCT FROM 'object'
        OR initial_context.payload#>>'{income,matchingPolicy}' IS DISTINCT FROM 'SAFE_ONLY_V2'
        OR jsonb_typeof(initial_context.payload#>'{income,contractCoverage}') IS DISTINCT FROM 'array'
      THEN RAISE EXCEPTION 'PR25_ROLLBACK_LEGITIMATE_INCOME_PRESERVE' USING ERRCODE='55000'; END IF;
      -- Shape guard after the array-type guard (no reliance on SQL short-circuit).
      IF jsonb_array_length(initial_context.payload#>'{income,contractCoverage}')=0
      THEN RAISE EXCEPTION 'PR25_ROLLBACK_LEGITIMATE_INCOME_PRESERVE' USING ERRCODE='55000'; END IF;
    END IF;
  END IF;
END
$locked_guard$;
-- Inverse order: new derived runtime; neutral/strictly approved INITIAL derived
-- context; EMPTY ledger. No original census/source, assignments or native data.
DROP TABLE public.rentabilidad_runtime_presentations;
DROP FUNCTION public.rentabilidad_runtime_append_only();
DROP TABLE public.rentabilidad_pr25_panel_context;
DROP FUNCTION public.rentabilidad_pr25_panel_context_append_only();
DROP TABLE public.rentabilidad_reconciliation_events;
DROP FUNCTION public.rentabilidad_reconciliation_append_only();
DROP FUNCTION public.rentabilidad_reconciliation_target_valid(jsonb,text);
DROP FUNCTION public.rentabilidad_reconciliation_shared_valid(jsonb,text);
DROP FUNCTION public.rentabilidad_reconciliation_signature_valid(jsonb,text);
DROP FUNCTION public.rentabilidad_reconciliation_text_valid(jsonb,integer);
