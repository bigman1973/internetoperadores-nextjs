import type { M9Extracted } from './m9-extraction'

export type M9Company = 'io' | 'vola'
export type M9Document = {
  id: string; empresa: M9Company; driveId: string; itemId: string; nombre: string; ruta: string;
  etag: string | null; hash: string | null; resultado: M9Extracted; duplicadoDe: string | null;
  estado: 'REVISAR' | 'LEIDA' | 'DUPLICADA'; actualizado: string;
}
export type M9Contract = {
  id: string; codigo: string; proveedor: string | null; descripcion: string | null;
  cliente: string | null; activo: boolean; periodicidad: string | null;
}
export type M9Bank = {
  id: string; empresa: M9Company; fecha: string; importe: number; concepto: string;
  tercero: string | null; referencia: string | null; facturaId: string | null; conciliado: boolean;
}
export type M9Existing = {
  id: string; empresa: M9Company; nif: string | null; numero: string | null; fecha: string;
  proveedor: string; total: number | null; itemId: string | null; valida: boolean;
}
export type M9Proposal = {
  documento: M9Document; proveedorRegla: string | null;
  contratos: Array<{ id: string; codigo: string; cliente: string | null; motivo: string }>;
  pagos: Array<{ id: string; fecha: string; importe: number; motivo: string }>;
  estadoVinculo: 'PROPUESTA' | 'AMBIGUO' | 'SIN_COINCIDENCIA';
  facturaExistenteId: string | null;
}
export type M9Missing = { proveedor: string; mes: string; motivo: string; contratos: string[] }
export type M9View = {
  empresa: M9Company; mes: string; documentos: M9Proposal[]; faltantes: M9Missing[];
  incompleto: boolean; avisos: string[]; totalDocumentos: number;
  buzon: { preparado: true; encendido: false; permiso: string };
  cuentasBanco?: Array<{ id: string; label: string }>;
  cuentaSeleccionadaId?: string | null;
}
export type M9Scan = { leidas: number; reutilizadas: number; errores: number; cursor: number | null; total: number; incompleto: boolean; inventario: string }
export type M9ExportPreview = {
  csv: string; hash: string; listo: boolean; incidencias: string[];
  lineas: Array<{ asiento: number; apunte: number; fecha: string; cuenta: string; concepto: string; debe: string; haber: string; documento: string; diario: string }>;
}
