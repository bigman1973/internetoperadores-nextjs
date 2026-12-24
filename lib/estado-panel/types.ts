export type TrafficLight = 'green' | 'amber' | 'red'
export type ProcessStatus = {
  id: string
  name: string
  lastRunAt: string | null
  result: string
  processedRows: number | null
  error: string | null
  light: TrafficLight
  detail: string
  href: string
  evidence: string
}
export type AlertKey = 'missing-invoice' | 'wrong-customer' | 'missing-payment' | 'returned-payment' | 'pending-confirming'
export type BusinessAlert = {
  id: string
  title: string
  detail: string
  light: 'amber' | 'red'
  href: string
  action: string
}
export type AlertGroup = {
  key: AlertKey
  label: string
  state: 'ready' | 'unavailable'
  detail: string
  count: number | null
  items: BusinessAlert[]
  truncated: boolean
}
export type PanelStatus = {
  generatedAt: string
  day: string
  processes: ProcessStatus[]
  alerts: AlertGroup[]
}
export const PANEL_STATUS_PATH = '/admin/estado-panel'
