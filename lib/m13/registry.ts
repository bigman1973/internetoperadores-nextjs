import type { Area4Section } from '@/lib/area4/section-registry';
/** Metadata only; does not adopt permissions, alter users or expand the baseline. */
export const M13_SECTIONS: readonly Area4Section[] = [{
  key: 'm13-grupos', areaCode: 'admin.finanzas.grupos', label: 'Grupos de empresas', group: 'Finanzas',
  surfaces: [
    { path: '/admin/finanzas/grupos', kind: 'page', actions: ['V', 'X'], availability: { stagingOnly: true, needsFinance: true },
      menu: [{ id: 'm13-grupos:0:0', label: 'Grupos de empresas', icon: 'buildingOffice', appearances: [
        { presentation: 'agrupado', order: 21 }, { presentation: 'historico', order: 21 },
      ] }] },
    { path: '/api/admin/finanzas/grupos', kind: 'api', actions: ['V', 'E', 'C'], availability: { stagingOnly: true, needsFinance: true },
      request: { commandBodyLimit: 16384, confirmCommands: ['confirm'], requiredActions: { GET: ['V'], HEAD: ['V'], POST: ['V', 'E'] } } },
  ],
}];
