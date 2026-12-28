'use client'

import { createContext, useContext, type ReactNode } from 'react'
import type { CustomerReport } from './report-data'

export type CustomerRecordReportContext = {
  /** Solicita todos los bloques exportables autorizados, con la misma cola limitada. */
  prepare: () => void
  preparing: boolean
  requested: boolean
  report: CustomerReport<'interna'> | null
  clientReport: CustomerReport<'cliente'> | null
}
export const CustomerRecordReportProvider = createContext<CustomerRecordReportContext | null>(null)

/** Consumible por el futuro ReportBridge dentro de reportActions. */
export function useCustomerRecordReport() {
  const context = useContext(CustomerRecordReportProvider)
  if (!context) throw new Error('Las acciones de informe deben estar dentro de CustomerRecord.')
  return context
}

export default function ReportActions({ children }: { children?: ReactNode }) {
  const { prepare, preparing } = useCustomerRecordReport()
  return <div className="flex min-w-0 flex-wrap items-center gap-3">
    <button type="button" onClick={prepare} disabled={preparing} aria-busy={preparing} className="inline-flex min-h-11 items-center justify-center rounded-xl bg-orange-600 px-4 py-2 text-sm font-semibold text-white hover:bg-orange-700 disabled:cursor-wait disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-600">
      {preparing ? 'Preparando informe…' : 'Informe'}
    </button>
    {children}
  </div>
}
