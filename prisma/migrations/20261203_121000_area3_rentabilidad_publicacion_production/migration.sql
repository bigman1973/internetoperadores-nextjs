-- Plan aprobado por Víctor 03/12/2026: publicación analítica puntual octubre/noviembre.
-- Namespace separado; NO ALTER/DISABLE de rentabilidad_append_only_guard ni sus tablas.
-- SQL de lista blanca explícita, nunca ejecutado por build/migrate deploy.
DO $$ BEGIN
  IF current_database() <> 'railway' OR current_user <> 'postgres' THEN
    RAISE EXCEPTION 'RENTABILIDAD_PUBLICATION_PRODUCTION_IDENTITY_REQUIRED';
  END IF;
END $$;
CREATE TABLE public.rentabilidad_publicaciones_analiticas (
  id uuid PRIMARY KEY,
  version integer NOT NULL UNIQUE CHECK (version > 0),
  manifest_hash text NOT NULL UNIQUE CHECK (manifest_hash ~ '^[a-f0-9]{64}$'),
  payload jsonb NOT NULL CHECK (
    jsonb_typeof(payload) = 'object'
    AND payload->>'schema' = 'io-rentabilidad-production-release-20261203-v1'
    AND jsonb_typeof(payload->'references') = 'array'
    AND jsonb_array_length(payload->'references') <= 1
    AND jsonb_typeof(payload->'snapshots') = 'array'
    AND jsonb_array_length(payload->'snapshots') <= 2
    AND jsonb_typeof(payload->'batch') = 'object'
  ),
  actor_id integer NOT NULL REFERENCES public.usuarios_admin(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION public.guard_rentabilidad_publicacion_production() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE expected_version integer;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'RENTABILIDAD_PUBLICATION_APPEND_ONLY';
  END IF;
  IF current_database() <> 'railway' OR current_user <> 'postgres' THEN
    RAISE EXCEPTION 'RENTABILIDAD_PUBLICATION_PRODUCTION_IDENTITY_REQUIRED';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.usuarios_admin WHERE id=NEW.actor_id AND activo=true AND rol::text='SUPER_ADMIN') THEN
    RAISE EXCEPTION 'RENTABILIDAD_PUBLICATION_LIVE_SUPERADMIN_REQUIRED';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('rentabilidad:publicacion:20261203'));
  SELECT COALESCE(MAX(version),0)+1 INTO expected_version FROM public.rentabilidad_publicaciones_analiticas;
  IF NEW.version <> expected_version THEN
    RAISE EXCEPTION 'RENTABILIDAD_PUBLICATION_CONSECUTIVE_VERSION_REQUIRED';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER rentabilidad_publicacion_append_only BEFORE INSERT OR UPDATE OR DELETE ON public.rentabilidad_publicaciones_analiticas FOR EACH ROW EXECUTE FUNCTION public.guard_rentabilidad_publicacion_production();
CREATE TRIGGER rentabilidad_publicacion_no_truncate BEFORE TRUNCATE ON public.rentabilidad_publicaciones_analiticas FOR EACH STATEMENT EXECUTE FUNCTION public.guard_rentabilidad_publicacion_production();
