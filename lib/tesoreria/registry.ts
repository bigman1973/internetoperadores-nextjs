import type { Area4Section } from '@/lib/area4/section-registry'

/** New surfaces have no baseline identity or grants. The live Treasury guard
 * remains owner-only even if an unrelated finance grant exists. */
export const TESORERIA_SECTIONS: readonly Area4Section[] = [
  {
    key: 'finanzas-tesoreria', areaCode: 'admin.finanzas.tesoreria', group: 'Finanzas', label: 'Tesorería',
    surfaces: [
      {
        path: '/admin/finanzas/tesoreria', kind: 'page', actions: ['V'],
        availability: { stagingOnly: true, needsFinance: true },
        menu: [{ id: 'finanzas-tesoreria:0:0', label: 'Tesorería', icon: 'banknotes', appearances: [
          { presentation: 'agrupado', order: 16, parent: 'finanzas:0:0' },
          { presentation: 'historico', order: 20, parent: 'container:finanzas' },
        ] }],
      },
      {
        path: '/api/admin/finanzas/tesoreria', kind: 'api', actions: ['V'],
        availability: { stagingOnly: true, needsFinance: true },
      },
    ],
  },
]
