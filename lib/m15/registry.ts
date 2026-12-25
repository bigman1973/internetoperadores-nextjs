import type { Area4Section } from '@/lib/area4/section-registry'

/** Registro descriptivo. No añade permisos ni modifica la evidencia histórica. */
export const M15_SECTIONS: readonly Area4Section[] = [{
  key: 'm15-copias-seguridad', areaCode: 'admin.sistemas.copias_seguridad',
  label: 'Copias de seguridad', group: 'Operación',
  surfaces: [
    { path: '/admin/herramientas/copias-seguridad', kind: 'page', actions: ['V'], availability: { stagingOnly: true },
      menu: [{ id: 'm15-copias-seguridad:0:0', label: 'Copias de seguridad', icon: 'shieldCheck', appearances: [
        { presentation: 'agrupado', order: 7 }, { presentation: 'historico', order: 26 },
      ] }] },
    { path: '/api/admin/herramientas/copias-seguridad', kind: 'api', actions: ['V'], availability: { stagingOnly: true } },
  ],
}]
