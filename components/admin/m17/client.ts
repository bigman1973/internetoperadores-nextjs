export const M17_ENDPOINT = '/api/admin/crm/diagnosticos'
export const M17_DRAFT_LIMIT = 100000
export const M17_DRAFT_MIN = 20
export const M17_PAGE_SIZE = 20

export type M17Permissions = { canWrite: boolean; canReview: boolean }
export type M17ListItem = {
  id: string; kind: string; status: string; score: number | null; summary: string
  name: string; email: string; company: string; createdAt: string; version: number
}
export type M17DetailItem = M17ListItem & {
  phone: string | null; answers: unknown; result: unknown; draft: string
  reviewedAt: string | null; reviewedBy: string | number | null
}
export type M17AuditEntry = { id: string; actorId: string | number | null; action: string; createdAt: string; version: number }
export type M17ListResponse = M17Permissions & { items: M17ListItem[]; hasMore: boolean }
export type M17DetailResponse = M17Permissions & { item: M17DetailItem; audit: M17AuditEntry[] }
export type M17SaveResponse = { ok: true; version: number; status: 'BORRADOR' | 'REVISADO'; unchanged?: boolean }

export class M17UiError extends Error {
  constructor(public readonly status: number, message: string) { super(message); this.name = 'M17UiError' }
}
export function m17AccessClosed(error: unknown): boolean {
  return error instanceof M17UiError && [401, 403, 404].includes(error.status)
}
export function m17ErrorMessage(error: unknown): string {
  if (error instanceof M17UiError) return error.message
  return 'No se ha podido completar la operación. Comprueba la conexión e inténtalo de nuevo.'
}

/** Monotonic identity, not just lead id: protects A → B → A, including late responses that ignore abort. */
export class M17RequestScope {
  private sequence = 0
  private controller: AbortController | null = null
  begin() {
    this.cancel()
    const identity = this.sequence
    this.controller = new AbortController()
    const signal = this.controller.signal
    return { signal, identity, isCurrent: () => this.sequence === identity && !signal.aborted }
  }
  cancel() { this.sequence += 1; this.controller?.abort(); this.controller = null }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
function isItem(value: unknown): value is M17ListItem {
  return isRecord(value) && ['id', 'kind', 'status', 'summary', 'name', 'email', 'company', 'createdAt'].every(key => typeof value[key] === 'string')
    && typeof value.version === 'number' && Number.isSafeInteger(value.version) && value.version >= 0
    && (value.score === null || (typeof value.score === 'number' && Number.isFinite(value.score)))
}
function invalid(): never { throw new M17UiError(502, 'Respuesta no válida del servidor. No se ha sustituido el borrador local.') }
async function request(url: string, signal: AbortSignal, patch?: unknown): Promise<unknown> {
  const response = await fetch(url, {
    method: patch === undefined ? 'GET' : 'PATCH', cache: 'no-store', credentials: 'same-origin', redirect: 'error', signal,
    headers: { Accept: 'application/json', ...(patch === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(patch === undefined ? {} : { body: JSON.stringify(patch) }),
  })
  if (!response.ok) {
    const message = response.status === 409
      ? 'Otra persona ha actualizado este diagnóstico. Tu borrador sigue intacto; compara la versión actual antes de volver a guardar.'
      : [401, 403, 404].includes(response.status)
        ? 'Acceso cerrado o diagnóstico no disponible. Recarga la página con una sesión autorizada.'
        : response.status === 429 ? 'Hay demasiadas solicitudes. Espera un momento antes de volver a intentarlo.'
          : 'No se ha podido completar la operación. El borrador local no se ha sustituido.'
    throw new M17UiError(response.status, message)
  }
  try { return await response.json() } catch { return invalid() }
}
export async function fetchM17List(offset: number, signal: AbortSignal): Promise<M17ListResponse> {
  if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('Desplazamiento no válido')
  const data = await request(`${M17_ENDPOINT}?offset=${offset}&limit=${M17_PAGE_SIZE}`, signal)
  if (!isRecord(data) || !Array.isArray(data.items) || !data.items.every(isItem) || typeof data.hasMore !== 'boolean') return invalid()
  return { items: data.items, hasMore: data.hasMore, canWrite: data.canWrite === true, canReview: data.canReview === true }
}
export async function fetchM17Detail(id: string, signal: AbortSignal): Promise<M17DetailResponse> {
  const data = await request(`${M17_ENDPOINT}?id=${encodeURIComponent(id)}`, signal)
  if (!isRecord(data) || !isItem(data.item) || data.item.id !== id
    || !('draft' in data.item) || typeof data.item.draft !== 'string' || !('answers' in data.item) || !('result' in data.item)
    || !('phone' in data.item) || !(data.item.phone === null || typeof data.item.phone === 'string')
    || !('reviewedAt' in data.item) || !(data.item.reviewedAt === null || typeof data.item.reviewedAt === 'string')
    || !('reviewedBy' in data.item) || !(data.item.reviewedBy === null || typeof data.item.reviewedBy === 'string' || typeof data.item.reviewedBy === 'number')
    || !Array.isArray(data.audit) || !data.audit.every(entry => isRecord(entry) && typeof entry.id === 'string'
      && (typeof entry.actorId === 'string' || typeof entry.actorId === 'number' || entry.actorId === null)
      && typeof entry.action === 'string' && typeof entry.createdAt === 'string' && Number.isSafeInteger(entry.version))) return invalid()
  return { item: data.item as M17DetailItem, audit: data.audit as M17AuditEntry[], canWrite: data.canWrite === true, canReview: data.canReview === true }
}
export async function saveM17Draft(input: { id: string; version: number; draft: string; status: 'BORRADOR' | 'REVISADO' }, signal: AbortSignal): Promise<M17SaveResponse> {
  if (input.draft.length > M17_DRAFT_LIMIT) throw new M17UiError(400, `El borrador supera el máximo de ${M17_DRAFT_LIMIT.toLocaleString('es-ES')} caracteres.`)
  if (input.draft.trim().length < M17_DRAFT_MIN) throw new M17UiError(400, 'El borrador debe contener al menos 20 caracteres sin contar espacios exteriores.')
  if (!Number.isSafeInteger(input.version) || input.version < 1) throw new M17UiError(400, 'La versión del diagnóstico no es válida.')
  const data = await request(M17_ENDPOINT, signal, { ...input, action: input.status === 'REVISADO' ? 'revisar' : 'editar' })
  if (!isRecord(data) || data.ok !== true || !Number.isSafeInteger(data.version) || data.status !== input.status
    || ((data.version as number) <= input.version && !(data.version === input.version && data.unchanged === true))) return invalid()
  return data as M17SaveResponse
}

export type M17EditorState = {
  draft: string; version: number; status: string; dirty: boolean; saving: boolean; conflict: boolean
  latest: M17DetailItem | null; error: string | null; message: string | null; reviewConfirmed: boolean
}
export type M17EditorAction =
  | { type: 'edit'; draft: string }
  | { type: 'confirm'; checked: boolean }
  | { type: 'save-start' }
  | { type: 'save-ok'; response: M17SaveResponse }
  | { type: 'failure'; error: unknown }
  | { type: 'latest'; item: M17DetailItem }
  | { type: 'rebase' }
export function createM17Editor(item: M17DetailItem): M17EditorState {
  return { draft: item.draft, version: item.version, status: item.status, dirty: false, saving: false,
    conflict: false, latest: null, error: null, message: null, reviewConfirmed: false }
}
/** A conflict never updates the expected version or replaces the user's draft. Rebase is explicit. */
export function m17EditorReducer(state: M17EditorState, action: M17EditorAction): M17EditorState {
  switch (action.type) {
    case 'edit': return { ...state, draft: action.draft, dirty: true, reviewConfirmed: false, message: null }
    case 'confirm': return { ...state, reviewConfirmed: action.checked }
    case 'save-start': return { ...state, saving: true, error: null, message: null }
    case 'save-ok': return { ...state, saving: false, dirty: false, conflict: false, latest: null,
      version: action.response.version, status: action.response.status, reviewConfirmed: false,
      message: action.response.unchanged ? 'El servidor confirma que no había cambios. No se ha creado una versión nueva ni se ha enviado nada.'
        : action.response.status === 'REVISADO' ? 'Diagnóstico marcado como revisado. No se ha enviado nada al cliente.' : 'Borrador guardado. Pendiente de revisión humana; no se ha enviado nada.' }
    case 'failure': return { ...state, saving: false, error: m17ErrorMessage(action.error),
      conflict: state.conflict || (action.error instanceof M17UiError && action.error.status === 409), latest: null }
    case 'latest': return { ...state, latest: action.item }
    case 'rebase': return state.latest ? { ...state, version: state.latest.version, status: state.latest.status,
      latest: null, conflict: false, dirty: true, error: null, reviewConfirmed: false,
      message: 'Se conserva tu texto con la versión actual como base. Compruébalo y guárdalo de forma explícita.' } : state
  }
}
