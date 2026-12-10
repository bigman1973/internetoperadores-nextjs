-- PR25 shared destinations. NUEVO SQL propuesto; NO aplicado. SOLO STAGING.
-- Ejecutar únicamente bajo autorización separada del coordinador, dentro de una transacción.
-- No modifica eventos, fuentes, usuarios, sesiones ni los triggers ALWAYS consumidos.
DO $$ BEGIN
  IF current_database()<>'io_staging_finanzas' OR current_user<>'io_staging_finanzas'
    OR current_setting('transaction_read_only')<>'off' OR current_setting('session_replication_role')<>'origin'
  THEN RAISE EXCEPTION 'RENTABILIDAD_STAGING_REQUIRED' USING ERRCODE='55000'; END IF;
  IF to_regclass('public.rentabilidad_reconciliation_events') IS NULL
  THEN RAISE EXCEPTION 'RECONCILIATION_SCHEMA_PENDING' USING ERRCODE='55000'; END IF;
END $$;
CREATE FUNCTION public.rentabilidad_reconciliation_shared_valid(target jsonb, provider text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public AS $$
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
CREATE OR REPLACE FUNCTION public.rentabilidad_reconciliation_target_valid(target jsonb, provider text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,public AS $$
  SELECT coalesce(jsonb_typeof(target)='object' AND CASE target->>'kind'
    WHEN 'contract' THEN public.rentabilidad_reconciliation_text_valid(target->'contractCode')
      AND ((target) - ARRAY['kind','contractCode'])='{}'::jsonb
    WHEN 'native_sale' THEN provider='ZOOM' AND public.rentabilidad_reconciliation_text_valid(target->'saleId')
      AND ((target) - ARRAY['kind','saleId'])='{}'::jsonb
    WHEN 'internal' THEN ((target) - ARRAY['kind'])='{}'::jsonb
    WHEN 'no_sale' THEN ((target) - ARRAY['kind'])='{}'::jsonb
    WHEN 'shared' THEN public.rentabilidad_reconciliation_shared_valid(target,provider)
    ELSE false END,false)
$$;
-- Vigencia, pertenencia principal/procedencia y membresías: el store valida contra
-- el censo candidato del mes, dentro de sus guardas existentes de actor/source/hash.
-- El trigger original sigue validando schema, payload, actor, versiones y append-only.
