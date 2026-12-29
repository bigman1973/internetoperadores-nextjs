import { createM2DashboardNightHttpHandler } from '@/lib/m2/dashboard-summary-night-http'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 300

/** Dedicated Stage transport, not a browser/manual action or Vercel legacy cron. */
export const POST = createM2DashboardNightHttpHandler()
