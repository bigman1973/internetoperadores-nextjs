'use client'

import { usePathname } from 'next/navigation'
import { useRole } from './RoleContext'
import { area4RegisteredSurface, area4RegisteredSurfaceArea } from '@/lib/area4/section-registry'
import { isArea4OwnerOnlyArea } from '@/lib/area4/policy'
import { draxtonPageAllows, DRAXTON_PAGE_DENIED } from '@/lib/area4/draxton-page-contract'
import { useDraxtonPageScope } from './DraxtonPageScope'
import { safeLoginReturn } from '@/lib/area4/login-return'

/**
 * Mapeo de rutas planas a su padre lógico en el árbol de permisos.
 * Cuando una ruta del panel no está anidada bajo su padre en la URL,
 * este mapeo indica bajo qué código de área debe registrarse.
 */
const ROUTE_PARENT_MAP: Record<string, string> = {
  // Leads: las rutas /admin/leads-* son hijas de admin.leads
  'admin.leads_soluciones': 'admin.leads.soluciones',
  'admin.leads_mantenimiento': 'admin.leads.mantenimiento',
  'admin.leads_generales': 'admin.leads.generales',
  // Altas pendientes es hijo de admin
  'admin.altas_pendientes': 'admin.altas_pendientes',
  // Subida de precios
  'admin.subida_precios': 'admin.subida_precios',
  // Costes compartidos usa el mismo permiso que la analítica financiera.
  'admin.finanzas.costes_operadora': 'admin.finanzas.analitica_costes',
  'admin.finanzas.analitica_costes.costes_operadora': 'admin.finanzas.analitica_costes',
  // Cobertura bancaria es una consulta del área de importación de extractos.
  'admin.finanzas.estado_cuentas': 'admin.finanzas.importar',
}

/**
 * Mapea una ruta del panel admin a un código de área de permisos.
 * La conversión es automática: /admin/clientes/ggcc/draxton/contratos → admin.clientes.ggcc.draxton.contratos
 * Con corrección de rutas planas que deberían estar anidadas.
 */
export function pathToAreaCode(pathname: string): string {
  const registered = area4RegisteredSurfaceArea(pathname, 'page')
  if (registered) return registered
  // Una ficha no es un área: /contactos/[id] hereda de /contactos.
  // Evita crear un permiso distinto (y un POST) por cada registro visitado.
  const segments = pathname.replace(/^\/admin\/?/, '').split('/').filter(Boolean)
  const dynamicIndex = segments.findIndex((segment) =>
    /^\d+$/.test(segment) ||
    /^c[a-z0-9]{23,}$/i.test(segment) ||
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(segment)
  )
  const withoutAdmin = (dynamicIndex === -1 ? segments : segments.slice(0, dynamicIndex)).join('/')
  
  if (!withoutAdmin) return 'admin' // Dashboard principal
  
  const code = 'admin.' + withoutAdmin
    .split('/')
    .filter(Boolean)
    .map(segment => segment.replace(/-/g, '_'))
    .join('.')
  
  // Aplicar mapeo de corrección si existe
  if (ROUTE_PARENT_MAP[code]) {
    return ROUTE_PARENT_MAP[code]
  }
  
  return code
}

/**
 * Componente que protege las rutas del panel admin según permisos granulares.
 * 
 * Reglas:
 * - Víctor sin simulación: acceso total
 * - Gerente respeta también las revocaciones de su ACL
 * - Usuario con ACL explícita: solo accede a las áreas permitidas
 * - Compatibilidad legacy se evalúa, no concede todo por tener cero grants
 * - Mientras se verifican permisos: no muestra contenido
 */
export default function ProtectedRoute({ children, productionHomeEnabled = false, productionHomeItems, productionHomeName, homePath }: {
  children: React.ReactNode
  productionHomeEnabled?: boolean
  productionHomeItems?: readonly { name: string; href: string }[]
  productionHomeName?: string
  homePath?: string
}) {
  const pathname = usePathname()
  const draxtonRestricted = useDraxtonPageScope()
  const { 
    hasAccess,
    hasAreaAccess, 
    hasSurfaceAccess,
    isArea4Owner,
    isViewingAs, 
    permisosLoaded,
    permisosError,
    permissionsSnapshotPending = false,
  } = useRole()
  
  const areaCode = pathToAreaCode(pathname)
  const baselineHome = areaCode === 'admin' && area4RegisteredSurface(pathname, 'page')?.baseline
  const terminalHome = homePath && safeLoginReturn(homePath) === homePath && homePath.split('?')[0] !== pathname
    ? homePath : undefined
  
  // Una transición de foto también bloquea el retorno al owner antes de effects.
  // El owner inicial estable conserva el bypass histórico.
  if (permissionsSnapshotPending) return (
    <div className="flex items-center justify-center min-h-[40vh]">
      <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-orange-500"></div>
    </div>
  )

  // Víctor sin simulación: acceso total.
  if (isArea4Owner && !isViewingAs) {
    return <>{children}</>
  }

  // Usuarios, auditoría y actuación nunca se habilitan por rol ni por un grant visual.
  if (isArea4OwnerOnlyArea(areaCode)) return <AccessDenied homePath={terminalHome} />
  
  // The original baseline remains outside this production presentation. Server
  // HOME decides before Dashboard; this client component cannot rescue a reader.
  if (baselineHome && !productionHomeEnabled && !draxtonRestricted) {
    return <>{children}</>
  }

  // A terminal failure is neither a grant nor a pending load.
  if (permisosError) return <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">
    <p>{permisosError}</p>
    <button type="button" className="mt-2 underline" onClick={() => window.location.reload()}>Volver a cargar</button>
  </div>

  // Si los permisos aún no se han cargado, mostrar loading
  if (!permisosLoaded) {
    return (
      <div className="flex items-center justify-center min-h-[40vh]">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-orange-500"></div>
      </div>
    )
  }

  if (baselineHome && productionHomeEnabled && (draxtonRestricted || !hasAreaAccess('admin', 'lectura'))) {
    const items = (productionHomeItems || []).filter(item => {
      if (item.href.split('?')[0] === '/admin' || safeLoginReturn(item.href) !== item.href
        || draxtonRestricted && !draxtonPageAllows(item.href)) return false
      const match = area4RegisteredSurface(item.href.split('?')[0], 'page')
      return Boolean(match && hasAccess(match.section.key) && hasSurfaceAccess(item.href)
        && hasAreaAccess(match.section.areaCode, 'lectura'))
    })
    return <ProductionHome name={productionHomeName} items={items} />
  }

  if (draxtonRestricted && !draxtonPageAllows(pathname)) return <AccessDenied message={DRAXTON_PAGE_DENIED} homePath={terminalHome} />
  
  if (!hasSurfaceAccess(pathname) || !hasAreaAccess(areaCode, 'lectura')) return <AccessDenied message={draxtonRestricted ? DRAXTON_PAGE_DENIED : undefined} homePath={terminalHome} />
  return <>{children}</>
}

export function ProductionHome({ name, items }: { name?: string; items: readonly { name: string; href: string }[] }) {
  return <section className="mx-auto max-w-3xl rounded-xl border border-gray-200 bg-white p-4 text-gray-900 sm:p-6">
    <h1 className="text-2xl font-semibold">{name ? `Hola, ${name}.` : 'Tus apartados'}</h1>
    <p className="mb-5 mt-2">Tus apartados:</p>
    {items.length ? <nav aria-label="Tus apartados" className="grid gap-3 sm:grid-cols-2">
      {items.map(item => <a key={item.href} href={item.href} className="flex min-h-11 items-center rounded-lg border border-orange-500 px-4 py-3 text-orange-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 focus-visible:ring-offset-2">{item.name}</a>)}
    </nav> : <p>No tienes apartados disponibles con tus permisos actuales. Contacta con un administrador.</p>}
  </section>
}

function AccessDenied({ message, homePath }: { message?: string; homePath?: string } = {}) {
  return (
    <div className="flex flex-col items-center justify-center min-h-[60vh] text-center">
      <div className="w-16 h-16 rounded-full bg-red-100 flex items-center justify-center mb-4">
        <svg className="w-8 h-8 text-red-600" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" />
        </svg>
      </div>
      <h2 className="text-xl font-semibold text-gray-900 mb-2">{message || 'Acceso denegado'}</h2>
      <p className="text-gray-500 max-w-md">
        No tienes permisos para acceder a esta sección. 
        Contacta con un administrador si necesitas acceso.
      </p>
      {homePath && <a href={homePath} className="mt-5 inline-flex min-h-11 items-center justify-center rounded-lg bg-orange-500 px-4 py-3 font-medium text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 focus-visible:ring-offset-2">Ir a mis apartados</a>}
    </div>
  )
}
