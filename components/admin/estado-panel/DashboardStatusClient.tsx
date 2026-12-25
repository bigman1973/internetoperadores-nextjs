'use client'

import { useEffect, useState } from 'react'
import DashboardClient from '@/components/admin/DashboardClient'
import type { DashboardModel } from '@/lib/area4/dashboard-contract'
import type { PanelStatus } from '@/lib/estado-panel/types'
import { withPanelStatusSummary, withPanelStatusUnavailable } from '@/lib/estado-panel/dashboard'

/** The existing Dashboard renders first. The GET authorizes the live owner again. */
export default function DashboardStatusClient({ model }: { model: DashboardModel }) {
  const [snapshot, setSnapshot] = useState<PanelStatus | null>(null)
  const [unavailable, setUnavailable] = useState(false)
  const eligible = model.owner && model.role === 'superadmin' && !model.acting && !model.previewingPerson
  useEffect(() => {
    setSnapshot(null)
    setUnavailable(false)
    if (!eligible) return
    const controller = new AbortController()
    const timeout = setTimeout(() => { setUnavailable(true); controller.abort() }, 12_000)
    fetch('/api/admin/estado-panel', { method: 'GET', cache: 'no-store', credentials: 'same-origin', signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error('PANEL_STATUS_UNAVAILABLE')
        const data = await response.json() as PanelStatus
        if (!data || typeof data.generatedAt !== 'string' || !Array.isArray(data.processes) || !Array.isArray(data.alerts)) throw new Error('PANEL_STATUS_UNAVAILABLE')
        if (!controller.signal.aborted) setSnapshot(data)
      })
      .catch(() => { if (!controller.signal.aborted) setUnavailable(true) })
      .finally(() => clearTimeout(timeout))
    return () => { clearTimeout(timeout); controller.abort() }
  }, [model, eligible])
  const visible = eligible && snapshot ? withPanelStatusSummary(model, snapshot)
    : eligible && unavailable ? withPanelStatusUnavailable(model) : model
  return <DashboardClient model={visible} />
}
