import {
  projectDashboardDurableMargin,
  type DashboardDurablePresentation,
  type DashboardRentabilidad,
} from '../area4/dashboard-readers'

const PERIODS = Array.from({ length: 12 }, (_, index) => `2026-${String(index + 1).padStart(2, '0')}`)

/** Coverage/coherence only. Native durable reads retain responsibility for DTO hashes,
 * schema contracts and publication selection; this never reconstructs a financial DTO. */
function assertPresentations(presentations: readonly DashboardDurablePresentation[]): void {
  if (!Array.isArray(presentations) || presentations.length !== PERIODS.length) throw new Error('M2_SOURCE_ERROR')
  const first = presentations[0]
  const publication = first?.publicationStatus
  const summary = first?.payload as any
  if (!publication || !summary) throw new Error('M2_SOURCE_ERROR')
  const publicationFields = ['servedRevision', 'currentRevision', 'sourceHash', 'pending', 'phase'] as const
  const summaryFields = ['schema', 'scope', 'engine', 'graph', 'revision'] as const
  if (typeof publication.pending !== 'boolean'
    || ![publication.servedRevision, publication.currentRevision].every(value => typeof value === 'string' && /^\d+$/.test(value))
    || typeof publication.sourceHash !== 'string' || !publication.sourceHash
    || publication.phase !== undefined && typeof publication.phase !== 'string'
    || summaryFields.some(field => typeof summary[field] !== 'string' || !summary[field])) throw new Error('M2_SOURCE_ERROR')
  for (let index = 0; index < PERIODS.length; index++) {
    const presentation = presentations[index]
    const payload = presentation?.payload as any
    if (!presentation?.publicationStatus || !payload || payload.period !== PERIODS[index]
      || payload.selected?.month !== PERIODS[index] || payload.revision !== presentation.publicationStatus.servedRevision
      || summaryFields.some(field => payload[field] !== summary[field])
      || publicationFields.some(field => presentation.publicationStatus[field] !== publication[field])) throw new Error('M2_SOURCE_ERROR')
  }
}

/** Pure series of ORIGINAL monthly projections, including the current null point.
 * No product totals, YTD relabeling, formulas, re-sealing, mutation or alternative source. */
export function projectM2DashboardMarginSeries(
  presentations: readonly DashboardDurablePresentation[] | null, period: string,
): DashboardRentabilidad {
  if (!PERIODS.includes(period)) return projectDashboardDurableMargin(null, period)
  if (presentations !== null) assertPresentations(presentations)
  const points: DashboardRentabilidad['points'] = []
  let lastReady: DashboardRentabilidad | undefined
  let current: DashboardRentabilidad | undefined
  for (let index = 0; index < PERIODS.length && PERIODS[index] <= period; index++) {
    current = projectDashboardDurableMargin(presentations === null ? null : presentations[index], PERIODS[index])
    points.push(...current.points)
    if (current.state === 'ready' && current.points.some(point => point.value !== null)) lastReady = current
  }
  // total/ytd belong to the last actual ready month, not to a fabricated current/YTD point.
  return { ...(lastReady ?? current!), points }
}

/** Private Stage service adapter. The caller MUST already prove its existing live actor3
 * service authority before EVERY call; this is not an SSR/session authorization adapter. */
export async function readM2DashboardMarginSeries(period: string): Promise<DashboardRentabilidad> {
  const { detailCacheEnvironment: initialDetailCacheEnvironment } = await import('../rentabilidad/detail-cache-store')
  if (initialDetailCacheEnvironment() !== 'STAGING' || !PERIODS.includes(period)) {
    return projectM2DashboardMarginSeries(null, period)
  }
  const { readDurableRuntimeSummaries } = await import('../rentabilidad/durable-runtime-read')
  const result = await readDurableRuntimeSummaries('2026')
  if (result && (!Array.isArray(result.summaries)
    || result.summaries.some(presentation => presentation.publicationStatus !== result.publicationStatus))) {
    throw new Error('M2_SOURCE_ERROR')
  }
  return projectM2DashboardMarginSeries(result?.summaries ?? null, period)
}
