import type { Area4Section } from '@/lib/area4/section-registry'

/** Metadata only: no baseline identity, historical adoption or automatic grants. */
export const M17_SECTIONS: readonly Area4Section[] = [{
  key: 'm17-diagnosticos', areaCode: 'admin.crm.diagnosticos',
  label: 'Diagnósticos', group: 'Comercial',
  surfaces: [
    { path: '/admin/crm/diagnosticos', kind: 'page', actions: ['V'],
      availability: { stagingOnly: true, needsFinance: true },
      menu: [{ id: 'm17-diagnosticos:0:0', label: 'Diagnósticos', icon: 'clipboardDocumentList', appearances: [
        { presentation: 'agrupado', order: 22 }, { presentation: 'historico', order: 26, parent: 'container:crm' },
      ] }] },
    { path: '/api/admin/crm/diagnosticos', kind: 'api', actions: ['V', 'E', 'C'],
      availability: { stagingOnly: true, needsFinance: true },
      request: { commandBodyLimit: 700000, confirmCommands: ['revisar'],
        requiredActions: { GET: ['V'], PATCH: ['V', 'E'] } } },
  ],
}]
