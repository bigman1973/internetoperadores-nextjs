export const DASHBOARD_READER_TIMEOUT_MS = 8_000
export type DashboardReaderMetric = {
  reader: string
  elapsedMs: number
  status: 'ready' | 'error' | 'timeout' | 'late-ready' | 'late-error'
}
export type DashboardReaderBudget = {
  timeoutMs: number
  onMetric?: (metric: DashboardReaderMetric) => void
}
export type DashboardReaderResult<T> = { state: 'ready'; value: T } | { state: 'error' | 'timeout' }

/** Bounds waiting, NOT the underlying Prisma query. A late result is never published.
 * No identity, payload, exception text, retries or cross-request state is retained.
 * Timers cannot preempt a blocked JS event loop; the neutral client fallback is independent. */
export function readDashboardSource<T>(reader: string, read: () => Promise<T>, budget: DashboardReaderBudget): Promise<DashboardReaderResult<T>> {
  const started = performance.now()
  const timeoutMs = Number.isFinite(budget.timeoutMs) && budget.timeoutMs >= 0 ? budget.timeoutMs : DASHBOARD_READER_TIMEOUT_MS
  return new Promise(resolve => {
    let finished = false
    const metric = (status: DashboardReaderMetric['status']) => {
      try { budget.onMetric?.({ reader, elapsedMs: Math.round(performance.now() - started), status }) } catch { /* Diagnostics must not change data/authorization outcomes. */ }
    }
    const expire = () => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      metric('timeout')
      resolve({ state: 'timeout' })
    }
    const timer = setTimeout(expire, timeoutMs)
    // Install both handlers before invoking the reader: sync throws and late rejects are consumed.
    Promise.resolve().then(read).then(value => {
      if (finished) { metric('late-ready'); return }
      if (performance.now() - started >= timeoutMs) { expire(); metric('late-ready'); return }
      finished = true
      clearTimeout(timer)
      metric('ready')
      resolve({ state: 'ready', value })
    }, () => {
      if (finished) { metric('late-error'); return }
      if (performance.now() - started >= timeoutMs) { expire(); metric('late-error'); return }
      finished = true
      clearTimeout(timer)
      metric('error')
      resolve({ state: 'error' })
    })
  })
}
