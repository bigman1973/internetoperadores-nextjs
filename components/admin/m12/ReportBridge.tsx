'use client'

import { focusPanelReportActions, usePanelReport } from '@/components/admin/m11/PanelReports'
import { useCustomerRecordReport } from './ReportActions'

/** Dentro del scope de identidad de la ficha: al cambiar se retira el informe anterior. */
export default function ReportBridge() {
  const { report, preparing, requested } = useCustomerRecordReport()
  usePanelReport(report?.puedeExportar ? report.data : null)
  if (!requested || preparing || !report?.puedeExportar) return null
  return <div className="flex min-w-0 flex-wrap items-center gap-3">
    <button type="button" onClick={focusPanelReportActions} className="inline-flex min-h-11 items-center justify-center rounded-xl border border-orange-300 px-4 py-2 text-sm font-semibold text-orange-800 hover:bg-orange-50">Abrir informe</button>
    <p className="text-sm text-slate-600">En la barra de informes elige interna o cliente y pulsa Descargar PDF o Exportar a Excel.</p>
  </div>
}
