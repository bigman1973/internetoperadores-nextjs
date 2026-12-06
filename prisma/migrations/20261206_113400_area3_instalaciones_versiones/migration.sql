-- Víctor 06/12/2026 11:34 CET: namespace ADITIVO exclusivo INST / BASE manual.
-- Aplicación manual autorizada; nunca build/postinstall. Sin cambios en ledger, fuentes,
-- guards ISP, flags ni rentabilidad_append_only_guard. SHA-256 canónico JS se verifica
-- en los lectores: digest(payload::text) NO equivale a sourceHash(payload).
-- Ejecutar en UNA transacción de migración. Production arranca VACÍA: no trasvase,
-- no activación inicial ni copia legacy. STAGING conserva su ledger/caches existentes.
DO $$ BEGIN
  IF current_database()<>'railway' OR current_user<>'postgres' THEN
    RAISE EXCEPTION 'INSTALLATION_MIGRATION_PRODUCTION_IDENTITY_REQUIRED' USING ERRCODE='55000';
  END IF;
  IF current_setting('session_replication_role') <> 'origin' THEN
    RAISE EXCEPTION 'INSTALLATION_REPLICATION_ORIGIN_REQUIRED' USING ERRCODE='55000';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('rentabilidad:writer:v1',0));
  IF EXISTS (SELECT id FROM public.rentabilidad_versiones WHERE kind='reference'
    AND (stable_key='installation-estimates:config:v1' OR left(stable_key,17)='inst-native-base:') LIMIT 1)
  THEN RAISE EXCEPTION 'INSTALLATION_LEGACY_HISTORY_EXPLICIT_REVIEW_REQUIRED' USING ERRCODE='55000'; END IF;
END $$;

CREATE TABLE public.rentabilidad_instalaciones_versiones (
  id text PRIMARY KEY,
  kind text NOT NULL DEFAULT 'reference' CHECK (kind='reference'),
  stable_key text NOT NULL CHECK (stable_key='installation-estimates:config:v1' OR stable_key ~ '^inst-native-base:(factura:[1-9][0-9]{0,9}|emitida:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$'),
  version integer NOT NULL CHECK (version>0),
  source_hash text NOT NULL CHECK (source_hash ~ '^[a-f0-9]{64}$'),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload)='object'),
  actor_id integer NOT NULL REFERENCES public.usuarios_admin(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (stable_key,version)
);
CREATE INDEX rentabilidad_instalaciones_versiones_key_idx ON public.rentabilidad_instalaciones_versiones(stable_key,version DESC);
CREATE INDEX rentabilidad_instalaciones_versiones_created_idx ON public.rentabilidad_instalaciones_versiones(created_at DESC,stable_key,version DESC);

-- INSERT ordinario exige previousHash y sourceFingerprint, incluidas reglas.
CREATE FUNCTION public.rentabilidad_instalaciones_payload_valid(k text,p jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public AS $$
DECLARE c jsonb; margins jsonb; item jsonb; sale text;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object'
    OR p->'actorId' IS DISTINCT FROM '3'::jsonb OR p->>'actorLabel' IS DISTINCT FROM 'Víctor'
    OR jsonb_typeof(p->'simulationToken') IS DISTINCT FROM 'string'
    OR (p->>'simulationToken') !~ '^[a-f0-9]{64}$'
    OR NOT (p ? 'previousHash')
    OR (p->'previousHash' IS DISTINCT FROM 'null'::jsonb
        AND (jsonb_typeof(p->'previousHash') IS DISTINCT FROM 'string' OR (p->>'previousHash') !~ '^[a-f0-9]{64}$'))
  THEN RETURN false; END IF;
  IF k='installation-estimates:config:v1' THEN
    IF p->>'policy' IS DISTINCT FROM 'installation-estimate-20261205-v1'
      OR (p - ARRAY['policy','config','actorId','actorLabel','simulationToken','simulation','sourceFingerprint','previousHash']) <> '{}'::jsonb
      OR jsonb_typeof(p->'sourceFingerprint') IS DISTINCT FROM 'string' OR (p->>'sourceFingerprint') !~ '^[a-f0-9]{64}$'
      OR jsonb_typeof(p->'simulation') IS DISTINCT FROM 'object'
    THEN RETURN false; END IF;
    c:=p->'config'; margins:=c->'installationMargins';
    IF jsonb_typeof(c) IS DISTINCT FROM 'object' OR (c - ARRAY['effectiveFrom','installationMargins','provenance']) <> '{}'::jsonb
      OR jsonb_typeof(c->'effectiveFrom') IS DISTINCT FROM 'string' OR (c->>'effectiveFrom') !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'
      OR jsonb_typeof(c->'provenance') IS DISTINCT FROM 'string' OR length(c->>'provenance') NOT BETWEEN 1 AND 500
      OR jsonb_typeof(margins) IS DISTINCT FROM 'object'
      OR (margins - ARRAY['INSTALACIONES_DRAXTON','INSTALACIONES_RESTO']) <> '{}'::jsonb
      OR NOT (margins ?& ARRAY['INSTALACIONES_DRAXTON','INSTALACIONES_RESTO'])
    THEN RETURN false; END IF;
    FOR item IN SELECT value FROM jsonb_each(margins) LIMIT 2 LOOP
      IF item IS DISTINCT FROM 'null'::jsonb AND (jsonb_typeof(item) IS DISTINCT FROM 'number'
        OR item::text !~ '^[0-9]+(\.[0-9]{1,2})?$' OR item::text::numeric NOT BETWEEN 0 AND 100) THEN RETURN false; END IF;
    END LOOP;
    IF jsonb_typeof(p->'simulation'->'month') IS DISTINCT FROM 'string'
      OR (p->'simulation'->>'month') !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'
      OR c->>'effectiveFrom' > p->'simulation'->>'month'
      OR jsonb_typeof(p->'simulation'->'installation') IS DISTINCT FROM 'object'
      OR p->'simulation'->'installation'->>'id' IS DISTINCT FROM 'INSTALACIONES_PROYECTOS'
      OR jsonb_typeof(p->'simulation'->'consolidated') IS DISTINCT FROM 'object'
    THEN RETURN false; END IF;
  ELSIF left(k,17)='inst-native-base:' THEN
    sale:=p->>'saleId';
    IF p->>'policy' IS DISTINCT FROM 'installation-native-base-20261206-v1'
      OR (p - ARRAY['policy','saleId','coverage','reason','sourceFingerprint','actorId','actorLabel','simulationToken','previousHash']) <> '{}'::jsonb
      OR jsonb_typeof(p->'saleId') IS DISTINCT FROM 'string' OR k IS DISTINCT FROM 'inst-native-base:'||sale
      OR sale !~ '^(factura:[1-9][0-9]{0,9}|emitida:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$'
      OR jsonb_typeof(p->'sourceFingerprint') IS DISTINCT FROM 'string' OR (p->>'sourceFingerprint') !~ '^[a-f0-9]{64}$'
      OR jsonb_typeof(p->'reason') IS DISTINCT FROM 'string' OR length(btrim(p->>'reason')) NOT BETWEEN 10 AND 2000
      OR NOT (p ? 'coverage')
    THEN RETURN false; END IF;
    IF left(sale,8)='factura:' AND substring(sale FROM 9)::numeric>2147483647 THEN RETURN false; END IF;
    c:=p->'coverage';
    IF c IS DISTINCT FROM 'null'::jsonb THEN
      IF jsonb_typeof(c) IS DISTINCT FROM 'object' OR (c - ARRAY['coveredBaseCents','evidence','scope']) <> '{}'::jsonb
        OR c->>'scope' IS DISTINCT FROM 'ALL_COSTS_OF_SALE_SLICE'
        OR jsonb_typeof(c->'coveredBaseCents') IS DISTINCT FROM 'number' OR (c->>'coveredBaseCents') !~ '^[1-9][0-9]*$'
        OR (c->>'coveredBaseCents')::numeric>9007199254740991
        OR jsonb_typeof(c->'evidence') IS DISTINCT FROM 'string' OR length(btrim(c->>'evidence')) NOT BETWEEN 10 AND 2000
      THEN RETURN false; END IF;
    END IF;
  ELSE RETURN false;
  END IF;
  RETURN true;
EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN RETURN false;
END $$;

CREATE FUNCTION public.guard_rentabilidad_instalaciones_versiones() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE previous_version integer:=0; previous_hash text;
BEGIN
  IF TG_OP<>'INSERT' THEN
    RAISE EXCEPTION 'INSTALLATION_APPEND_ONLY' USING ERRCODE='55000';
  END IF;
  IF current_setting('session_replication_role')<>'origin' THEN
    RAISE EXCEPTION 'INSTALLATION_REPLICATION_ORIGIN_REQUIRED' USING ERRCODE='55000';
  END IF;
  IF NEW.actor_id<>3 OR NOT EXISTS (SELECT id FROM public.usuarios_admin
      WHERE id=3 AND activo=true AND rol::text='SUPER_ADMIN' LIMIT 1 FOR SHARE)
  THEN RAISE EXCEPTION 'INSTALLATION_LIVE_OWNER_REQUIRED' USING ERRCODE='42501'; END IF;
  IF NEW.kind<>'reference' OR NEW.source_hash !~ '^[a-f0-9]{64}$'
    OR NOT public.rentabilidad_instalaciones_payload_valid(NEW.stable_key,NEW.payload)
  THEN RAISE EXCEPTION 'INSTALLATION_PAYLOAD_INVALID' USING ERRCODE='23514'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('rentabilidad:writer:v1',0));
  SELECT version,source_hash INTO previous_version,previous_hash FROM public.rentabilidad_instalaciones_versiones
    WHERE stable_key=NEW.stable_key ORDER BY version DESC LIMIT 1;
  IF NEW.version::bigint<>coalesce(previous_version,0)::bigint+1
    OR NEW.payload->'previousHash' IS DISTINCT FROM coalesce(to_jsonb(previous_hash),'null'::jsonb)
  THEN RAISE EXCEPTION 'INSTALLATION_VERSION_CONFLICT' USING ERRCODE='23514'; END IF;
  NEW.created_at:=clock_timestamp();
  RETURN NEW;
END $$;
CREATE TRIGGER rentabilidad_instalaciones_versiones_append_only
BEFORE INSERT OR UPDATE OR DELETE ON public.rentabilidad_instalaciones_versiones
FOR EACH ROW EXECUTE FUNCTION public.guard_rentabilidad_instalaciones_versiones();
-- Nivel SENTENCIA: rechaza también UPDATE/DELETE WHERE false y TRUNCATE vacío.
CREATE TRIGGER rentabilidad_instalaciones_versiones_no_truncate
BEFORE UPDATE OR DELETE OR TRUNCATE ON public.rentabilidad_instalaciones_versiones
FOR EACH STATEMENT EXECUTE FUNCTION public.guard_rentabilidad_instalaciones_versiones();
-- Sólo guardas nuevas: ALWAYS mantiene la validación/rechazo incluso en modo réplica.
ALTER TABLE public.rentabilidad_instalaciones_versiones
  ENABLE ALWAYS TRIGGER rentabilidad_instalaciones_versiones_append_only;
ALTER TABLE public.rentabilidad_instalaciones_versiones
  ENABLE ALWAYS TRIGGER rentabilidad_instalaciones_versiones_no_truncate;
