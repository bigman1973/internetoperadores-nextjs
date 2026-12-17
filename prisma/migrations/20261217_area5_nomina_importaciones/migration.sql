-- Área 5: una nómina importada existe aunque no tenga conceptos de gasto.
-- Aditiva, re-ejecutable. No modifica nominas ni tablas de otras áreas.
CREATE TABLE IF NOT EXISTS area5_nomina_importaciones (
  empleado_id TEXT NOT NULL REFERENCES empleados(id) ON DELETE RESTRICT,
  mes SMALLINT NOT NULL CHECK (mes BETWEEN 1 AND 12),
  anio SMALLINT NOT NULL CHECK (anio BETWEEN 2024 AND 2100),
  archivo_nombre TEXT NOT NULL CHECK (length(archivo_nombre) BETWEEN 1 AND 200),
  importado_por_id INTEGER NOT NULL REFERENCES usuarios_admin(id) ON DELETE RESTRICT,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (empleado_id, anio, mes)
);
