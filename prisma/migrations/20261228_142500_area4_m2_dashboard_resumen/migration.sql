-- M2: sólo almacenamiento de resultados originales ya calculados.
-- Sin cambios de tablas existentes, permisos/roles ni cifras financieras iniciales.
BEGIN;

CREATE TABLE public.m2_dashboard_resumen (
  source TEXT NOT NULL,
  scope_key TEXT NOT NULL,
  period TEXT NOT NULL,
  business_day DATE NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('ready', 'error')),
  payload JSONB,
  calculated_at TIMESTAMPTZ NOT NULL,
  generation BIGINT NOT NULL CHECK (generation >= 0),
  error_code TEXT,
  PRIMARY KEY (source, scope_key, period, business_day),
  CONSTRAINT m2_dashboard_resumen_key_check CHECK (
    (
      source = 'control' AND scope_key = 'control' AND period = 'control'
      AND business_day = DATE '1970-01-01'
      AND state = 'ready' AND payload IS NOT NULL AND payload = '{}'::jsonb AND error_code IS NULL
    )
    OR
    (
      source IN ('finance', 'clients', 'contracts', 'crm', 'rentabilidad', 'decisions')
      AND period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
      AND substring(period FROM 1 FOR 4) <> '0000'
      AND business_day BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'
      AND (
        (source = 'crm' AND scope_key ~ '^person:[A-Za-z0-9][A-Za-z0-9_-]{0,127}$')
        OR (source <> 'crm' AND scope_key = 'global')
      )
      AND (
        (state = 'ready' AND payload IS NOT NULL AND payload <> 'null'::jsonb AND error_code IS NULL)
        OR
        (state = 'error' AND payload IS NULL AND error_code IS NOT NULL AND error_code IN (
          'M2_SOURCE_ERROR', 'M2_SOURCE_UNAVAILABLE', 'M2_SOURCE_TIMEOUT',
          'M2_SOURCE_CHANGED', 'M2_CALCULATION_FAILED', 'M2_PAYLOAD_INVALID'
        ))
      )
    )
  )
);

CREATE INDEX m2_dashboard_resumen_read_idx
  ON public.m2_dashboard_resumen (period, business_day, generation, source, scope_key);

-- Única fila inicial: metadato técnico; nunca un resumen financiero sintético.
INSERT INTO public.m2_dashboard_resumen
  (source, scope_key, period, business_day, state, payload, calculated_at, generation, error_code)
VALUES
  ('control', 'control', 'control', DATE '1970-01-01', 'ready', '{}'::jsonb, CURRENT_TIMESTAMP, 0, NULL);

COMMIT;
