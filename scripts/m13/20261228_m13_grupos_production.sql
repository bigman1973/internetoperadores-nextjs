-- M13 Production: SOLO A4, después de su copia restaurable y de verificar el catálogo.
-- Mismo cuerpo DDL de 20261225_m13_grupos_staging.sql. No ejecutar el script Stage en Production.
-- Si hay objetos existentes, contrastar columnas, PK/FK/checks/índices; IF NOT EXISTS no valida su compatibilidad.
BEGIN;
SET LOCAL search_path = public;
SET LOCAL lock_timeout = '5s';
DO $$ BEGIN
  IF current_database() <> 'railway' OR current_user <> 'postgres' THEN
    RAISE EXCEPTION 'M13 requires the approved production database and role';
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
