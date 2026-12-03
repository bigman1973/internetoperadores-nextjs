export const ACTUACIONES_AREA = 'admin.clientes.ggcc.draxton.actuaciones_facturables'
export const ACTUACIONES_API = '/api/admin/clientes/ggcc/draxton/actuaciones-facturables'
export type TravelMode = 'pendiente' | 'fijo_km' | 'horas_km' | 'fijo_horas_km'
export type ActuacionType = 'presencial' | 'remoto' | 'desplazamiento' | 'gasto'
export type ActuacionState = 'pendiente' | 'en_albaran' | 'facturado'
export interface ActuacionRate {
  id: string; version: number; from: string; hourCents: number; kmCents: number; fixedCents: number; travelMode: TravelMode; notes: string; actorId?: number; createdAt?: string
}
export interface ActuacionDraft {
  tecnicoId: string | null; tecnicoNombre?: string; fecha: string; horas: string; tipo: ActuacionType; km: string; gasto: string; tarifaHora: string;
  descripcion: string; solicitadoPor: string; incidenciaId: string | null; pagadoNomina: boolean; mesNomina: string | null; observaciones: string
  aplicarTarifaVigente?: boolean
}
export interface ActuacionRow {
  id: string; version: number; tecnicoId: string | null; tecnicoNombre: string; fecha: string; minutos: number | null; tipo: ActuacionType;
  kmHundredths: number; gastoCents: number; rate: ActuacionRate; hourRateCents: number; amountCents: number | null; pendingReasons: string[];
  descripcion: string; solicitadoPor: string; incidenciaId: string | null; pagadoNomina: boolean; mesNomina: string | null;
  estado: ActuacionState; albaranId: string | null; albaranNumero: string | null; facturaNumero: string | null; observaciones: string;
  source?: { sheet: string; row: number; fingerprint: string; fileSha256: string }; createdAt?: string; updatedAt?: string
}
export interface ActuacionDelivery {
  id: string; version: number; numero: string; fecha: string; estado: 'borrador'; lines: ActuacionRow[]; totalCents: number; requestId: string; actorId?: number; createdAt?: string
}
// DTO HTTP: la ausencia de campos privados no equivale a false/null ni autoriza
// su edición. Los modelos internos anteriores conservan todos sus campos.
export type ActuacionPrivateField = 'pagadoNomina' | 'mesNomina' | 'observaciones'
export type ActuacionDraftInput = Omit<ActuacionDraft, ActuacionPrivateField> & Partial<Pick<ActuacionDraft, ActuacionPrivateField>>
export type ActuacionRateDTO = Omit<ActuacionRate, 'notes'> & Partial<Pick<ActuacionRate, 'notes'>>
export type ActuacionRowDTO = Omit<ActuacionRow, ActuacionPrivateField | 'rate'> & Partial<Pick<ActuacionRow, ActuacionPrivateField>> & { rate: ActuacionRateDTO }
export type ActuacionDeliveryDTO = Omit<ActuacionDelivery, 'lines'> & { lines: ActuacionRowDTO[] }
export interface ActuacionesMutationDTO {
  success: boolean; row?: ActuacionRowDTO; rate?: ActuacionRateDTO; delivery?: ActuacionDeliveryDTO
}
export interface ActuacionesData {
  rows: ActuacionRowDTO[]; rates: ActuacionRateDTO[]; deliveries: Omit<ActuacionDeliveryDTO, 'lines'>[];
  tecnicos: { id: string; nombre: string }[]; incidencias: { id: string; fecha: string; resumen: string }[];
  permissions: { read: boolean; write: boolean; confirm: boolean; export: boolean }; readOnly: boolean;
  canManagePrivateData?: boolean;
  totals: { pendingCount: number; pendingKnownCents: number; pendingUnknownCount: number }; importStatus: string
}
export function minutesLabel(value: number | null): string {
  if (value === null) return 'PENDIENTES'
  return `${Math.floor(value / 60).toString().padStart(2, '0')}:${(value % 60).toString().padStart(2, '0')}`
}
export function centsLabel(value: number | null): string {
  return value === null ? 'Pendiente de calcular' : (value / 100).toLocaleString('es-ES', { style: 'currency', currency: 'EUR' })
}
