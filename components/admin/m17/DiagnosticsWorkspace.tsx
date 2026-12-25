'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  createM17Editor, fetchM17Detail, fetchM17List, m17AccessClosed, m17EditorReducer,
  m17ErrorMessage, M17_DRAFT_LIMIT, M17_DRAFT_MIN, M17RequestScope, saveM17Draft,
} from './client'
import type { M17DetailResponse, M17EditorAction, M17EditorState, M17ListItem, M17Permissions } from './client'
import { M17AuditTrail, M17DetailData, M17DraftEditor, M17SubmissionList } from './views'

const denied: M17Permissions = { canWrite: false, canReview: false }

/** No submissions are serialized by the server page. All lead data stays in component memory. */
export default function DiagnosticsWorkspace({ canWrite = false, canReview = false }: M17Permissions) {
  const [items, setItems] = useState<M17ListItem[]>([])
  const [offset, setOffset] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [listLoading, setListLoading] = useState(true)
  const [listError, setListError] = useState<string | null>(null)
  const [listPermissions, setListPermissions] = useState<M17Permissions>(denied)
  const [detailPermissions, setDetailPermissions] = useState<M17Permissions>(denied)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<M17DetailResponse | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)
  const [editor, setEditor] = useState<M17EditorState | null>(null)
  const [comparing, setComparing] = useState(false)
  const [closed, setClosed] = useState(false)
  const closedRef = useRef(false)
  const selectedRef = useRef<string | null>(null)
  const generation = useRef(0)
  const listScope = useRef(new M17RequestScope())
  const detailScope = useRef(new M17RequestScope())
  const saveScope = useRef(new M17RequestScope())
  const saveInFlight = useRef(false)

  const closeWorkspace = useCallback(() => {
    closedRef.current = true
    generation.current += 1
    selectedRef.current = null
    listScope.current.cancel(); detailScope.current.cancel(); saveScope.current.cancel()
    saveInFlight.current = false
    setItems([]); setDetail(null); setEditor(null); setSelectedId(null)
    setListPermissions(denied); setDetailPermissions(denied)
    setListError(null); setDetailError(null); setListLoading(false); setDetailLoading(false)
    setComparing(false); setHasMore(false); setClosed(true)
  }, [])

  const loadList = useCallback(async (nextOffset: number) => {
    if (closedRef.current) return
    const ticket = listScope.current.begin()
    setListLoading(true); setListError(null); setItems([]); setHasMore(false)
    setOffset(nextOffset); setListPermissions(denied)
    try {
      const response = await fetchM17List(nextOffset, ticket.signal)
      if (!ticket.isCurrent() || closedRef.current) return
      setItems(response.items); setHasMore(response.hasMore); setListPermissions(response)
    } catch (error) {
      if (!ticket.isCurrent() || closedRef.current) return
      if (m17AccessClosed(error)) { closeWorkspace(); return }
      setListError(m17ErrorMessage(error))
    } finally {
      if (ticket.isCurrent() && !closedRef.current) setListLoading(false)
    }
  }, [closeWorkspace])

  useEffect(() => {
    const requests = [listScope.current, detailScope.current, saveScope.current]
    void loadList(0)
    return () => {
      generation.current += 1
      requests.forEach(scope => scope.cancel())
    }
  }, [loadList])

  useEffect(() => {
    if (!editor?.dirty) return
    const beforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', beforeUnload)
    return () => window.removeEventListener('beforeunload', beforeUnload)
  }, [editor?.dirty])

  function dispatch(action: M17EditorAction) {
    setEditor(current => current ? m17EditorReducer(current, action) : null)
  }
  function isSelected(id: string, expectedGeneration: number) {
    return !closedRef.current && selectedRef.current === id && generation.current === expectedGeneration
  }
  function mayLeave(): boolean {
    return !editor?.dirty || window.confirm('Hay cambios sin guardar. Si cambias de diagnóstico, se perderá el borrador local. ¿Quieres continuar?')
  }
  async function selectItem(id: string) {
    if (closedRef.current || saveInFlight.current || id === selectedRef.current || !mayLeave()) return
    // Invalidate immediately in the event handler, not later in an effect. Id alone is insufficient for A-B-A.
    const currentGeneration = ++generation.current
    selectedRef.current = id
    detailScope.current.cancel(); saveScope.current.cancel()
    const ticket = detailScope.current.begin()
    setSelectedId(id); setDetail(null); setEditor(null); setDetailPermissions(denied)
    setDetailLoading(true); setDetailError(null); setComparing(false)
    try {
      const response = await fetchM17Detail(id, ticket.signal)
      if (!ticket.isCurrent() || !isSelected(id, currentGeneration)) return
      setDetail(response); setDetailPermissions(response); setEditor(createM17Editor(response.item))
    } catch (error) {
      if (!ticket.isCurrent() || !isSelected(id, currentGeneration)) return
      if (m17AccessClosed(error)) { closeWorkspace(); return }
      setDetailError(m17ErrorMessage(error))
    } finally {
      if (ticket.isCurrent() && isSelected(id, currentGeneration)) setDetailLoading(false)
    }
  }
  function closeDetail() {
    if (saveInFlight.current || !mayLeave()) return
    generation.current += 1; selectedRef.current = null
    detailScope.current.cancel(); saveScope.current.cancel()
    setSelectedId(null); setDetail(null); setEditor(null); setDetailPermissions(denied)
    setDetailError(null); setDetailLoading(false); setComparing(false)
  }
  async function retryDetail() {
    if (!selectedId) return
    const id = selectedId
    selectedRef.current = null
    await selectItem(id)
  }

  const allowedWrite = canWrite && listPermissions.canWrite && detailPermissions.canWrite && !closed
  const allowedReview = allowedWrite && canReview && listPermissions.canReview && detailPermissions.canReview

  async function refreshCurrentDetail(id: string, expectedGeneration: number, compare: boolean) {
    if (!isSelected(id, expectedGeneration)) return
    const ticket = detailScope.current.begin()
    if (compare) setComparing(true)
    setDetailError(null)
    try {
      const response = await fetchM17Detail(id, ticket.signal)
      if (!ticket.isCurrent() || !isSelected(id, expectedGeneration)) return
      setDetail(response); setDetailPermissions(response)
      // Never replace editor text on refresh: the user may have continued typing after saving.
      if (compare) dispatch({ type: 'latest', item: response.item })
    } catch (error) {
      if (!ticket.isCurrent() || !isSelected(id, expectedGeneration)) return
      if (m17AccessClosed(error)) { closeWorkspace(); return }
      setDetailError(compare ? m17ErrorMessage(error) : 'El guardado se confirmó, pero no se ha podido actualizar el historial. Puedes consultar de nuevo sin cambiar tu texto.')
    } finally {
      if (ticket.isCurrent() && isSelected(id, expectedGeneration)) setComparing(false)
    }
  }

  async function save(status: 'BORRADOR' | 'REVISADO') {
    if (!editor || !selectedId || !allowedWrite || saveInFlight.current || editor.saving || editor.conflict || comparing
      || editor.draft.length > M17_DRAFT_LIMIT || editor.draft.trim().length < M17_DRAFT_MIN
      || (status === 'REVISADO' && (!allowedReview || !editor.reviewConfirmed))) return
    const id = selectedId
    const expectedGeneration = generation.current
    const ticket = saveScope.current.begin()
    saveInFlight.current = true
    dispatch({ type: 'save-start' })
    try {
      const response = await saveM17Draft({ id, version: editor.version, draft: editor.draft, status }, ticket.signal)
      if (!ticket.isCurrent() || !isSelected(id, expectedGeneration)) return
      dispatch({ type: 'save-ok', response })
      setItems(current => current.map(item => item.id === id ? { ...item, version: response.version, status: response.status } : item))
      void refreshCurrentDetail(id, expectedGeneration, false)
    } catch (error) {
      if (!ticket.isCurrent() || !isSelected(id, expectedGeneration)) return
      if (m17AccessClosed(error)) { closeWorkspace(); return }
      dispatch({ type: 'failure', error })
    } finally {
      if (ticket.isCurrent() && isSelected(id, expectedGeneration)) saveInFlight.current = false
    }
  }

  if (closed) return <main className="m17-workspace">
    <h1>Diagnósticos</h1><div className="m17-error" role="alert"><h2>Acceso cerrado</h2>
      <p>La sesión o los permisos ya no permiten consultar esta bandeja, o el diagnóstico no está disponible. Se han retirado los datos de la pantalla.</p>
      <p>No se concede acceso automáticamente a David ni a ninguna otra persona.</p>
      <button type="button" onClick={() => window.location.reload()}>Volver a comprobar la sesión</button>
    </div>
  </main>

  const visibleDetail = detail?.item.id === selectedId ? detail : null
  return <main className="m17-workspace">
    <header className="m17-header"><div><p className="m17-eyebrow">CRM · Revisión interna</p><h1>Diagnósticos</h1>
      <p>Solicitudes de ahorro, ciberseguridad y diagnóstico. Borrador automático pendiente de validación humana.</p></div>
      <span className="m17-staging">Sólo staging</span>
    </header>
    <aside className="m17-offer" aria-label="Condiciones del diagnóstico">
      <strong>David · contacto con el cliente</strong>
      <p>Diagnóstico: 100 € + IVA, descontable si contrata en 60 días. Sesión de 30 minutos. Sin cobro online.</p>
      <p>Revisan Víctor y David. Nunca se envía automáticamente: guardar o marcar revisado no contacta al cliente.</p>
    </aside>
    <div className="m17-toolbar"><p className="m17-subtle">Los datos se consultan sin caché y no se guardan en el navegador. Se mantienen sólo mientras esta pantalla está abierta.</p>
      <button type="button" disabled={listLoading || !!editor?.saving || comparing} onClick={() => void loadList(offset)}>Actualizar bandeja</button>
    </div>
    {listError && <p className="m17-error" role="alert">{listError}</p>}
    <div className="m17-layout">
      <M17SubmissionList items={items} selectedId={selectedId} loading={listLoading} offset={offset} hasMore={hasMore}
        disabled={!!editor?.saving || comparing} onSelect={id => void selectItem(id)} onPage={page => void loadList(page)} />
      <section className="m17-card m17-detail" aria-label="Diagnóstico seleccionado" aria-busy={detailLoading}>
        {selectedId && <div className="m17-detail-toolbar"><button type="button" disabled={!!editor?.saving || comparing} onClick={closeDetail}>Cerrar detalle</button></div>}
        {!selectedId ? <p className="m17-empty">Selecciona una solicitud para consultar sus respuestas, el resultado original, el borrador y el historial.</p>
          : detailLoading ? <p role="status">Cargando diagnóstico…</p> : <>
            {detailError && <div className="m17-error" role="alert"><p>{detailError}</p>
              <button type="button" disabled={!!editor?.saving || comparing} onClick={() => visibleDetail
                ? void refreshCurrentDetail(selectedId, generation.current, false) : void retryDetail()}>Consultar de nuevo</button></div>}
            {visibleDetail && editor && <>
              <M17DetailData item={visibleDetail.item} />
              <M17DraftEditor editor={editor} canWrite={allowedWrite} canReview={allowedReview} comparing={comparing}
                onEdit={draft => dispatch({ type: 'edit', draft })} onConfirm={checked => dispatch({ type: 'confirm', checked })}
                onSave={status => void save(status)} onCompare={() => void refreshCurrentDetail(selectedId, generation.current, true)}
                onRebase={() => dispatch({ type: 'rebase' })} />
              <M17AuditTrail audit={visibleDetail.audit} />
            </>}
          </>}
      </section>
    </div>
  </main>
}
