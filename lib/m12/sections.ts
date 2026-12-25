import type { Area4Section } from '@/lib/area4/section-registry'

/** Registro aditivo. Los permisos vivos y las ACL de cada bloque siguen siendo obligatorios. */
export const M12_SECTIONS: readonly Area4Section[] = [{
  key: 'm12-ficha-cliente',
  areaCode: 'admin.clientes.ficha',
  group: 'Clientes y contratos',
  label: 'Ficha completa del cliente',
  usersRowKey: 'm12-ficha-cliente',
  usersRow: { key: 'm12-ficha-cliente', label: 'Ficha completa del cliente', order: 912 },
  usersCodeOrder: 0,
  surfaces: [
    { path: '/admin/clientes/[id]/ficha', kind: 'page', actions: ['V', 'X'], availability: { stagingOnly: true } },
    { path: '/api/admin/clientes/[id]/ficha', kind: 'api', actions: ['V'], availability: { stagingOnly: true },
      request: { requiredActions: { GET: ['V'], HEAD: ['V'] } } },
  ],
}]
