export const ACTUACIONES_AREA = 'admin.clientes.ggcc.draxton.actuaciones_facturables'
export const ACTUACIONES_API = '/api/admin/clientes/ggcc/draxton/actuaciones-facturables'
export type TravelMode = 'pendiente' | 'fijo_km' | 'horas_km' | 'fijo_horas_km'
export type ActuacionType = 'presencial' | 'remoto' | 'desplazamiento' | 'gasto' | 'actualizacion'
export type ActuacionState = 'pendiente' | 'en_albaran' | 'facturado' | 'informativo'
export interface ActuacionPrivateCost { hourCents: number; kmCents: number; totalCents: number | null }
export interface ActuacionRate {
  id: string; version: number; from: string; hourCents: number; kmCents: number; fixedCents: number; travelMode: TravelMode; notes: string; actorId?: number; createdAt?: string
}
export interface ActuacionDraft {
  tecnicoId: string | null; tecnicoNombre?: string; fecha: string; horas: string; tipo: ActuacionType; km: string; gasto: string; tarifaHora: string;
  descripcion: string; solicitadoPor: string; incidenciaId: string | null; pagadoNomina: boolean; mesNomina: string | null; observaciones: string
  aplicarTarifaVigente?: boolean; expenseReceiptRef?: string | null; actualizacionId?: string
}
export interface ActuacionRow {
  id: string; version: number; tecnicoId: string | null; tecnicoNombre: string; fecha: string; minutos: number | null; tipo: ActuacionType;
  kmHundredths: number; gastoCents: number; rate: ActuacionRate; hourRateCents: number; amountCents: number | null; pendingReasons: string[];
  descripcion: string; solicitadoPor: string; incidenciaId: string | null; pagadoNomina: boolean; mesNomina: string | null;
  estado: ActuacionState; albaranId: string | null; albaranNumero: string | null; facturaNumero: string | null; observaciones: string;
  source?: { sheet: string; row: number; fingerprint: string; fileSha256: string }; createdAt?: string; updatedAt?: string
  actualizacionId?: string; expenseReceiptRef?: string | null; declaredBy?: string;
  roundingAdjustmentCents?: number; roundingGroup?: string; privateCost?: ActuacionPrivateCost
}
export interface ActuacionDelivery {
  id: string; version: number; numero: string; fecha: string; estado: 'borrador'; lines: ActuacionRow[]; totalCents: number; requestId: string; actorId?: number; createdAt?: string
}
// DTO HTTP: la ausencia de campos privados no equivale a false/null ni autoriza
// su edición. Los modelos internos anteriores conservan todos sus campos.
export type ActuacionPrivateField = 'pagadoNomina' | 'mesNomina' | 'observaciones' | 'kmHundredths' | 'privateCost' | 'source'
export type ActuacionDraftPrivateField = 'pagadoNomina' | 'mesNomina' | 'observaciones' | 'km'
export type ActuacionDraftInput = Omit<ActuacionDraft, ActuacionDraftPrivateField> & Partial<Pick<ActuacionDraft, ActuacionDraftPrivateField>>
export type ActuacionRateDTO = Omit<ActuacionRate, 'notes' | 'kmCents'> & Partial<Pick<ActuacionRate, 'notes' | 'kmCents'>>
export type ActuacionRowDTO = Omit<ActuacionRow, ActuacionPrivateField | 'rate'> & Partial<Pick<ActuacionRow, ActuacionPrivateField>> & { rate: ActuacionRateDTO }
export type ActuacionDeliveryDTO = Omit<ActuacionDelivery, 'lines'> & { lines: ActuacionRowDTO[] }
export interface ActuacionesMutationDTO {
  success: boolean; row?: ActuacionRowDTO; rate?: ActuacionRateDTO; delivery?: ActuacionDeliveryDTO
}
export interface ActuacionesInitialImport {
  status: string; fileSha256: string; year: number; subtotalCents: number; fonolleresCents: number; totalDeclaredCents: number;
  historical: { minutes: number; contractMinutes: number; valueCents: number };
  roundingAdjustmentCents: number; parkingReceiptPending: boolean; rowsCount: number; linkedUpdates: number; newUpdates: number
}
export interface ActuacionesData {
  rows: ActuacionRowDTO[]; rates: ActuacionRateDTO[]; deliveries: Omit<ActuacionDeliveryDTO, 'lines'>[];
  tecnicos: { id: string; nombre: string }[]; incidencias: { id: string; fecha: string; resumen: string }[];
  permissions: { read: boolean; write: boolean; confirm: boolean; export: boolean }; readOnly: boolean;
  canManagePrivateData?: boolean;
  initialImport?: ActuacionesInitialImport;
  totals: { pendingCount: number; pendingKnownCents: number; pendingUnknownCount: number }; importStatus: string
}
export function minutesLabel(value: number | null): string {
  if (value === null) return 'PENDIENTES'
  return `${Math.floor(value / 60).toString().padStart(2, '0')}:${(value % 60).toString().padStart(2, '0')}`
}
export function centsLabel(value: number | null): string {
  return value === null ? 'Pendiente de calcular' : (value / 100).toLocaleString('es-ES', { style: 'currency', currency: 'EUR' })
}
