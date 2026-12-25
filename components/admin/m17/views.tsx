'use client'

import { M17_DRAFT_LIMIT, M17_DRAFT_MIN, M17_PAGE_SIZE } from './client'
import type { M17AuditEntry, M17DetailItem, M17EditorState, M17ListItem } from './client'

export function m17KindLabel(kind: string): string {
  switch (kind) {
    case 'ahorro': return 'Ahorro · IA y procesos'
    case 'ciberseguridad': case 'ciber': return 'Ciberseguridad'
    case 'diagnostico-pago': case 'diagnostico': return 'Diagnóstico · madurez y sector'
    default: return kind
  }
}
export function m17StatusLabel(status: string): string {
  switch (status) {
    case 'BORRADOR': return 'Borrador · pendiente de revisión'
    case 'REVISADO': return 'Revisado · sin envío automático'
    case 'PENDIENTE': return 'Pendiente de revisión'
    default: return status
  }
}
export function m17Date(value: string | null | undefined): string {
  if (!value) return 'Sin fecha registrada'
  const date = new Date(value)
  if (Number.isNaN(date.valueOf())) return value
  return new Intl.DateTimeFormat('es-ES', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Madrid' }).format(date)
}
function scoreLabel(item: M17ListItem): string {
  const score = item.score === null ? 'Sin puntuación' : `${item.score}/100`
  if (item.kind === 'ahorro') return `Oportunidad / capacidad liberada: ${score}`
  if (item.kind === 'ciberseguridad' || item.kind === 'ciber') return `Riesgo orientativo: ${score}`
  return `Madurez orientativa: ${score}`
}

export function M17SubmissionList({ items, selectedId, loading, offset, hasMore, disabled, onSelect, onPage }: {
  items: M17ListItem[]; selectedId: string | null; loading: boolean; offset: number; hasMore: boolean; disabled: boolean
  onSelect: (id: string) => void; onPage: (offset: number) => void
}) {
  return <section className="m17-card m17-inbox" aria-labelledby="m17-inbox-title" aria-busy={loading}>
    <div className="m17-section-heading"><h2 id="m17-inbox-title">Solicitudes recibidas</h2><span>20 por página</span></div>
    {loading ? <p role="status">Cargando solicitudes…</p> : items.length === 0 ? <p className="m17-empty">No hay solicitudes en esta página.</p> :
      <ul className="m17-leads">{items.map(item => <li key={item.id}>
        <button type="button" className="m17-lead" aria-pressed={selectedId === item.id} disabled={disabled} onClick={() => onSelect(item.id)}>
          <span className="m17-badge">{m17KindLabel(item.kind)}</span>
          <strong>{item.company || 'Sin empresa registrada'}</strong>
          <span>{item.name}</span><span>{item.email}</span>
          <span className="m17-summary">{item.summary}</span>
          <span className="m17-subtle">{scoreLabel(item)}</span>
          <span>{m17StatusLabel(item.status)}</span>
          <span className="m17-subtle">{m17Date(item.createdAt)} · Versión {item.version}</span>
        </button>
      </li>)}</ul>}
    <nav className="m17-pagination" aria-label="Paginación de diagnósticos">
      <button type="button" disabled={disabled || loading || offset === 0} onClick={() => onPage(Math.max(0, offset - M17_PAGE_SIZE))}>Anterior</button>
      <span>Página {Math.floor(offset / M17_PAGE_SIZE) + 1}</span>
      <button type="button" disabled={disabled || loading || !hasMore} onClick={() => onPage(offset + M17_PAGE_SIZE)}>Siguiente</button>
    </nav>
  </section>
}

function readableJson(value: unknown): string {
  if (value === undefined) return 'No disponible'
  try { return JSON.stringify(value, null, 2) ?? 'No disponible' } catch { return 'No se puede representar este dato.' }
}
export function M17JsonData({ title, value }: { title: string; value: unknown }) {
  return <details className="m17-json" open><summary>{title}</summary><pre>{readableJson(value)}</pre></details>
}
function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}
export function M17Processes({ answers }: { answers: unknown }) {
  const root = asRecord(answers)
  const savings = asRecord(root?.savings)
  const processes = root?.processes ?? savings?.processes
  return <section aria-labelledby="m17-processes-title" className="m17-processes">
    <h3 id="m17-processes-title">Procesos y datos de partida</h3>
    <p>El análisis de ahorro contempla procesos, implantación y evolución a 36 meses; no es una simple cancelación de programas. El diagnóstico incluye madurez en seis áreas y preguntas del sector.</p>
    {Array.isArray(processes) && processes.length > 0
      ? <M17JsonData title="Procesos declarados · campos completos" value={processes} />
      : processes !== undefined && !Array.isArray(processes)
        ? <M17JsonData title="Procesos · formato recibido, sin reinterpretar" value={processes} />
        : <p className="m17-subtle">No hay procesos declarados. Consulta en las respuestas y los supuestos si el cálculo utiliza una base típica; no se han inventado procesos ni horas en este panel.</p>}
    <p className="m17-subtle">Un valor desconocido (null o «no sé») no equivale a cero ni a un presupuesto. Valor del tiempo, cuotas potenciales y ahorro de caja son conceptos distintos. Las cifras son estimaciones, no garantías.</p>
  </section>
}

export function M17AuditTrail({ audit }: { audit: M17AuditEntry[] }) {
  return <section className="m17-audit" aria-labelledby="m17-audit-title">
    <h3 id="m17-audit-title">Historial de cambios</h3>
    <p className="m17-subtle">Entradas registradas por el servidor. No se atribuyen acciones a personas sin evidencia.</p>
    {audit.length === 0 ? <p>No hay entradas de auditoría disponibles.</p> : <ol>{audit.map(entry => <li key={entry.id}>
      <dl className="m17-audit-row">
        <div><dt>Fecha</dt><dd>{m17Date(entry.createdAt)}</dd></div>
        <div><dt>Actor</dt><dd>{entry.actorId === null ? 'Sin actor registrado' : String(entry.actorId)}</dd></div>
        <div><dt>Acción</dt><dd>{entry.action}</dd></div>
        <div><dt>Versión</dt><dd>{entry.version}</dd></div>
      </dl>
    </li>)}</ol>}
  </section>
}

export function M17DetailData({ item }: { item: M17DetailItem }) {
  return <>
    <div className="m17-section-heading"><h2>Detalle del diagnóstico</h2><span className="m17-badge">{m17KindLabel(item.kind)}</span></div>
    <dl className="m17-contact">
      <div><dt>Nombre</dt><dd>{item.name}</dd></div><div><dt>Empresa</dt><dd>{item.company}</dd></div>
      <div><dt>Correo</dt><dd>{item.email}</dd></div><div><dt>Teléfono</dt><dd>{item.phone || 'No facilitado'}</dd></div>
      <div><dt>Recibido</dt><dd>{m17Date(item.createdAt)}</dd></div><div><dt>Identificador</dt><dd>{item.id}</dd></div>
    </dl>
    <p>{item.summary}</p><p className="m17-subtle">{scoreLabel(item)}</p>
    {item.reviewedAt && <p>Última revisión registrada: {m17Date(item.reviewedAt)} · Actor: {item.reviewedBy === null ? 'Sin actor registrado' : item.reviewedBy}</p>}
    <M17Processes answers={item.answers} />
    <M17JsonData title="Respuestas completas · JSON" value={item.answers} />
    <M17JsonData title="Resultado original completo · JSON, solo lectura" value={item.result} />
  </>
}

export function M17DraftEditor({ editor, canWrite, canReview, comparing, onEdit, onConfirm, onSave, onCompare, onRebase }: {
  editor: M17EditorState; canWrite: boolean; canReview: boolean; comparing: boolean
  onEdit: (value: string) => void; onConfirm: (checked: boolean) => void
  onSave: (status: 'BORRADOR' | 'REVISADO') => void; onCompare: () => void; onRebase: () => void
}) {
  const overLimit = editor.draft.length > M17_DRAFT_LIMIT
  const tooShort = editor.draft.trim().length < M17_DRAFT_MIN
  const saveBlocked = !canWrite || editor.saving || editor.conflict || overLimit || tooShort || comparing
  return <section className="m17-editor" aria-labelledby="m17-editor-title" aria-busy={editor.saving || comparing}>
    <h3 id="m17-editor-title">Borrador para revisión humana</h3>
    <p><strong>{m17StatusLabel(editor.status)}</strong> · Versión {editor.version}{editor.dirty ? ' · Cambios sin guardar' : ''}</p>
    <p className="m17-warning">Cálculo por reglas y borrador automático, no IA generativa. Revisión humana de Víctor y David antes de usar el diagnóstico. David es la cara al cliente. Claude puede apoyar la revisión según el procedimiento interno; este panel no lo invoca ni envía datos a terceros.</p>
    {!canWrite && <p className="m17-warning">Vista de consulta. La edición está bloqueada por los permisos existentes de tu sesión.</p>}
    {!canReview && <p className="m17-subtle">No tienes permiso para marcar como revisado. Guardar un borrador no lo convierte en un diagnóstico validado.</p>}
    <label htmlFor="m17-draft">Texto del borrador</label>
    <textarea id="m17-draft" value={editor.draft} rows={14} maxLength={M17_DRAFT_LIMIT}
      disabled={!canWrite || editor.saving || comparing} onChange={event => onEdit(event.target.value)}
      aria-describedby="m17-draft-count m17-draft-help" aria-invalid={overLimit} />
    <p id="m17-draft-count" className={overLimit ? 'm17-error' : 'm17-subtle'}>{editor.draft.length} / {M17_DRAFT_LIMIT.toLocaleString('es-ES')} caracteres</p>
    <p id="m17-draft-help" className="m17-subtle">Mínimo 20 caracteres sin contar espacios exteriores; máximo {M17_DRAFT_LIMIT.toLocaleString('es-ES')}. Sólo se guarda el borrador y su estado. Las respuestas y el resultado original no se editan. No se envían correos ni se cobra online. Los cambios sin guardar sólo existen en esta pantalla.</p>
    {editor.error && <p className="m17-error" role="alert">{editor.error}</p>}
    {editor.message && <p className="m17-success" role="status">{editor.message}</p>}
    {editor.conflict && <div className="m17-conflict">
      <h4>Conflicto de versión · tu texto se conserva</h4>
      <p>No se reintenta ni se sobrescribe automáticamente. Carga la versión actual, compara los textos y decide si continúas con tu borrador.</p>
      <button type="button" disabled={comparing || editor.saving} onClick={onCompare}>{comparing ? 'Consultando versión…' : 'Cargar versión actual para comparar'}</button>
      {editor.latest && <>
        <p>Versión actual del servidor: {editor.latest.version} · {m17StatusLabel(editor.latest.status)}</p>
        <details open><summary>Borrador guardado en el servidor</summary><pre>{editor.latest.draft}</pre></details>
        <button type="button" disabled={!canWrite || comparing || editor.saving} onClick={onRebase}>Continuar con mi texto sobre la versión {editor.latest.version}</button>
        <p className="m17-subtle">Esto no guarda ni marca como revisado. Requiere guardar después y puede producir otro conflicto si alguien vuelve a modificarlo.</p>
      </>}
    </div>}
    <div className="m17-actions">
      <button type="button" className="m17-primary" disabled={saveBlocked} onClick={() => onSave('BORRADOR')}>{editor.saving ? 'Guardando…' : 'Guardar borrador'}</button>
    </div>
    {canWrite && canReview && <fieldset className="m17-review" disabled={saveBlocked}>
      <legend>Validación humana</legend>
      <label className="m17-checkbox" htmlFor="m17-reviewed"><input id="m17-reviewed" type="checkbox" checked={editor.reviewConfirmed} onChange={event => onConfirm(event.target.checked)} />
        <span>He revisado el contenido, sus supuestos y limitaciones. Marcar como revisado no autoriza un envío automático.</span></label>
      <button type="button" disabled={saveBlocked || !editor.reviewConfirmed || editor.draft.trim().length === 0} onClick={() => onSave('REVISADO')}>Marcar como revisado</button>
    </fieldset>}
  </section>
}
