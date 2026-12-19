import { createHash } from 'node:crypto'

export const MAX_CONFIRMING_ATTACHMENT_BYTES = 4 * 1024 * 1024
export const MAX_CONFIRMING_ATTACHMENT_BODY = Math.ceil(MAX_CONFIRMING_ATTACHMENT_BYTES * 8 / 3) + 16384
export const CONFIRMING_BANKS = ['BBVA', 'Caixabank'] as const
export type ConfirmingBank = typeof CONFIRMING_BANKS[number]
export type ConfirmingFile = Readonly<{ originFilename: string; mimeType: string; bytes: Buffer; fileSha256: string; filenameKey: string }>
export type ConfirmingAttachmentInput = Readonly<{ bank: ConfirmingBank; settlementDate: string | null; files: readonly ConfirmingFile[]; bundleHash: string }>
export type ConfirmingAttachmentSuccess = Readonly<{ ok: true; estado: 'ARCHIVADO_PENDIENTE_VALIDAR_LIQUIDACION'; noMonetario: true; bankLinkRequired: false; idempotente: boolean; archivos: readonly { id: string; filename: string; fileSha256: string; driveId: string; oneDriveItemId: string }[] }>
export class ConfirmingAttachmentError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string) { super(message) }
}
export function attachmentFail(status: number, code: string, message: string): never { throw new ConfirmingAttachmentError(status, code, message) }
export function sha256(bytes: Buffer | string) { return createHash('sha256').update(bytes).digest('hex') }
export function validateConfirmingAttachment(raw: any, today = new Date().toISOString().slice(0, 10)): ConfirmingAttachmentInput {
  if (!raw || typeof raw !== 'object' || Object.keys(raw).some(k => !['bank', 'settlementDate', 'files'].includes(k))) attachmentFail(400, 'CAMPOS_NO_ADMITIDOS', 'No se admiten movimientos, destinos ni vínculos de facturas en el archivo documental')
  if (!CONFIRMING_BANKS.includes(raw.bank)) attachmentFail(400, 'BANCO_INVALIDO', 'Selecciona BBVA o Caixabank')
  const date = raw.settlementDate === undefined || raw.settlementDate === null || raw.settlementDate === '' ? null : raw.settlementDate
  if (date !== null) {
    const parsed = typeof date === 'string' && /^20\d{2}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00Z`) : null
    if (!parsed || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date || date > today) attachmentFail(400, 'FECHA_LIQUIDACION_INVALIDA', 'La fecha indicada debe ser civilmente válida y no futura; no uses fecha de emisión')
  }
  if (!Array.isArray(raw.files) || raw.files.length !== (raw.bank === 'BBVA' ? 1 : 2)) attachmentFail(400, 'PAREJA_DOCUMENTAL_REQUERIDA', 'BBVA requiere un PDF; Caixa requiere un PDF y su XLS/XLSX de detalle, elegidos juntos')
  const files: ConfirmingFile[] = raw.files.map((f: any) => {
    if (!f || Object.keys(f).some(k => !['originFilename', 'mimeType', 'bytes'].includes(k))) attachmentFail(400, 'ARCHIVO_INVALIDO', 'Campos de archivo no válidos')
    const name = f.originFilename
    if (typeof name !== 'string' || !name || name.length > 180 || name !== name.trim() || name.startsWith('.') || /[\x00-\x1f\x7f\\/:*?"<>|#%]/.test(name) || /[. ]$/.test(name)) attachmentFail(400, 'NOMBRE_INVALIDO', 'Conserva un nombre original seguro, sin rutas ni caracteres de control')
    const extension = /\.(pdf|xls|xlsx)$/i.exec(name)?.[1].toLowerCase()
    const mime = extension === 'pdf' ? 'application/pdf' : extension === 'xls' ? 'application/vnd.ms-excel' : extension === 'xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : null
    if (!mime || f.mimeType !== mime) attachmentFail(415, 'MIME_INVALIDO', 'El tipo del archivo debe corresponder a PDF, XLS o XLSX')
    if (!Buffer.isBuffer(f.bytes) || f.bytes.length < 8 || f.bytes.length > MAX_CONFIRMING_ATTACHMENT_BYTES) attachmentFail(413, 'FILE_LIMIT', 'Cada original debe ocupar como máximo 4 MiB')
    const header = f.bytes.subarray(0, 8)
    const valid = extension === 'pdf' ? header.subarray(0, 5).equals(Buffer.from('%PDF-')) : extension === 'xls' ? header.equals(Buffer.from('d0cf11e0a1b11ae1', 'hex')) : header.subarray(0, 4).equals(Buffer.from('504b0304', 'hex'))
    if (!valid) attachmentFail(415, 'BINARIO_INVALIDO', 'La firma binaria no corresponde al tipo declarado')
    return { originFilename: name, filenameKey: name.normalize('NFKC').toLocaleLowerCase('es-ES'), mimeType: mime, bytes: f.bytes, fileSha256: sha256(f.bytes) }
  })
  if (files.filter(f => f.mimeType === 'application/pdf').length !== 1 || new Set(files.map(f => f.filenameKey)).size !== files.length || (raw.bank === 'BBVA' && files[0].mimeType !== 'application/pdf')) attachmentFail(400, 'PAREJA_DOCUMENTAL_INVALIDA', 'Selecciona exactamente un PDF y, sólo para Caixa, un XLS/XLSX de detalle')
  files.sort((a, b) => a.filenameKey.localeCompare(b.filenameKey))
  const bundleHash = sha256(JSON.stringify({ bank: raw.bank, settlementDate: date, files: files.map(({ originFilename, mimeType, fileSha256 }) => ({ originFilename, mimeType, fileSha256 })) }))
  return { bank: raw.bank, settlementDate: date, files, bundleHash }
}
export type AttachmentDestination = Readonly<{ siteId: string; driveId: string; folderId: string; path: string; namespace: 'staging' | 'production' }>
export type AttachmentClaim = Readonly<{ replay: ConfirmingAttachmentSuccess | null; ids: readonly string[] }>
export type AttachmentPorts = Readonly<{
  authorize(actorId: number): Promise<void>
  destination(bank: ConfirmingBank): Promise<AttachmentDestination>
  claim(actorId: number, input: ConfirmingAttachmentInput, destination: AttachmentDestination): Promise<AttachmentClaim>
  put(file: ConfirmingFile, destination: AttachmentDestination, beforePut: () => Promise<void>): Promise<string>
  complete(claim: AttachmentClaim, input: ConfirmingAttachmentInput, destination: AttachmentDestination, itemIds: readonly string[]): Promise<ConfirmingAttachmentSuccess>
}>
/** Import is inert. Raw archive never calls a parser, C11 persistence, B5 or financial DML. */
export async function archiveConfirmingWithPorts(actorId: number, raw: unknown, ports: AttachmentPorts): Promise<ConfirmingAttachmentSuccess> {
  const input = validateConfirmingAttachment(raw)
  await ports.authorize(actorId)
  const destination = await ports.destination(input.bank)
  // Durable, all-files claim commits BEFORE the first remote mutation. An existing
  // pending claim is never leased/retried automatically, including lost Graph ACK.
  const claim = await ports.claim(actorId, input, destination)
  if (claim.replay) return claim.replay
  const itemIds: string[] = []
  for (const file of input.files) {
    itemIds.push(await ports.put(file, destination, async () => {
      await ports.authorize(actorId)
      const current = await ports.destination(input.bank)
      if (JSON.stringify(current) !== JSON.stringify(destination)) attachmentFail(503, 'DESTINO_CAMBIADO', 'La biblioteca o el destino ha cambiado; requiere revisión')
    }))
  }
  await ports.authorize(actorId)
  return ports.complete(claim, input, destination, itemIds)
}
export async function attachConfirming(actorId: number, raw: unknown): Promise<ConfirmingAttachmentSuccess> {
  const { confirmingAttachmentPorts } = await import('./confirming-attachment-store')
  return archiveConfirmingWithPorts(actorId, raw, confirmingAttachmentPorts)
}
