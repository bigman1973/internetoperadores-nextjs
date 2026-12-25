-- M9: caché de lectura documental, no libro contable. Ejecutar SOLO en staging.
-- No altera facturas_recibidas, movimientos, contratos, usuarios ni ISP.
BEGIN;
DO $$
BEGIN
  IF current_database() <> 'io_staging_finanzas' OR current_user <> 'io_staging_finanzas' THEN
    RAISE EXCEPTION 'M9 requiere la base y el usuario exclusivos de staging';
  END IF;
END $$;
CREATE TABLE IF NOT EXISTS m9_facturas_entrada (
  id text PRIMARY KEY,
  empresa text NOT NULL CHECK (empresa IN ('io','vola')),
  drive_id text NOT NULL,
  item_id text NOT NULL,
  nombre text NOT NULL,
  ruta text NOT NULL,
  etag text,
  hash text,
  resultado jsonb NOT NULL,
  actualizado timestamptz NOT NULL DEFAULT now(),
  UNIQUE (empresa, drive_id, item_id)
);
CREATE INDEX IF NOT EXISTS m9_entrada_empresa_idx ON m9_facturas_entrada (empresa);
CREATE INDEX IF NOT EXISTS m9_entrada_hash_idx ON m9_facturas_entrada (empresa, hash);
CREATE TABLE IF NOT EXISTS m9_lecturas_estado (
  empresa text NOT NULL CHECK (empresa IN ('io','vola')),
  anio integer NOT NULL CHECK (anio BETWEEN 2020 AND 2100),
  inventario text NOT NULL,
  total integer NOT NULL CHECK (total >= 0),
  items jsonb NOT NULL,
  completo boolean NOT NULL DEFAULT false,
  actualizado timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (empresa, anio)
);
COMMIT;
