/** Render hint only. Never read as authentication, permission or finance data. */
export const ADMIN_RENDER_SURFACE_HEADER = 'x-io-admin-render-surface'
export const CONCILIAR_READY_SURFACE = 'conciliar-ready'
export const RENTABILIDAD_LOADING_SURFACE = 'rentabilidad-loading'
export function adminRenderSurface(pathname: string, conciliarEnabled: boolean): string {
  if (pathname === '/admin/rentabilidad') return RENTABILIDAD_LOADING_SURFACE
  return conciliarEnabled && pathname === '/admin/finanzas/conciliar' ? CONCILIAR_READY_SURFACE : 'default'
}
