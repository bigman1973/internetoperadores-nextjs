import type { Area4Section } from '@/lib/area4/section-registry'

/** Metadata only. New surfaces, not baseline identities, consent or real grants. */
export const ESTADO_PANEL_SECTIONS: readonly Area4Section[] = [{
  key: 'estado-panel', areaCode: 'admin.sistemas.estado_panel',
  label: 'Estado del panel', group: 'Operación',
  surfaces: [
    { path: '/admin/estado-panel', kind: 'page', actions: ['V'], availability: { stagingOnly: true },
      menu: [{ id: 'estado-panel:0:0', label: 'Estado del panel', icon: 'signal', appearances: [
        { presentation: 'agrupado', order: 6 }, { presentation: 'historico', order: 25 },
      ] }] },
    { path: '/api/admin/estado-panel', kind: 'api', actions: ['V'], availability: { stagingOnly: true } },
  ],
}]
