export type Money = number | null
export type FlowCategory = 'remesas' | 'confirming' | 'administraciones' | 'transferencias' | 'otrosCobros' | 'proveedores' | 'nominas' | 'impuestos'
export const FLOW_LABELS: Record<FlowCategory, string> = {
  remesas: 'Remesas', confirming: 'Confirming Draxton', administraciones: 'Administraciones públicas',
  transferencias: 'Transferencias', otrosCobros: 'Otros cobros', proveedores: 'Proveedores', nominas: 'Nóminas', impuestos: 'Impuestos conocidos',
}
export type TreasuryAccount = {
  id: string; nombre: string; terminacion: string; activa: boolean; saldoCentimos: Money;
  fechaSaldo: string | null; fechaExtracto: string | null; origen: string | null
}
export type TreasuryCustomer = {
  id: string; nombre: string; pendienteCentimos: number; facturas: number;
  tramos: [number, number, number, number]; enPlazoCentimos: number; sinVencimientoCentimos: number;
  vencidoCentimos: number; ultimaFechaPago: string | null; motivoAlerta: string | null
}
export type TreasuryReturn = { id: string; cliente: string; factura: string; fecha: string; pendienteCentimos: Money; motivo: string | null }
export type TreasuryConfirming = { id: string; referencia: string; cliente: string; fecha: string | null; importeCentimos: Money; nota: string | null }
export type TreasuryFlow = {
  id: string; categoria: FlowCategory; sentido: 'entrada' | 'salida'; fecha: string | null;
  importeCentimos: Money; referencia: string; tercero: string; nota: string | null
}
export type TreasuryWeek = {
  desde: string; hasta: string; entradasCentimos: Money; salidasCentimos: Money; netoCentimos: Money;
  detalle: TreasuryFlow[]
}
export type TreasuryCoverage = { categoria: FlowCategory; documentos: number; programados: number; sinFecha: number; importeSinFechaCentimos: Money; nota: string }
export type TreasurySnapshot = {
  generadoEn: string; desde: string; hasta: string;
  cuentas: TreasuryAccount[]; saldoConocidoCentimos: Money; cuentasSinSaldo: number;
  clientes: TreasuryCustomer[]; devoluciones: TreasuryReturn[]; confirming: TreasuryConfirming[];
  semanas: TreasuryWeek[]; cobertura: TreasuryCoverage[]; sinProgramar: TreasuryFlow[];
  avisos: string[]
}
