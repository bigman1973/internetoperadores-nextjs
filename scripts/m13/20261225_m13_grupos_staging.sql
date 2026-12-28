-- M13: ejecutar exclusivamente por el canal de staging; nunca en Railway producción.
BEGIN;
DO $$ BEGIN
  IF current_database() <> 'io_staging_finanzas' OR current_user <> 'io_staging_finanzas' THEN
    RAISE EXCEPTION 'M13 requires isolated staging database and role';
  END IF;
END $$;
CREATE TABLE IF NOT EXISTS m13_grupos (
  id uuid PRIMARY KEY, nombre varchar(120) NOT NULL CHECK(length(trim(nombre)) >= 2),
  notas text NOT NULL DEFAULT '', version integer NOT NULL DEFAULT 1 CHECK(version > 0),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS m13_grupo_empresas (
  cliente_id integer PRIMARY KEY REFERENCES clientes_web(id) ON DELETE RESTRICT,
  grupo_id uuid NOT NULL REFERENCES m13_grupos(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS m13_grupo_empresas_grupo_idx ON m13_grupo_empresas(grupo_id);
CREATE TABLE IF NOT EXISTS m13_grupos_auditoria (
  id uuid PRIMARY KEY, grupo_id uuid, actor_id integer NOT NULL,
  accion varchar(24) NOT NULL CHECK(accion IN ('create','update','delete','confirm','dismiss')),
  anterior jsonb, actual jsonb, propuesta_key varchar(160), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS m13_grupos_auditoria_grupo_idx ON m13_grupos_auditoria(grupo_id,created_at);
CREATE TABLE IF NOT EXISTS m13_propuestas_descartadas (
  propuesta_key varchar(160) PRIMARY KEY, actor_id integer NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
-- No se agrupa ninguna empresa, no se importan datos y no se alteran usuarios/ISP.
COMMIT;
