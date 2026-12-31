import { createM2DashboardNightHttpHandler } from '@/lib/m2/dashboard-summary-night-http'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 300

/** Dedicated Production transport, not a browser/manual action or legacy cron. */
export const POST = createM2DashboardNightHttpHandler()
