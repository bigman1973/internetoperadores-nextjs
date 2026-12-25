'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { M12Block, M12Header, M12Response } from '@/lib/m12/types'
import { blockAllowed, parseBlock, parseHeader } from './contract'
import type { CustomerReportBlocks } from './report-data'

export type BlockState = { status: 'idle' | 'queued' | 'loading' | 'ready' | 'error'; error?: string; response?: M12Response }
const emptyBlocks = (): Record<M12Block, BlockState> => ({ datos: { status: 'idle' }, contratos: { status: 'idle' }, facturas: { status: 'idle' }, margen: { status: 'idle' }, renovaciones: { status: 'idle' }, actividad: { status: 'idle' }, correos: { status: 'idle' } })
const TIMEOUT = 15_000

async function request(id: string, block: 'principal' | M12Block, controller: AbortController) {
  let timedOut = false
  const timer = setTimeout(() => { timedOut = true; controller.abort() }, TIMEOUT)
  try {
    const response = await fetch(`/api/admin/clientes/${encodeURIComponent(id)}/ficha?bloque=${block}`, {
      cache: 'no-store', signal: controller.signal, credentials: 'same-origin', headers: { Accept: 'application/json' },
    })
    if (!response.ok) throw new Error(response.status === 401 || response.status === 403
      ? 'No tienes acceso a estos datos. Revisa tu sesión y permisos.'
      : `No se ha podido cargar el bloque (${response.status}).`)
    return await response.json()
  } catch (error) {
    if (timedOut) throw new Error('La consulta ha tardado demasiado. Puedes reintentar.')
    throw error
  } finally { clearTimeout(timer) }
}

/** El componente padre se remonta por scope efectivo: no reutiliza respuestas A→B→A. */
export function useCustomerRecord(id: string, impersonating: boolean) {
  const [header, setHeader] = useState<M12Header | null>(null)
  const [headerError, setHeaderError] = useState<string | null>(null)
  const [headerAttempt, setHeaderAttempt] = useState(0)
  const [blocks, setBlocks] = useState(emptyBlocks)
  const currentHeader = useRef<M12Header | null>(null)
  const alive = useRef(false)
  const epoch = useRef(0)
  const queue = useRef<M12Block[]>([])
  const running = useRef(new Map<M12Block, AbortController>())
  const stateRef = useRef(emptyBlocks())
  const pump = useRef<() => void>(() => {})

  const put = useCallback((block: M12Block, next: BlockState) => {
    if (!alive.current) return
    stateRef.current = { ...stateRef.current, [block]: next }
    setBlocks(stateRef.current)
  }, [])

  useEffect(() => {
    alive.current = true
    const generation = ++epoch.current
    queue.current = []
    for (const controller of running.current.values()) controller.abort()
    running.current.clear()
    currentHeader.current = null
    stateRef.current = emptyBlocks()
    setBlocks(stateRef.current)
    setHeader(null); setHeaderError(null)
    const controller = new AbortController()
    void request(id, 'principal', controller).then(raw => {
      if (!alive.current || epoch.current !== generation) return
      const verified = parseHeader(raw, id)
      // Outlook nunca se consulta durante una actuación o previsualización.
      const safe = impersonating ? { ...verified, permissions: { ...verified.permissions, correos: false } } : verified
      currentHeader.current = safe
      setHeader(safe)
    }).catch(error => {
      if (!alive.current || epoch.current !== generation || controller.signal.aborted && error?.name === 'AbortError') return
      setHeaderError(error instanceof Error && error.name !== 'ZodError' ? error.message : 'La cabecera recibida no tiene un formato válido. Reintenta.')
    })
    return () => {
      alive.current = false
      ++epoch.current
      controller.abort()
      for (const pending of running.current.values()) pending.abort()
      running.current.clear(); queue.current = []
      currentHeader.current = null; stateRef.current = emptyBlocks()
    }
  }, [id, impersonating, headerAttempt])

  pump.current = () => {
    const generation = epoch.current
    while (alive.current && currentHeader.current && running.current.size < 2 && queue.current.length) {
      const block = queue.current.shift()!
      if (!blockAllowed(currentHeader.current, block)) continue
      const controller = new AbortController()
      running.current.set(block, controller)
      put(block, { status: 'loading' })
      void request(id, block, controller).then(raw => {
        if (!alive.current || epoch.current !== generation || controller.signal.aborted) return
        put(block, { status: 'ready', response: parseBlock(block, raw) })
      }).catch(error => {
        if (!alive.current || epoch.current !== generation) return
        put(block, { status: 'error', error: error instanceof Error && error.name !== 'ZodError' && error.name !== 'SyntaxError'
          ? error.message : 'La respuesta no tiene un formato válido. Reintenta.' })
      }).finally(() => {
        if (!alive.current || epoch.current !== generation) return
        running.current.delete(block)
        pump.current()
      })
    }
  }

  const loadBlock = useCallback((block: M12Block) => {
    const verified = currentHeader.current
    if (!alive.current || !verified || !blockAllowed(verified, block)) return
    const status = stateRef.current[block].status
    if (status === 'ready' || status === 'queued' || status === 'loading') return
    put(block, { status: 'queued' })
    queue.current.push(block)
    pump.current()
  }, [put])

  const refreshBlock = useCallback((block: M12Block) => {
    if (!currentHeader.current || !blockAllowed(currentHeader.current, block) || running.current.has(block) || queue.current.includes(block)) return
    put(block, { status: 'idle' })
    loadBlock(block)
  }, [loadBlock, put])

  const loaded = useMemo(() => {
    const result: CustomerReportBlocks = {}
    for (const [block, state] of Object.entries(blocks)) {
      if (state.status === 'ready' && state.response) Object.assign(result, { [block]: state.response })
    }
    return result
  }, [blocks])
  return { header, headerError, blocks, loaded, loadBlock, refreshBlock, retryHeader: () => setHeaderAttempt(value => value + 1) }
}
