export const TECHNICAL = '/admin/clientes/ggcc/draxton';
export const screens = [
  { key: 'dashboard', path: '/admin', ready: '.area4-dashboard, [data-admin-shell] #io-admin-content h1' },
  { key: 'actuar-como', path: '/admin/actuar-como', ready: '#io-admin-content h1' },
  { key: 'crm', path: '/admin/crm', ready: '#io-admin-content h1, #io-admin-content h2' },
  { key: 'facturacion', path: '/admin/facturacion', ready: '#io-admin-content h1, #io-admin-content h2' },
  { key: 'tesoreria', path: '/admin/finanzas/tesoreria', ready: '#io-admin-content h1' },
  { key: 'renovaciones', path: '/admin/renovaciones', ready: '.m5-panel h1' },
  { key: 'estado-panel', path: '/admin/estado-panel', ready: '#io-admin-content h1' },
  { key: 'draxton-actualizaciones', path: `${TECHNICAL}/actualizaciones`, ready: '#io-admin-content h1' },
  { key: 'draxton-guardias', path: `${TECHNICAL}/contrato-guardias`, ready: '#io-admin-content h1' },
  { key: 'draxton-organigrama', path: `${TECHNICAL}/organigrama`, ready: '#io-admin-content h1' },
  { key: 'draxton-personal', path: `${TECHNICAL}/personal`, ready: '#io-admin-content h1' },
  { key: 'draxton-finanzas', path: `${TECHNICAL}/finanzas`, ready: '#io-admin-content h1' },
  { key: 'mis-nominas', path: '/empleado/nominas', ready: 'h1' },
  { key: 'rentabilidad', path: '/admin/rentabilidad', ready: '#io-admin-content h1' },
] as const;
export type Screen = typeof screens[number];
export const technicalKeys = ['draxton-actualizaciones', 'draxton-guardias', 'draxton-organigrama', 'draxton-personal', 'mis-nominas'];
export function allowedScreen(role: string, key: string) {
  if (role === 'superadmin') return true;
  if (role === 'contabilidad') return ['dashboard', 'facturacion', 'tesoreria', 'mis-nominas'].includes(key);
  return technicalKeys.includes(key);
}
export const sensitiveMenuPaths = [
  '/admin/empleados/nominas', '/admin/gastos-nominas', '/admin/empleados/escenarios-salariales',
  '/admin/rentabilidad', '/admin/actuar-como', '/admin/estado-panel',
];
export const sensitiveData = /"(?:salario\w*|sueldo\w*|devengadoTotal|netoPercibir|ssEmpresa|costeSalarial|costeTotalEmpresa|margen\w*|margin\w*)"\s*:/i;
