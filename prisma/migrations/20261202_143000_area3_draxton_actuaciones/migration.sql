-- Víctor 02/12/2026: exclusivamente staging. No modifica tablas de nóminas,
-- Actualizaciones, contratos, fuentes ISP ni versiones de Rentabilidad.
DO $$ BEGIN
  IF current_database() <> 'io_staging_finanzas' OR current_user <> 'io_staging_finanzas' THEN
    RAISE EXCEPTION 'DRAXTON_ACTUACIONES_STAGING_ONLY';
  END IF;
END $$;
CREATE TABLE draxton_actuaciones_eventos (
  id uuid PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('tarifa','actuacion','albaran','request','importacion')),
  entity_key text NOT NULL CHECK (length(entity_key) BETWEEN 1 AND 150),
  version integer NOT NULL CHECK (version > 0),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  actor_id integer NOT NULL REFERENCES usuarios_admin(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(kind,entity_key,version)
);
CREATE INDEX draxton_actuaciones_eventos_heads_idx ON draxton_actuaciones_eventos(kind,entity_key,version DESC);
CREATE FUNCTION guard_draxton_actuaciones_eventos() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE expected_version integer;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'DRAXTON_ACTUACIONES_APPEND_ONLY';
  END IF;
  IF current_database() <> 'io_staging_finanzas' OR current_user <> 'io_staging_finanzas' THEN
    RAISE EXCEPTION 'DRAXTON_ACTUACIONES_STAGING_ONLY';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM usuarios_admin WHERE id = NEW.actor_id AND activo = true) THEN
    RAISE EXCEPTION 'DRAXTON_ACTUACIONES_LIVE_ACTOR_REQUIRED';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('draxton:actuaciones:v1'));
  SELECT COALESCE(MAX(version),0)+1 INTO expected_version
    FROM draxton_actuaciones_eventos WHERE kind=NEW.kind AND entity_key=NEW.entity_key;
  IF NEW.version <> expected_version THEN
    RAISE EXCEPTION 'DRAXTON_ACTUACIONES_CONSECUTIVE_VERSION_REQUIRED';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER draxton_actuaciones_append_only
  BEFORE INSERT OR UPDATE OR DELETE ON draxton_actuaciones_eventos
  FOR EACH ROW EXECUTE FUNCTION guard_draxton_actuaciones_eventos();
CREATE TRIGGER draxton_actuaciones_no_truncate
  BEFORE TRUNCATE ON draxton_actuaciones_eventos
  FOR EACH STATEMENT EXECUTE FUNCTION guard_draxton_actuaciones_eventos();
