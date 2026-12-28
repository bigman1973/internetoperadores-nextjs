export type M12Block = 'datos' | 'contratos' | 'facturas' | 'margen' | 'renovaciones' | 'actividad' | 'correos'
export type M12Permissions = { clientes: boolean; contactos: boolean; crm: boolean; finanzas: boolean; margen: boolean; exportar: boolean; notas: boolean; correos: boolean }
export type M12Header = { id: string; nombre: string; codigo: string | null; nif: string | null; activo: boolean; empresaId: string | null; clienteIds: number[]; permissions: M12Permissions; actualizado: string | null }
export type M12Contact = { id: string; nombre: string; email: string | null; telefono: string | null; papel: string | null }
export type M12Contract = { id: string; codigo: string; servicio: string; estado: string; cantidad: number | null; precioUnitario: number | null; venta: number | null; periodicidad: string | null; alta: string | null; fin: string | null; fuente: string; actualizado: string | null }
export type M12Invoice = { id: string; numero: string; fecha: string; vencimiento: string | null; total: number; pendiente: number | null; estado: string; fuente: string }
export type M12Debt = { total: number | null; completa: boolean; criterio: string; tramos: { etiqueta: string; importe: number }[] }
export type M12Margin = { contrato: string; servicio: string; venta: number | null; coste: number | null; costeEstimado: number | null; margen: number | null; porcentaje: number | null }
export type M12Renewal = { contrato: string; servicio: string; fecha: string; tipo: string }
export type M12Gap = { mes: string; estado: 'REVISAR'; descripcion: string }
export type M12Event = { id: string; fecha: string; tipo: string; titulo: string; texto: string | null; autor: string | null; fuente: string }
export type M12BlockData = {
  datos: { campos: [string, string | null][]; contactos: M12Contact[]; completa?: boolean; aviso?: string }
  contratos: { contratos: M12Contract[]; completa: boolean; aviso?: string }
  facturas: { facturas: M12Invoice[]; deuda: M12Debt; completa: boolean; aviso?: string }
  margen: { mes: string | null; servicios: M12Margin[]; total: M12Margin | null; aviso?: string }
  renovaciones: { renovaciones: M12Renewal[]; periodos: M12Gap[]; completa?: boolean; aviso: string }
  actividad: { eventos: M12Event[]; notas: M12Event[]; actuaciones: M12Event[]; completa: boolean; aviso?: string }
  correos: { visible: boolean; eventos: M12Event[]; aviso?: string }
}
export type M12Response<K extends M12Block = M12Block> = { bloque: K; datos: M12BlockData[K]; actualizado: string }
