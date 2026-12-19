-- Área 1: caché de sólo lectura de un libro preparado por ejecución explícita.
-- No crea clientes, vínculos, contratos ni facturas de negocio.
CREATE TABLE IF NOT EXISTS area1_crm_facturacion_libro (
  captura_id text NOT NULL,
  isp_cliente_id text NOT NULL,
  mes varchar(7) NOT NULL,
  preparado_at timestamptz NOT NULL,
  fecha_corte varchar(10) NOT NULL,
  cobertura varchar(16) NOT NULL,
  identidad_verificada boolean NOT NULL DEFAULT false,
  base_neta numeric(18,2),
  documentos integer,
  PRIMARY KEY (captura_id, isp_cliente_id, mes),
  CONSTRAINT area1_libro_mes CHECK (mes ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'),
  CONSTRAINT area1_libro_id CHECK (isp_cliente_id ~ '^[1-9][0-9]*$'),
  CONSTRAINT area1_libro_cobertura CHECK (cobertura IN ('COMPLETA','PARCIAL','NO_VERIFICABLE')),
  CONSTRAINT area1_libro_documentos CHECK (documentos >= 0),
  CONSTRAINT area1_libro_completa CHECK (cobertura <> 'COMPLETA' OR (identidad_verificada AND base_neta IS NOT NULL AND documentos IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS area1_libro_cliente_preparado_idx
  ON area1_crm_facturacion_libro (isp_cliente_id, preparado_at DESC, captura_id, mes);
