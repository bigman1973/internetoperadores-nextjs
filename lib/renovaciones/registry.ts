import type { Area4Section } from '@/lib/area4/section-registry'
/** Registro de superficies, nunca concesión de permisos. M5 integra esta adición tras revisión A4. */
export const RENOVACIONES_SECTIONS: readonly Area4Section[] = [{
  key: 'renovaciones', areaCode: 'admin.finanzas.renovaciones', label: 'Renovaciones y próximas facturas', group: 'Finanzas',
  surfaces: [
    { path: '/admin/renovaciones', kind: 'page', actions: ['V'], availability: { stagingOnly: true },
      menu: [{ id: 'renovaciones:principal', label: 'Renovaciones y próximas facturas', icon: 'calendarDays', appearances: [{ presentation: 'agrupado', order: 20 }, { presentation: 'historico', order: 20, parent: 'container:finanzas' }] }] },
    { path: '/api/admin/renovaciones', kind: 'api', actions: ['V'], availability: { stagingOnly: true }, request: { requiredActions: { GET: ['V'], HEAD: ['V'] } } },
  ],
}]
