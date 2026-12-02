-- Víctor 02/12/2026: imputaciones y plazas pendientes, SOLO STAGING.
-- Namespace privado aditivo. Ninguna modificación de fuentes ni CHECK existentes.
-- Ejecución manual de esta migración exacta; el build nunca despliega migraciones.
DO $$ BEGIN
  IF current_database() <> 'io_staging_finanzas' OR current_user <> 'io_staging_finanzas' THEN
    RAISE EXCEPTION 'RENTABILIDAD_STAGING_REQUIRED' USING ERRCODE = '55000';
  END IF;
END $$;

CREATE TABLE rentabilidad_versiones_privadas (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('imputacionesConfigPrivado','draxtonVacancy')),
  stable_key TEXT NOT NULL CHECK (length(stable_key) BETWEEN 1 AND 240),
  version INTEGER NOT NULL CHECK (version > 0),
  source_hash TEXT NOT NULL CHECK (source_hash ~ '^[a-f0-9]{64}$'),
  payload JSONB NOT NULL CHECK (jsonb_typeof(payload)='object'),
  actor_id INTEGER NOT NULL REFERENCES usuarios_admin(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  contrato_servicio_id INTEGER REFERENCES contratos_servicio(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  cliente_web_id INTEGER REFERENCES clientes_web(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  contrato_draxton_id TEXT REFERENCES contratos_draxton(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  contrato_proveedor_draxton_id TEXT REFERENCES contratos_proveedor_draxton(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  personal_contrato_draxton_id TEXT REFERENCES personal_contratos_draxton(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(kind,stable_key,version)
);
CREATE INDEX rentabilidad_versiones_privadas_kind_key_idx ON rentabilidad_versiones_privadas(kind,stable_key,version DESC);
CREATE INDEX rentabilidad_versiones_privadas_ggcc_idx ON rentabilidad_versiones_privadas(contrato_draxton_id);

CREATE FUNCTION rentabilidad_privadas_append_only_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE previous_version INTEGER;
BEGIN
  IF current_database() <> 'io_staging_finanzas' OR current_user <> 'io_staging_finanzas' THEN
    RAISE EXCEPTION 'RENTABILIDAD_STAGING_REQUIRED' USING ERRCODE = '55000';
  END IF;
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'RENTABILIDAD_APPEND_ONLY' USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM usuarios_admin WHERE id=NEW.actor_id AND activo=true AND rol::text='SUPER_ADMIN') THEN
    RAISE EXCEPTION 'RENTABILIDAD_SUPERADMIN_REQUIRED' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('rentabilidad:writer:v1',0));
  SELECT COALESCE(MAX(version),0) INTO previous_version
    FROM rentabilidad_versiones_privadas WHERE kind=NEW.kind AND stable_key=NEW.stable_key;
  IF NEW.version <> previous_version+1 THEN
    RAISE EXCEPTION 'RENTABILIDAD_VERSION_CONFLICT' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER rentabilidad_versiones_privadas_append_only
  BEFORE INSERT OR UPDATE OR DELETE ON rentabilidad_versiones_privadas
  FOR EACH ROW EXECUTE FUNCTION rentabilidad_privadas_append_only_guard();
CREATE TRIGGER rentabilidad_versiones_privadas_no_truncate
  BEFORE TRUNCATE ON rentabilidad_versiones_privadas
  FOR EACH STATEMENT EXECUTE FUNCTION rentabilidad_no_truncate();
