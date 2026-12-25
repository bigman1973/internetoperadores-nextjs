import type { Area4Section } from '@/lib/area4/section-registry'

/** Additive surfaces, closed by default; never baseline identities or real grants. */
export const M10_SECTIONS: readonly Area4Section[] = [
  {
    key: 'm10-cierre-mes', areaCode: 'admin.finanzas.cierre_mes', label: 'Cierre del mes', group: 'Finanzas',
    surfaces: [
      { path: '/admin/finanzas/cierre-mes', kind: 'page', actions: ['V'], availability: { stagingOnly: true },
        menu: [{ id: 'm10:cierre-mes', label: 'Cierre del mes', icon: 'documentText', appearances: [
          { presentation: 'agrupado', order: 21 }, { presentation: 'historico', order: 21, parent: 'container:finanzas' },
        ] }] },
      { path: '/api/admin/finanzas/cierre-mes', kind: 'api', actions: ['V', 'E', 'C'], availability: { stagingOnly: true },
        request: { commandBodyLimit: 4096, requiredActions: { GET: ['V'], HEAD: ['V'], POST: ['V', 'E', 'C'] } } },
      { path: '/api/admin/finanzas/cierre-mes/pdf', kind: 'api', actions: ['V', 'X'], availability: { stagingOnly: true },
        request: { requiredActions: { GET: ['V', 'X'], HEAD: ['V', 'X'] } } },
    ],
  },
  {
    key: 'm10-tarifas-catalogo', areaCode: 'admin.tarifas.catalogo', label: 'Catálogo de precios (consulta)', group: 'Comercial',
    surfaces: [
      { path: '/api/admin/tarifas/catalogo', kind: 'api', actions: ['V'], availability: { stagingOnly: true },
        request: { requiredActions: { GET: ['V'], HEAD: ['V'] } } },
      { path: '/api/admin/tarifas/catalogo/excel', kind: 'api', actions: ['V', 'X'], availability: { stagingOnly: true },
        request: { requiredActions: { GET: ['V', 'X'], HEAD: ['V', 'X'] } } },
    ],
  },
]
