'use client'

import { createContext, useContext, useEffect, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import { DASHBOARD_READER_TIMEOUT_MS } from '@/lib/area4/dashboard-reader-budget'

// Presentation only. No authority, identity, data cache or server function crosses this context.
const ReadyContext = createContext<Dispatch<SetStateAction<boolean>> | null>(null)

/** A full GET keeps the current URL, selector and normal session, and rechecks live access.
 * Never polls, refreshes automatically, starts background work or retries a reader in-place. */
export function DashboardRetry() {
  const started = useRef(false)
  const [retrying, setRetrying] = useState(false)
  return <button type="button" disabled={retrying} onClick={() => {
    if (started.current) return
    started.current = true
    setRetrying(true)
    window.location.reload()
  }}>{retrying ? 'Reintentando…' : 'Reintentar'}</button>
}

/** Mounted only with the resolved server subtree; it carries no data to the loading state. */
export function DashboardReadySignal({ children }: { children: ReactNode }) {
  const ready = useContext(ReadyContext)
  useEffect(() => { ready?.(true) }, [ready])
  return children
}

/** Must wrap, NOT be inside, the pending Suspense boundary. Clock starts at hydration,
 * not HTTP start. Auth and selector checks precede this wrapper; children are server-rendered. */
export default function DashboardLoadState({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false)
  const [expired, setExpired] = useState(false)
  useEffect(() => {
    if (ready) return
    const timer = setTimeout(() => setExpired(true), DASHBOARD_READER_TIMEOUT_MS)
    return () => clearTimeout(timer)
  }, [ready])
  return <ReadyContext.Provider value={setReady}>
    <section aria-busy={!ready && !expired}>
      {!ready && <div>
        <p role="status">{expired ? 'Sin dato, reintentar' : 'Cargando el panel…'}</p>
        {expired && <DashboardRetry />}
      </div>}
      {children}
    </section>
  </ReadyContext.Provider>
}
