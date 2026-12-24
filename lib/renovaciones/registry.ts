import type { Area4Section } from '@/lib/area4/section-registry'
/** Registro aditivo de M5; no concede permisos ni modifica el baseline nativo de Production. */
export const RENOVACIONES_SECTIONS: readonly Area4Section[] = [{
  key: 'renovaciones', areaCode: 'admin.finanzas.renovaciones', label: 'Renovaciones y próximas facturas', group: 'Finanzas',
  surfaces: [
    { path: '/admin/renovaciones', kind: 'page', actions: ['V'],
      menu: [{ id: 'renovaciones:principal', label: 'Renovaciones y próximas facturas', icon: 'calendarDays', appearances: [{ presentation: 'agrupado', order: 20 }, { presentation: 'historico', order: 20, parent: 'container:finanzas' }] }] },
    { path: '/api/admin/renovaciones', kind: 'api', actions: ['V'], request: { requiredActions: { GET: ['V'], HEAD: ['V'] } } },
  ],
}]
