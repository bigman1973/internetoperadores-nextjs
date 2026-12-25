'use client';
import { useMemo } from 'react';
import { focusPanelReportActions, usePanelReport, type PanelReportData } from '@/components/admin/m11/PanelReports';
import GroupsWorkspace, { type M13ReportData } from './GroupsWorkspace';
function M13ReportBridge({ report }: { report: M13ReportData }) {
  // The workspace may re-render after reads; the common registration stays stable until actual report data change.
  const signature = JSON.stringify(report);
  const data = useMemo<PanelReportData>(() => ({ ...report, sections: report.sections.map(section => ({ ...section, text: [section.text] })), allowClientVersion: false }), [signature]);
  usePanelReport(data);
  return <div data-m11-controls className="rounded-lg border border-slate-200 bg-slate-50 p-3"><p className="mb-2 text-sm text-slate-600">Informe interno del grupo listo. PDF y Excel usan los datos de este mes y los mismos permisos del panel.</p><button type="button" className="min-h-11 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold" onClick={focusPanelReportActions}>Ver opciones de informe</button></div>;
}
export default function GroupsWithReports() { return <GroupsWorkspace ReportBridge={M13ReportBridge} />; }
