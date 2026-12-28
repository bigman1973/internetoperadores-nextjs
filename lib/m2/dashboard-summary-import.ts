import { invalidateM2DashboardSummary } from './dashboard-summary-store'
import {
  assertM2DashboardSummaryEnvironment, authorizeM2DashboardSummaryService, recalculateM2DashboardSummary,
} from './dashboard-summary-producer'

export type M2DashboardImportNotification = {
  state: 'scheduled' | 'blocked' | 'error'
  code: 'M2_IMPORT_SCHEDULED' | 'M2_IMPORT_BLOCKED' | 'M2_IMPORT_FAILED' | 'M2_AFTER_UNAVAILABLE'
}

/**
 * Call after confirmed source commits, including partial imports, NOT instead of their result.
 * This helper never throws
 * into that import and never reaches providers, emails or important source writers. Invalidation
 * is awaited before scheduling. Call once at the end of an invocation, not per row/document;
 * this notifier never changes or extends the source transaction.
 * Outside a supported Next request, leave an explicit blocked result (the generation remains
 * invalidated); a CLI may consciously await recalculateM2DashboardSummary itself. No detached
 * promises or fallback fire-and-forget. This is a notifier, not a cron scheduler.
 */
export async function notifyM2DashboardImport(reason: string): Promise<M2DashboardImportNotification> {
  try {
    assertM2DashboardSummaryEnvironment()
    // An import label is not trusted diagnostic content: do not log, persist or echo it.
    if (typeof reason !== 'string' || reason.length === 0 || reason.length > 128) {
      return { state: 'blocked', code: 'M2_IMPORT_BLOCKED' }
    }
    // Internal service identity only after the explicit release gate. Authority still comes from
    // the real database/role, live SUPER_ADMIN row and configured Area 4 owner.
    const actorId = 3
    const { prisma } = await import('../prisma')
    await authorizeM2DashboardSummaryService(actorId, prisma)
    await invalidateM2DashboardSummary(prisma)
    try {
      const { after } = await import('next/server')
      after(async () => {
        try {
          const result = await recalculateM2DashboardSummary(actorId, 'import')
          const code = result.state === 'ready' ? 'M2_IMPORT_SUMMARY_READY'
            : result.state === 'busy' ? 'M2_IMPORT_SUMMARY_BUSY'
              : result.state === 'pending' ? 'M2_IMPORT_SUMMARY_PENDING' : 'M2_IMPORT_SUMMARY_FAILED'
          console.info('[m2-dashboard-import]', JSON.stringify({ code, counts: result.counts }))
        } catch {
          // Defense in depth even if the producer's own technical-result contract changes.
          console.info('[m2-dashboard-import]', JSON.stringify({ code: 'M2_IMPORT_SUMMARY_FAILED' }))
        }
      })
      return { state: 'scheduled', code: 'M2_IMPORT_SCHEDULED' }
    } catch {
      console.info('[m2-dashboard-import]', JSON.stringify({ code: 'M2_AFTER_UNAVAILABLE' }))
      return { state: 'blocked', code: 'M2_AFTER_UNAVAILABLE' }
    }
  } catch {
    console.info('[m2-dashboard-import]', JSON.stringify({ code: 'M2_IMPORT_FAILED' }))
    return { state: 'error', code: 'M2_IMPORT_FAILED' }
  }
}
