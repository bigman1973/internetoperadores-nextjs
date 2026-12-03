-- Víctor 03/12/2026: reglas de imputación privadas, publicación nativa puntual.
-- Sólo configuración. No plazas, nóminas, salarios copiados ni cambios en las fuentes.
-- Lista blanca manual; build y postinstall nunca despliegan migraciones.
DO $$ BEGIN
  IF current_database() <> 'railway' OR current_user <> 'postgres' THEN
    RAISE EXCEPTION 'IMPUTACIONES_PUBLICATION_PRODUCTION_IDENTITY_REQUIRED';
  END IF;
END $$;
CREATE TABLE public.rentabilidad_versiones_privadas (
  id text PRIMARY KEY,
  kind text NOT NULL CHECK (kind = 'imputacionesConfigPrivado'),
  stable_key text NOT NULL CHECK (stable_key = 'imputaciones:config:v1'),
  version integer NOT NULL CHECK (version > 0),
  source_hash text NOT NULL CHECK (source_hash ~ '^[a-f0-9]{64}$'),
  payload jsonb NOT NULL CHECK (
    jsonb_typeof(payload) = 'object'
    AND jsonb_typeof(payload->'config') = 'object'
    AND jsonb_typeof(payload->'config'->'people') = 'array'
    AND jsonb_typeof(payload->'changes') = 'array'
  ),
  actor_id integer NOT NULL REFERENCES public.usuarios_admin(id),
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(kind,stable_key,version)
);
CREATE INDEX rentabilidad_versiones_privadas_kind_key_idx ON public.rentabilidad_versiones_privadas(kind,stable_key,version DESC);
CREATE FUNCTION public.guard_imputaciones_publication_production() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE expected_version integer;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'IMPUTACIONES_PUBLICATION_APPEND_ONLY';
  END IF;
  IF current_database() <> 'railway' OR current_user <> 'postgres' THEN
    RAISE EXCEPTION 'IMPUTACIONES_PUBLICATION_PRODUCTION_IDENTITY_REQUIRED';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.usuarios_admin WHERE id=NEW.actor_id AND activo=true AND rol::text='SUPER_ADMIN') THEN
    RAISE EXCEPTION 'IMPUTACIONES_PUBLICATION_LIVE_SUPERADMIN_REQUIRED';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(NEW.payload->'config'->'people') AS p(value) WHERE p.value->'monthlyCostCents' IS DISTINCT FROM 'null'::jsonb) THEN
    RAISE EXCEPTION 'IMPUTACIONES_PUBLICATION_AREA5_ONLY_NO_MANUAL_COSTS';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('rentabilidad:publicacion:20261203'));
  SELECT COALESCE(MAX(version),0)+1 INTO expected_version FROM public.rentabilidad_versiones_privadas WHERE kind=NEW.kind AND stable_key=NEW.stable_key;
  IF NEW.version <> expected_version THEN
    RAISE EXCEPTION 'IMPUTACIONES_PUBLICATION_CONSECUTIVE_VERSION_REQUIRED';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER imputaciones_publication_append_only BEFORE INSERT OR UPDATE OR DELETE ON public.rentabilidad_versiones_privadas FOR EACH ROW EXECUTE FUNCTION public.guard_imputaciones_publication_production();
CREATE TRIGGER imputaciones_publication_no_truncate BEFORE TRUNCATE ON public.rentabilidad_versiones_privadas FOR EACH STATEMENT EXECUTE FUNCTION public.guard_imputaciones_publication_production();
