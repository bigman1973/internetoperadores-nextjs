import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { DocumentTextIcon } from '@heroicons/react/24/outline'
import * as Auth from 'next-auth/react'
import { SessionProvider } from 'next-auth/react'
import type { Session } from 'next-auth'
import { AppRouterContext, type AppRouterInstance } from 'next/dist/shared/lib/app-router-context.shared-runtime'
import { PathnameContext, SearchParamsContext, PathParamsContext } from 'next/dist/shared/lib/hooks-client-context.shared-runtime'
import ts from 'typescript'
import type { Prisma } from '@prisma/client'
import * as Scope from '../components/admin/DraxtonPageScope'
import * as Roles from '../components/admin/RoleContext'
import * as Guardias from '../components/admin/DraxtonGuardiasOperational'
import { AREA4_ACTIONS, area4RegisteredSurface } from '../lib/area4/section-registry'
import type { Area4SurfacePermissionSeed } from '../lib/area4/surface-access-contract'
import DraxtonActualizacionesOperational from '../components/admin/DraxtonActualizacionesOperational'
import DraxtonPersonalPage from '../app/admin/clientes/ggcc/draxton/personal/page'
import OrganigramaDraxtonPage from '../app/admin/clientes/ggcc/draxton/organigrama/page'
import EmpleadoPage from '../app/empleado/page'
import InteractiveAdminSidebarMenu from '../components/admin/lazy/InteractiveAdminSidebarMenu'
import EmpleadoSidebar from '../components/empleado/EmpleadoSidebar'
import {
  DRAXTON_PAGE_ACL_ROWS, DRAXTON_PAGE_GRANTS, DRAXTON_PAGE_PROFILE,
  DRAXTON_PAGE_SURFACES, DRAXTON_OWN_PAGES, draxtonExactAcl,
} from '../lib/area4/draxton-page-contract'
import {
  DRAXTON_PAGE_APPROVED_TARGET_NAMES, DraxtonPageApplicationError,
  readDraxtonPageApplicationState, buildDraxtonPagePreview, applyDraxtonPagePermissions,
  draxtonPageApplicationDigest,
  type DraxtonPageApplicationState, type DraxtonPageApplicationDatabase,
  type DraxtonPageApplicationInput, type DraxtonPageApplicationGrant,
} from '../lib/area4/draxton-page-apply'
import { DRAXTON_PAGE_AUDIT_ORIGIN } from '../lib/area4/draxton-page-server'

// All records and sessions below are synthetic, never copied from a private database.
// SSR / injected display state is not browser, mobile, live session or API acceptance.
const requireLocal = createRequire(import.meta.url)
const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const clone = <T,>(value: T): T => structuredClone(value)
const closed = { lectura: false, escritura: false, confirmar: false, exportar: false }
const syntheticGrants = () => [
  ...DRAXTON_PAGE_GRANTS.map(grant => ({ ...grant, confirmar: false, exportar: false })),
  ...Array.from({ length: 116 }, (_, i) => ({ codigo: `synthetic.denied.${String(i).padStart(3, '0')}`, ...closed })),
]
const expectedPages = [...DRAXTON_PAGE_SURFACES, ...DRAXTON_OWN_PAGES].map(page => page.path).sort()
const id = '00000000-0000-4000-8000-000000000001'
const iso = '2026-12-21T09:00:00.000Z'
const session: Session = { expires: '2099-01-01T00:00:00.000Z', user: {
  id: '5', name: 'Cuenta de prueba', email: '', role: 'VISOR', roles: ['VISOR'], userType: 'admin',
} }
const throwingRouter = (): never => { throw new Error('No navigation is executed by synthetic SSR') }
// Installed Next 16 App Router context: six documented methods, no fabricated router claims.
const router: AppRouterInstance = {
  back: throwingRouter, forward: throwingRouter, refresh: throwingRouter,
  push: throwingRouter, replace: throwingRouter, prefetch: throwingRouter,
}
type RenderOptions = { acting?: boolean; restricted?: boolean; verifiedDraxtonSeed?: boolean }
// Explicit presentation consent for exactly the approved leaves. Registry metadata
// supplies the real descriptor; it never creates a grant or a role fallback.
function syntheticSurfacePermissions(grants: ReturnType<typeof syntheticGrants>): Area4SurfacePermissionSeed[] {
  const leaves = [
    ...DRAXTON_PAGE_SURFACES.map(page => ({ path: page.path, code: page.code })),
    { path: DRAXTON_OWN_PAGES[0].path, code: 'empleado.portal' },
    { path: DRAXTON_OWN_PAGES[1].path, code: 'empleado.peticiones' },
    { path: DRAXTON_OWN_PAGES[2].path, code: 'empleado.portal' },
  ]
  return leaves.map(({ path, code }) => {
    const match = area4RegisteredSurface(path, 'page')
    const grant = grants.find(permission => permission.codigo === code)
    assert.ok(match, `Approved SSR leaf must be registered: ${path}`)
    assert.equal(match.surface.path, path)
    assert.equal(match.section.areaCode, code)
    assert.ok(grant?.lectura, `Approved SSR leaf must have explicit V: ${path}`)
    const actions = AREA4_ACTIONS.filter(action => match.surface.actions?.includes(action.letter)
      && grant[action.capability] === true).map(action => action.letter).join('')
    assert.ok(actions.includes('V'))
    return { id: match.id, descriptor: match.descriptor, actions }
  })
}
function Providers({ children, acting = false, restricted = true, verifiedDraxtonSeed = false }: { children: React.ReactNode } & RenderOptions) {
  const permissions = syntheticGrants()
  if (verifiedDraxtonSeed) {
    // This opts into a coherent, synthetic same-response display seed, not auth.
    // The real layout performs its live scope/ACL check separately.
    assert.equal(restricted, true)
    assert.equal(session.user?.id, '5')
    assert.equal(session.user?.role, 'VISOR')
    assert.deepEqual(session.user?.roles, ['VISOR'])
    assert.equal(session.user?.userType, 'admin')
    assert.equal(draxtonExactAcl(permissions), true)
  }
  return <AppRouterContext.Provider value={router}>
    <PathnameContext.Provider value={DRAXTON_PAGE_SURFACES[0].path}>
      <SearchParamsContext.Provider value={new URLSearchParams()}>
        <PathParamsContext.Provider value={{}}>
          <SessionProvider session={session} refetchInterval={0} refetchOnWindowFocus={false}>
            <Scope.DraxtonPageScopeProvider restricted={restricted}>
              <Roles.RoleProvider userRole="VISOR" userRoles={['VISOR']} isArea4Owner={false} userId={5}
                initialPermissions={permissions} initialPermissionsLoaded permissionsAdopted
                initialSurfacePermissions={verifiedDraxtonSeed ? syntheticSurfacePermissions(permissions) : undefined}
                initialActingSeedVerified={verifiedDraxtonSeed && restricted && acting}
                actingUser={acting ? { id: 5, nombre: 'Cuenta de prueba', email: '', rol: 'VISOR', roles: ['VISOR'] } : undefined}>
                {children}
              </Roles.RoleProvider>
            </Scope.DraxtonPageScopeProvider>
          </SessionProvider>
        </PathParamsContext.Provider>
      </SearchParamsContext.Provider>
    </PathnameContext.Provider>
  </AppRouterContext.Provider>
}
const render = (element: React.ReactNode, options: RenderOptions = {}) =>
  renderToStaticMarkup(<Providers {...options}>{element}</Providers>)
const hrefs = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map(match => match[1].replaceAll('&amp;', '&')).sort()
function withoutExactOwnPayrollMenuLink(html: string): string {
  // Only this full, exact own-menu anchor is exempt; no prefixes or nested routes.
  const exactOwnLink = /<a\b[^>]*\bhref="\/empleado\/nominas"[^>]*>[\s\S]*?<\/a>/g
  const links = [...html.matchAll(exactOwnLink)]
  assert.equal(links.length, 1)
  assert.equal(links[0][0].replace(/<[^>]*>/g, '').trim(), 'Mis nóminas')
  return html.replace(exactOwnLink, '')
}
const forbiddenDisplay = /€|EUR|coste|importe|tarifa|nómina|salario|saldo|horas (?:facturables|equiv)|imputaciones/i
const economicLinks = /href="[^\"]*(?:\/finanzas|\/nominas|\/imputaciones|\/facturacion)/
const guardiasDisplay = {
  config: { id, contratoId: id }, tecnicos: [{ id, nombre: 'Cuenta de prueba' }],
  asignaciones: [{ id, tecnicoId: id, semanaInicio: iso, semanaFin: iso, notas: 'Cobertura sintética', tecnico: { id, nombre: 'Cuenta de prueba' } }],
  incidencias: [],
}
const actualizacionesDisplay = {
  planificaciones: [{ id, titulo: 'Plan sintético', descripcion: 'Prueba', prioridad: 'normal', estado: 'pendiente', fechaPropuesta: iso,
    servidoresAfectados: null, plantasAfectadas: null, solicitadoPor: null, notas: null }],
  ejecuciones: [{ id, planificacionId: id, fecha: iso, tecnicoNombre: 'Cuenta de prueba', descripcion: 'Prueba', tipo: 'remoto', plantasAfectadas: null }],
}
const personalDisplay = [{ id, contratoDraxtonId: id, empleadoId: id, porcentajeDedicacion: 25, nivelTecnico: 2, activo: true,
  empleado: { id, nombreCompleto: 'Cuenta de prueba', categoria: 'Prueba', departamento: 'Prueba', estado: 'ACTIVO' },
  contrato: { id, titulo: 'Contrato sintético', tipo: 'Prueba', modalidadContrato: 'horas' },
  rol: 'Prueba', funciones: null, fechaInicio: iso, fechaFin: null, notas: null }]
const orgDisplay = [{ id, nombre: 'Cuenta de prueba', rol: 'Prueba', tipoEntidad: 'interno', empresa: null,
  ubicacion: 'Prueba', departamento: null, esColaborador: false, especialidad: null, reportaAId: null, orden: 1 }]

// ReadonlyOrganigrama's first state is the presentation tree, NOT the DTO nodes.
// For this one-root/no-child/no-collaborator fixture this is exactly the shape
// returned by buildOrganigramaConsulta; the legacy first state remains orgDisplay.
const orgReadonlyDisplay = {
  raices: orgDisplay,
  hijos: new Map<string, typeof orgDisplay>(),
  colaboradores: [] as Array<{ empresa: string; nodos: typeof orgDisplay }>,
}

/** Component-local state injection for loaded display branches only. Real React hooks,
 * Scope/Role/Session providers and installed Next Link are retained; effects never run.
 * This does NOT emulate a response, authenticate an identity or invoke a handler.
 */
function displayComponent(path: string, data: unknown, tab?: string): React.ComponentType {
  let slot = 0
  const exports: Record<string, any> = {}
  const hookReact = { ...React, useState: (initial: unknown) => {
    const index = slot++
    const seed = index === 0 ? data : index === 1 ? false : tab && initial === 'planificaciones' ? tab : initial
    return React.useState(seed)
  } }
  const code = ts.transpileModule(source(path), { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
  } }).outputText
  runInNewContext(code, { exports, require: (name: string) => {
    if (name === 'react') return hookReact
    if (name === 'next-auth/react') return Auth
    if (name === '@/components/admin/RoleContext') return Roles
    if (name === '@/components/admin/DraxtonPageScope') return Scope
    if (name === '@/components/admin/DraxtonGuardiasOperational') return Guardias
    if (['react/jsx-runtime', 'next/link', '@heroicons/react/24/outline'].includes(name)) return requireLocal(name)
    throw new Error('Unexpected display dependency')
  } })
  const Component = exports.default as React.ComponentType
  return function SyntheticDisplay() { slot = 0; return <Component /> }
}

test('SSR01 · componentes reales, providers reales, efectos no ejecutados y cero fetch', t => {
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => { calls++; throw new Error('SSR must not fetch') })
  for (const element of [<Guardias.default key="g" />, <DraxtonActualizacionesOperational key="a" />, <DraxtonPersonalPage key="p" />, <OrganigramaDraxtonPage key="o" />]) {
    const html = render(element, { acting: true })
    assert.doesNotMatch(html, economicLinks)
    assert.doesNotMatch(html, forbiddenDisplay)
  }
  assert.equal(calls, 0, 'SSR no ejecuta useEffect; no demuestra GET nativo')
})

test('SSR02 · estados cargados sintéticos: Guardias/Actualizaciones sin economía y botones de mutación deshabilitados bajo acting', t => {
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => { calls++; throw new Error('display must not fetch') })
  const cases: Array<[string, unknown, string | undefined]> = [
    ['components/admin/DraxtonGuardiasOperational.tsx', guardiasDisplay, undefined],
    ['components/admin/DraxtonActualizacionesOperational.tsx', actualizacionesDisplay, undefined],
    ['components/admin/DraxtonActualizacionesOperational.tsx', actualizacionesDisplay, 'actuaciones'],
  ]
  for (const [path, data, tab] of cases) {
    const Component = displayComponent(path, data, tab)
    const acting = render(<Component />, { acting: true })
    const nativeDisplay = render(<Component />)
    assert.match(acting, /Solo puedes consultar/)
    assert.doesNotMatch(acting, forbiddenDisplay)
    assert.doesNotMatch(acting, economicLinks)
    const mutationButtons = [...acting.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)]
      .filter(match => /Asignar semana|Editar asignación|Nueva planificación|Editar planificación|Editar datos de la actuación/.test(match[2]))
    assert.ok(mutationButtons.length > 0)
    mutationButtons.forEach(match => assert.match(match[1], /disabled=""/))
    assert.ok([...nativeDisplay.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)]
      .some(match => /Asignar semana|Nueva planificación|Editar datos de la actuación/.test(match[2]) && !/disabled=""/.test(match[1])), 'sin acting el estado sintético no queda siempre disabled')
  }
  assert.equal(calls, 0)
})

test('SSR03 · wrappers actuales Personal/Organigrama de consulta sin CRUD/impresión ni enlaces financieros', t => {
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => { calls++; throw new Error('display must not fetch') })
  for (const [path, data] of [
    ['app/admin/clientes/ggcc/draxton/personal/page.tsx', personalDisplay],
    ['app/admin/clientes/ggcc/draxton/organigrama/page.tsx', orgReadonlyDisplay],
  ] as const) {
    const Component = displayComponent(path, data)
    const html = render(<Component />)
    assert.match(html, /de consulta/)
    assert.doesNotMatch(html, economicLinks)
    assert.doesNotMatch(html, forbiddenDisplay)
    assert.doesNotMatch(html, /<button\b[^>]*>[\s\S]*?(?:Imprimir|Añadir persona|Guardar|Eliminar|Editar)[\s\S]*?<\/button>/)
    assert.doesNotMatch(html, /<form\b/)
  }
  const legacy = displayComponent('app/admin/clientes/ggcc/draxton/organigrama/page.tsx', orgDisplay)
  assert.match(render(React.createElement(legacy), { restricted: false }), /> Imprimir<\/button>/)
  assert.equal(calls, 0)
})

test('SSR04 · portal real limitado sólo ocho destinos propios/Draxton, sin hermanos ni avisos y cero llamadas', t => {
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => { calls++; throw new Error('limited portal must not fetch') })
  const html = render(<EmpleadoPage />)
  assert.equal(expectedPages.length, 8)
  assert.deepEqual(hrefs(html), expectedPages)
  const nonOwnPayroll = withoutExactOwnPayrollMenuLink(html)
  assert.doesNotMatch(nonOwnPayroll, /Avisos|Proyectos|Imputaciones|Nóminas|Censos|CRM|0,00|0\.00|€|Cargando avisos/i)
  assert.doesNotMatch(nonOwnPayroll, economicLinks)
  assert.equal(calls, 0)
  // A display seed controls presentation only; server tests separately bind identity and ACL.
  assert.match(source('components/admin/DraxtonPageScope.tsx'), /Every route\/API resolves the live marker and ACL again/)
})

test('SSR05 · menú interactivo real colapsado: grupos autorizados y marca permitida; Scope false conserva otros perfiles', t => {
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => { calls++; throw new Error('menu SSR must not fetch') })
  const menu = <InteractiveAdminSidebarMenu user={{ name: 'Cuenta de prueba', email: '', role: 'VISOR' }} financeEnvironment="staging" conciliarEnabled menuPresentation="ordenado" />
  const html = render(menu, { verifiedDraxtonSeed: true })
  assert.deepEqual(hrefs(html), [DRAXTON_PAGE_SURFACES[0].path], 'los grupos empiezan colapsados, no hay prueba de ocho links visibles aquí')
  assert.match(html, /Clientes/)
  assert.match(html, /Mi espacio/)
  assert.doesNotMatch(html, /Dinero|Herramientas|Dashboard|href="\/admin"|href="\/admin\/crm"/)
  assert.doesNotMatch(html, economicLinks)
  const actingHtml = render(menu, { acting: true, verifiedDraxtonSeed: true })
  assert.deepEqual(hrefs(actingHtml), [DRAXTON_PAGE_SURFACES[0].path])
  assert.match(actingHtml, /Mi espacio/)
  const other = render(<InteractiveAdminSidebarMenu user={{ name: 'Cuenta de prueba', email: '', role: 'VISOR' }} financeEnvironment="production" menuPresentation="agrupado" />, { restricted: false })
  assert.ok(hrefs(other).includes('/admin'), 'Scope false no sustituye la marca original')
  assert.equal(calls, 0)
})

test('SSR06 · menú de empleado limitado: ocho hojas exactas, sin padres ni hermanos y página activa', t => {
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => { calls++; throw new Error('limited employee menu must not fetch') })
  const menu = <EmpleadoSidebar canAccessAdmin={false} user={{ name: 'Cuenta de prueba', email: '', role: 'VISOR' }} />
  const html = render(menu)
  assert.deepEqual(hrefs(html), expectedPages)
  const nonOwnPayroll = withoutExactOwnPayrollMenuLink(html)
  assert.doesNotMatch(nonOwnPayroll, economicLinks)
  assert.doesNotMatch(nonOwnPayroll, /href="(?:\/admin|\/admin\/clientes|\/admin\/clientes\/ggcc\/draxton)"|Revisar gastos|Avisos|Nóminas|Imputaciones/)
  const activePath = DRAXTON_PAGE_SURFACES[1].path
  const activeHtml = render(<PathnameContext.Provider value={activePath}>{menu}</PathnameContext.Provider>)
  const activeLink = [...activeHtml.matchAll(/<a\b[^>]*>/g)].map(match => match[0]).find(tag => tag.includes(`href="${activePath}"`))
  assert.ok(activeLink)
  assert.match(activeLink, /aria-current="page"/)
  const payrollHtml = render(<PathnameContext.Provider value="/empleado/nominas">{menu}</PathnameContext.Provider>)
  const payrollLink = [...payrollHtml.matchAll(/<a\b[^>]*>[\s\S]*?<\/a>/g)]
    .map(match => match[0]).find(tag => /\bhref="\/empleado\/nominas"/.test(tag))
  assert.ok(payrollLink)
  assert.match(payrollLink, /^<a\b[^>]*\baria-current="page"/)
  assert.ok(payrollLink.includes(renderToStaticMarkup(<DocumentTextIcon className="h-5 w-5 text-orange-600" />)), 'la cuarta hoja propia conserva su icono DocumentText activo')
  assert.equal(withoutExactOwnPayrollMenuLink(payrollHtml).includes('aria-current="page"'), false)
  assert.equal(calls, 0)
})

// Native engine tests: in-memory adapter, no PrismaClient instance and no SQL connection.
// Exact target names below are engine configuration references, not database copies or output.
type StoredTarget = DraxtonPageApplicationState['targets'][number] & { password: string }
type StoredAudit = { id: string; actorId: number; objetivoUsuarioId: number; operacion: string; origen: string; antes: any; despues: any }
type Fixture = { owner: DraxtonPageApplicationState['owner']; targets: StoredTarget[]; areas: DraxtonPageApplicationState['areas']; audits: StoredAudit[] }
const fakeEnv: Record<string, string | undefined> = {
  FINANCE_STAGING_SANDBOX: '1', VERCEL_ENV: 'preview', AREA4_STAGING_USER_APPLY: '1', AREA4_OWNER_USER_ID: '3',
  DATABASE_URL: 'postgresql://io_staging_finanzas:FAKE-NOT-A-CREDENTIAL@yamanote.proxy.rlwy.net:34880/io_staging_finanzas?sslmode=require',
}
const sha = 'a'.repeat(40) // Synthetic operator attestation, not a claimed deployed SHA.
function fixture(): Fixture {
  const priorSiblings = ['informes', 'kpis', 'proyectos', 'seguimiento']
  const areas = [
    ...DRAXTON_PAGE_GRANTS.map(g => g.codigo),
    ...Array.from({ length: 116 }, (_, i) => i < 4 ? `synthetic.denied.${priorSiblings[i]}` : `synthetic.denied.${String(i).padStart(3, '0')}`),
  ].map((codigo, i) => ({ id: `synthetic-area-${String(i).padStart(3, '0')}`, codigo, activo: true }))
  return { owner: { id: 3, activo: true, rol: 'SUPER_ADMIN' }, areas, audits: [], targets: [5, 7].map(targetId => ({
    id: targetId, nombre: DRAXTON_PAGE_APPROVED_TARGET_NAMES[targetId], activo: true, rol: 'VISOR', roles: ['VISOR'],
    password: 'SYNTHETIC-UNUSABLE', perfilAsignado: null, permisosArea4Vivos: true, latestAudit: null,
    // Ten synthetic prior reads: four DTO pages + four simulated siblings + portal/peticiones.
    grants: areas.map((area, i) => ({ areaId: area.id, codigo: area.codigo, lectura: i < 10, escritura: i < 10, confirmar: false, exportar: false })),
  })) }
}
type Counts = { users: number; acl: number; audits: number }
const zeroCounts = (): Counts => ({ users: 0, acl: 0, audits: 0 })
function memoryRig(initial = fixture(), options: { auditFailure?: number; identityInvalid?: boolean } = {}) {
  let state = clone(initial)
  const attempts = zeroCounts()
  const committed = zeroCounts()
  let transactions = 0
  let metadataReads = 0
  const adapter = (draft: Fixture) => ({
    $queryRaw: async (query: Prisma.Sql) => {
      metadataReads++
      assert.match(query.sql, /^SELECT current_database\(\)[\s\S]*LIMIT 1$/)
      assert.equal(query.values.length, 0)
      // Return metadata, not SQL results from any real service.
      return [{ db: options.identityInvalid ? 'synthetic_wrong_db' : 'io_staging_finanzas', usr: 'io_staging_finanzas', replication: 'origin', port: 5432 }]
    },
    usuarioAdmin: {
      findUnique: async (args: any) => {
        assert.deepEqual(args, { where: { id: 3 }, select: { id: true, activo: true, rol: true } })
        return clone(draft.owner)
      },
      findMany: async (args: any) => {
        assert.deepEqual(args.where, { id: { in: [5, 7] } }); assert.equal(args.take, 2)
        assert.deepEqual(args.orderBy, { id: 'asc' })
        assert.deepEqual(Object.keys(args.select).sort(), ['id', 'nombre', 'activo', 'rol', 'roles', 'perfilAsignado', 'permisosArea4Vivos', 'permisos'].sort())
        assert.equal(args.select.permisos.take, 123)
        assert.deepEqual(args.select.permisos.select, { areaId: true, lectura: true, escritura: true, confirmar: true, exportar: true, area: { select: { codigo: true } } })
        return draft.targets.map(target => ({ id: target.id, nombre: target.nombre, activo: target.activo, rol: target.rol, roles: [...target.roles],
          perfilAsignado: target.perfilAsignado, permisosArea4Vivos: target.permisosArea4Vivos,
          permisos: target.grants.map(g => ({ areaId: g.areaId, lectura: g.lectura, escritura: g.escritura, confirmar: g.confirmar, exportar: g.exportar, area: { codigo: g.codigo } })),
        }))
      },
      update: async (args: any) => {
        assert.ok([5, 7].includes(args.where.id))
        assert.deepEqual(args.data, { perfilAsignado: DRAXTON_PAGE_PROFILE, permisosArea4Vivos: true })
        assert.deepEqual(args.select, { id: true })
        attempts.users++; Object.assign(draft.targets.find(target => target.id === args.where.id)!, args.data)
        return { id: args.where.id }
      },
    },
    permisoArea: { findMany: async (args: any) => {
      assert.deepEqual(args, { take: 123, orderBy: { codigo: 'asc' }, select: { id: true, codigo: true, activo: true } })
      return clone(draft.areas)
    } },
    permisoUsuario: {
      updateMany: async (args: any) => {
        assert.ok([5, 7].includes(args.where.usuarioId)); assert.deepEqual(args.data, closed)
        const target = draft.targets.find(row => row.id === args.where.usuarioId)!
        target.grants.forEach(grant => Object.assign(grant, args.data)); attempts.acl += target.grants.length
        return { count: target.grants.length }
      },
      update: async (args: any) => {
        const key = args.where.usuarioId_areaId
        assert.ok([5, 7].includes(key.usuarioId)); assert.deepEqual(args.select, { areaId: true })
        assert.deepEqual(Object.keys(args.data).sort(), ['lectura', 'escritura', 'confirmar', 'exportar'].sort())
        const target = draft.targets.find(row => row.id === key.usuarioId)!
        const grant = target.grants.find(row => row.areaId === key.areaId)!
        assert.equal(DRAXTON_PAGE_GRANTS.some(row => row.codigo === grant.codigo), true)
        Object.assign(grant, args.data); attempts.acl++
        return { areaId: key.areaId }
      },
    },
    auditoriaPermisosArea4: {
      findFirst: async (args: any) => {
        assert.ok([5, 7].includes(args.where.objetivoUsuarioId))
        assert.equal(args.where.operacion, 'PERMISO_CAMBIO'); assert.equal(args.where.origen, DRAXTON_PAGE_AUDIT_ORIGIN)
        assert.deepEqual(args.select, { id: true, actorId: true, despues: true })
        const row = [...draft.audits].reverse().find(event => event.objetivoUsuarioId === args.where.objetivoUsuarioId)
        return row ? { id: row.id, actorId: row.actorId, despues: clone(row.despues) } : null
      },
      create: async (args: any) => {
        const data = args.data
        assert.equal(data.actorId, 3); assert.ok([5, 7].includes(data.objetivoUsuarioId))
        assert.equal(data.operacion, 'PERMISO_CAMBIO'); assert.equal(data.origen, DRAXTON_PAGE_AUDIT_ORIGIN)
        assert.equal(data.antes.usuarioId, data.objetivoUsuarioId); assert.equal(data.despues.usuarioId, data.objetivoUsuarioId)
        assert.equal(data.antes.grants.length, 122); assert.equal(data.despues.grants.length, 122)
        assert.equal(data.despues.perfilAsignado, DRAXTON_PAGE_PROFILE)
        assert.match(data.despues.revision, /^[a-f0-9]{64}$/)
        assert.equal('nombre' in data.despues || 'email' in data.despues || 'password' in data.despues, false)
        attempts.audits++
        if (data.objetivoUsuarioId === options.auditFailure) throw new Error('SYNTHETIC_AUDIT_FAILURE')
        const event: StoredAudit = { ...clone(data), id: `synthetic-audit-${draft.audits.length + 1}` }
        draft.audits.push(event)
        return { id: event.id }
      },
    },
  })
  const database = { $transaction: async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>, opts: any) => {
    transactions++
    assert.deepEqual(opts, { isolationLevel: 'Serializable', maxWait: 5000, timeout: 30000 })
    const draft = clone(state)
    const before = { ...attempts }
    // Assign only on success: throwing audit/validation rolls the entire two-target draft back.
    const result = await fn(adapter(draft) as unknown as Prisma.TransactionClient)
    state = draft
    for (const key of ['users', 'acl', 'audits'] as const) committed[key] += attempts[key] - before[key]
    return result
  } } as unknown as DraxtonPageApplicationDatabase
  return { database, attempts, committed,
    snapshot: () => clone(state),
    fingerprint: () => draxtonPageApplicationDigest(state),
    transactionCount: () => transactions, metadataCount: () => metadataReads,
    read: () => readDraxtonPageApplicationState(adapter(state) as unknown as Prisma.TransactionClient),
    drift: (change: (value: Fixture) => void) => change(state),
  }
}
const confirmed = async (rig: ReturnType<typeof memoryRig>): Promise<DraxtonPageApplicationInput> => ({
  actorId: 3, confirmedRevision: buildDraxtonPagePreview(await rig.read()).revision, deployedSha: sha,
})
const rejectCode = (code: string) => (error: unknown) => error instanceof DraxtonPageApplicationError && error.code === code
const noWrites = (rig: ReturnType<typeof memoryRig>) => {
  assert.deepEqual(rig.attempts, zeroCounts()); assert.deepEqual(rig.committed, zeroCounts())
}

test('APPLY01 · lectura/preview offline exactos: owner 3, targets 5/7, catálogo 122 y revisión 64', async () => {
  const rig = memoryRig()
  const state = await rig.read()
  assert.equal(state.owner.id, 3)
  assert.deepEqual(state.targets.map(target => target.id), [5, 7])
  assert.equal(state.areas.length, 122)
  assert.deepEqual(state.targets.map(target => target.grants.filter(g => g.lectura).length), [10, 10])
  const preview = buildDraxtonPagePreview(state)
  assert.match(preview.revision, /^[a-f0-9]{64}$/)
  for (const row of preview.rows) {
    assert.deepEqual([row.vera.aclRows, row.vera.lectura, row.vera.escritura, row.vera.confirmar, row.vera.exportar, row.vera.visiblePages], [122, 6, 3, 0, 0, 7])
    assert.equal(row.vera.allOtherPagesDenied, true)
  }
  const permuted = clone(state)
  permuted.targets.reverse(); permuted.areas.reverse(); permuted.targets.forEach(target => { target.grants.reverse(); target.roles.reverse() })
  assert.equal(buildDraxtonPagePreview(permuted).revision, preview.revision)
  assert.equal(/grants|email|password|sourceRevision/.test(JSON.stringify(preview)), false, 'preview no expone fixture ACL ni credenciales')
  assert.equal(rig.transactionCount(), 0)
  noWrites(rig)
})

test('APPLY02 · una transacción, dos usuarios/dos auditorías, sólo seis positivos; roles/activo/password intactos e idempotencia sin escrituras', async () => {
  const rig = memoryRig()
  const input = await confirmed(rig)
  const immutable = rig.snapshot().targets.map(target => ({ id: target.id, activo: target.activo, rol: target.rol, roles: target.roles, password: target.password }))
  const receipt = await applyDraxtonPagePermissions(rig.database, input, fakeEnv)
  assert.equal(receipt.outcome, 'APPLIED')
  assert.deepEqual(receipt.userIds, [5, 7])
  assert.deepEqual(receipt.writes, { users: 2, aclRows: 2 * (DRAXTON_PAGE_ACL_ROWS + DRAXTON_PAGE_GRANTS.length), audits: 2 })
  assert.equal(rig.transactionCount(), 1)
  assert.equal(rig.metadataCount(), 1)
  const applied = rig.snapshot()
  assert.deepEqual(applied.targets.map(target => ({ id: target.id, activo: target.activo, rol: target.rol, roles: target.roles, password: target.password })), immutable)
  for (const target of applied.targets) {
    assert.equal(target.perfilAsignado, DRAXTON_PAGE_PROFILE); assert.equal(target.permisosArea4Vivos, true)
    assert.equal(draxtonExactAcl(target.grants), true)
    assert.deepEqual(target.grants.filter(grant => grant.lectura).map(grant => grant.codigo).sort(), DRAXTON_PAGE_GRANTS.map(grant => grant.codigo).sort())
    assert.deepEqual([target.grants.filter(g => g.escritura).length, target.grants.filter(g => g.confirmar).length, target.grants.filter(g => g.exportar).length], [3, 0, 0])
  }
  assert.equal(applied.audits.length, 2)
  assert.deepEqual(applied.audits.map(audit => audit.objetivoUsuarioId), [5, 7])
  const writes = { ...rig.attempts }
  const fingerprint = rig.fingerprint()
  const repeated = await applyDraxtonPagePermissions(rig.database, input, fakeEnv)
  assert.equal(repeated.outcome, 'IDEMPOTENT')
  assert.deepEqual(repeated.writes, { users: 0, aclRows: 0, audits: 0 })
  assert.deepEqual(rig.attempts, writes)
  assert.equal(rig.fingerprint(), fingerprint, 'comparación sanitizada, sin imprimir datos de configuración')
})

test('APPLY03 · fallo de auditoría del segundo target revierte ambos ACL/marcadores y todas las auditorías', async () => {
  const rig = memoryRig(fixture(), { auditFailure: 7 })
  const input = await confirmed(rig)
  const before = rig.fingerprint()
  await assert.rejects(applyDraxtonPagePermissions(rig.database, input, fakeEnv), rejectCode('DRAXTON_PAGE_APPLICATION_FAILED'))
  assert.equal(rig.fingerprint(), before)
  assert.equal(rig.snapshot().audits.length, 0)
  assert.deepEqual(rig.committed, zeroCounts())
  assert.equal(rig.attempts.users, 2, 'sólo efectos del adaptador en memoria, no DML real')
  assert.equal(rig.attempts.audits, 2)
  assert.equal(rig.transactionCount(), 1)
})

test('APPLY04 · revisión obsoleta, drift de rol y catálogo fallan antes de cualquier escritura', async () => {
  const mutations: Array<(state: Fixture) => void> = [
    state => { state.targets[0].rol = 'SYNTHETIC_CHANGED_ROLE' },
    state => { state.areas[10].activo = false },
    state => { state.targets[0].grants[10].lectura = true },
  ]
  for (const change of mutations) {
    const rig = memoryRig(); const input = await confirmed(rig); rig.drift(change)
    const before = rig.fingerprint()
    await assert.rejects(applyDraxtonPagePermissions(rig.database, input, fakeEnv), rejectCode('STALE_REVISION'))
    assert.equal(rig.fingerprint(), before); noWrites(rig)
  }
  const stale = memoryRig(); const input = await confirmed(stale)
  await assert.rejects(applyDraxtonPagePermissions(stale.database, { ...input, confirmedRevision: '0'.repeat(64) }, fakeEnv), rejectCode('STALE_REVISION'))
  noWrites(stale)
})

test('APPLY05 · identidades/owner/ACL/adopción inválidas y catálogo no exacto: fail closed, sin escrituras', async () => {
  const cases: Array<[(state: Fixture) => void, string]> = [
    [state => { state.owner.id = 4 }, 'LIVE_OWNER_REQUIRED'],
    [state => { state.owner.activo = false }, 'LIVE_OWNER_REQUIRED'],
    [state => { state.targets[0].id = 9 }, 'TARGET_IDENTITY_NOT_APPROVED'],
    [state => { state.targets[1].nombre = 'Cuenta de prueba' }, 'TARGET_IDENTITY_NOT_APPROVED'],
    [state => { state.targets[0].activo = false }, 'TARGET_INACTIVE'],
    [state => { state.targets.pop() }, 'CLOSED_TWO_TARGETS_REQUIRED'],
    [state => { state.areas.pop() }, 'EXACT_CATALOG_REQUIRED'],
    [state => { state.areas[0].activo = false }, 'ACTIVE_BASELINE_GRANTS_REQUIRED'],
    [state => { state.targets[0].grants.pop() }, 'EXACT_TARGET_ACL_REQUIRED'],
  ]
  for (const [change, code] of cases) {
    const rig = memoryRig(); const input = await confirmed(rig); rig.drift(change)
    const before = rig.fingerprint()
    await assert.rejects(applyDraxtonPagePermissions(rig.database, input, fakeEnv), rejectCode(code))
    assert.equal(rig.fingerprint(), before); noWrites(rig)
  }
  const conflicting = memoryRig()
  conflicting.drift(state => { state.targets[0].perfilAsignado = DRAXTON_PAGE_PROFILE })
  const conflictInput = await confirmed(conflicting)
  await assert.rejects(applyDraxtonPagePermissions(conflicting.database, conflictInput, fakeEnv), rejectCode('PERSONAL_PROFILE_STATE_CONFLICT'))
  noWrites(conflicting)
})

test('APPLY06 · actor/inputs/acting extra/Stage/DSN/SQL metadata inválidos no abren la operación', async () => {
  const rig = memoryRig(); const input = await confirmed(rig)
  for (const patch of [{ actorId: 5 }, { deployedSha: 'invalid' }, { confirmedRevision: 'invalid' }, { acting: true }]) {
    await assert.rejects(applyDraxtonPagePermissions(rig.database, { ...input, ...patch }, fakeEnv), rejectCode('EXPLICIT_APPLICATION_CONFIRMATION_REQUIRED'))
  }
  for (const patch of [{ VERCEL_ENV: 'production' }, { FINANCE_STAGING_SANDBOX: '0' }, { AREA4_STAGING_USER_APPLY: '0' },
    { AREA4_OWNER_USER_ID: '5' }, { DATABASE_URL: 'not-a-dsn' }, { IO_PRODUCTION_READ_ONLY: '1' }, { FINANCE_DEPLOYMENT_READ_ONLY: '1' }]) {
    await assert.rejects(applyDraxtonPagePermissions(rig.database, input, { ...fakeEnv, ...patch }), rejectCode('STAGING_APPLY_NOT_AUTHORIZED'))
  }
  for (const suffix of ['&schema=public', '&sslmode=require', '#synthetic']) {
    await assert.rejects(applyDraxtonPagePermissions(rig.database, input, { ...fakeEnv, DATABASE_URL: fakeEnv.DATABASE_URL + suffix }), rejectCode('STAGING_APPLY_NOT_AUTHORIZED'))
  }
  assert.equal(rig.transactionCount(), 0); noWrites(rig)
  const invalidIdentity = memoryRig(fixture(), { identityInvalid: true })
  const invalidInput = await confirmed(invalidIdentity)
  await assert.rejects(applyDraxtonPagePermissions(invalidIdentity.database, invalidInput, fakeEnv), rejectCode('SQL_IDENTITY_MISMATCH'))
  assert.equal(invalidIdentity.transactionCount(), 1); noWrites(invalidIdentity)
  // The sole SQL identity operation is inspected as source / a Prisma.Sql object; never connected.
  assert.match(source('lib/area4/draxton-page-apply.ts'), /Prisma\.sql`SELECT[^`]+LIMIT 1`/)
  assert.equal(DRAXTON_PAGE_ACL_ROWS, 122)
})

// Own Stage source-real coverage. Only session/cookie/database/request IO is injected.
// No PrismaClient, SQL connection, browser or network is created by these fixtures.
const ownStageOrigin = 'https://staging.internetoperadores.com'
const ownStageEnv = { ...fakeEnv, VERCEL_GIT_COMMIT_REF: 'staging', VERCEL: '1',
  NEXTAUTH_URL: ownStageOrigin, NEXTAUTH_SECRET: 'SYNTHETIC-ONLY-SECRET-'.repeat(3), IMPERSONATION_ALLOWED_ACTOR_IDS: '3' }
function ownSourceModule(path: string, io: Record<string, unknown>, env: Record<string, string | undefined> = ownStageEnv, extra = '', text = source(path)): any {
  const exports: Record<string, unknown> = {}
  const local = createRequire(new URL(`../${path}`, import.meta.url))
  const code = ts.transpileModule(text + extra, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
  } }).outputText
  runInNewContext(code, { exports, require: (name: string) => Object.prototype.hasOwnProperty.call(io, name) ? io[name] : local(name),
    process: { env }, Buffer, URL, URLSearchParams, Headers, TextDecoder, Date, console, structuredClone, fetch: io.__ownFetch })
  return exports
}
const ownContract = ownSourceModule('lib/area4/draxton-page-contract.ts', {})
const ownPolicy = ownSourceModule('lib/area4/policy.ts', {})
const ownActingPolicy = ownSourceModule('lib/impersonation-policy.ts', { './area4/draxton-page-contract': ownContract })
const ownCounters = () => ({ session: 0, token: 0, scope: 0, nativeLedger: 0, nativeEnd: 0,
  nativeAudit: 0, tx: 0, employee: 0, business: 0, body: 0, clone: 0, legacySession: 0, legacyBusiness: 0, upload: 0, ocr: 0, graph: 0 })
type OwnRigOptions = {
  ordinary?: boolean; noSession?: boolean; wrongType?: boolean; noScope?: boolean; invalidScope?: boolean;
  env?: Record<string, string | undefined>; sessionPatch?: Record<string, unknown>; scopeError?: boolean;
  ledger?: 'missing' | 'closed' | 'expired' | 'fingerprint' | 'actor' | 'target' | 'error'; noToken?: boolean;
  nativeActing?: boolean; tokenError?: boolean; noCookie?: boolean;
  ledgerDrift?: boolean;
  drift?: 'revision' | 'email' | 'missing' | 'invalid'; driftAt?: number;
  employee?: 'missing' | 'inactive' | 'duplicate' | 'foreign'; businessError?: boolean;
}
function ownRig(options: OwnRigOptions = {}) {
  const counts = ownCounters()
  const env = { ...ownStageEnv, ...options.env }
  let activeRequest: any
  const context = ownSourceModule('lib/impersonation-context.ts', {
    '@/lib/impersonation-policy': ownActingPolicy, 'next/headers': { headers: async () => activeRequest.headers },
  }, env)
  const nativeGlobal = {
    $queryRaw: async (sql: Prisma.Sql) => {
      const liveSnapshot = /AS actor_user_id/.test(sql.sql)
      if (/current_database/.test(sql.sql) && !liveSnapshot) return [{ database_name: 'io_staging_finanzas', database_user: 'io_staging_finanzas' }]
      if (/FOR UPDATE/.test(sql.sql)) return [] // Best-effort native expiry/revocation fence, no mutation.
      counts.nativeLedger++
      if (options.ledger === 'error') throw new Error('SYNTHETIC_PRIVATE_LEDGER_ERROR')
      const ledger = options.ledger === 'missing' ? null : { id, actor_id: 3, target_id: 5, expires_at: new Date(options.ledger === 'expired' ? '2000-01-01' : '2099-01-01'),
        source_session_hash: options.ledger === 'fingerprint' ? '0'.repeat(64) : token.impersonation.sourceSessionHash,
        reason: null, end_id: options.ledger === 'closed' || options.ledgerDrift && counts.nativeLedger >= 2 ? id : null }
      if (!liveSnapshot) return ledger ? [ledger] : []
      // Same source-real native resolver, but connection+ledger+both live users
      // now arrive together. A missing ledger still leaves one connection row.
      return [{ database_name: 'io_staging_finanzas', database_user: 'io_staging_finanzas',
        ...(ledger ?? { id: null, actor_id: null, target_id: null, expires_at: null, source_session_hash: null, reason: null, end_id: null }),
        actor_user_id: 3, actor_email: 'actor@example.test', actor_nombre: 'Synthetic identity',
        actor_rol: 'SUPER_ADMIN', actor_roles: ['SUPER_ADMIN'], actor_activo: options.ledger !== 'actor',
        target_user_id: 5, target_email: 'own@example.test', target_nombre: 'Synthetic identity',
        target_rol: 'VISOR', target_roles: ['VISOR'], target_activo: options.ledger !== 'target' }]
    },
    $transaction: async (fn: (tx: any) => Promise<unknown>) => { counts.nativeEnd++; return fn(nativeGlobal) },
    $executeRaw: async () => { counts.nativeAudit++; return 1 },
    usuarioAdmin: { findUnique: async (args: any) => ({ id: args.where.id,
      email: args.where.id === 3 ? 'actor@example.test' : 'own@example.test', nombre: 'Synthetic identity',
      activo: !(options.ledger === 'actor' && args.where.id === 3 || options.ledger === 'target' && args.where.id === 5),
      rol: args.where.id === 3 ? 'SUPER_ADMIN' : 'VISOR', roles: args.where.id === 3 ? ['SUPER_ADMIN'] : ['VISOR'] }) },
  }
  const native = ownSourceModule('lib/impersonation.ts', { '@/lib/prisma': { __esModule: true, default: nativeGlobal },
    '@/lib/impersonation-policy': ownActingPolicy }, env)
  const original = { id: '3', sub: '3', jti: id, ioActuationSourceId: id, userType: 'admin',
    email: 'actor@example.test', name: 'Synthetic actor', sourceExpiresAt: 4102444800 }
  const token = { id: '5', userType: 'admin', original, impersonation: { v: 'v1', sessionId: id, actorId: '3', targetId: '5',
    actorName: 'Synthetic actor', targetName: 'Synthetic target', expiresAt: '2099-01-01T00:00:00.000Z', sourceSessionHash: native.sourceSessionHash(original) } }
  const effectiveSession: any = options.noSession ? null : { ...clone(session), user: { ...session.user, email: 'CACHED-UNTRUSTED@example.test',
    userType: options.wrongType ? 'cliente' : 'admin' }, ...(options.ordinary ? {} : { impersonation: {
      sessionId: id, actorId: '3', targetId: '5', ...options.sessionPatch } }) }
  let server: any
  const grants = syntheticGrants()
  const adapter = {
    $queryRaw: async (query: Prisma.Sql): Promise<unknown[]> => {
      assert.match(query.sql, /ORDER BY created_at DESC LIMIT 1/)
      const userId = query.values[0] as number
      assert.deepEqual(query.values, [userId, userId, DRAXTON_PAGE_AUDIT_ORIGIN, userId])
      // Compose existing synthetic projections; retain scopeError, drift and all counters.
      const user = await adapter.usuarioAdmin.findUnique({ where: { id: userId } })
      const latest = await adapter.auditoriaPermisosArea4.findFirst({ where: { objetivoUsuarioId: userId, origen: DRAXTON_PAGE_AUDIT_ORIGIN } })
      const rows = await adapter.permisoUsuario.findMany()
      return [{ user, latest, rows }]
    },
    usuarioAdmin: { findUnique: async (args: any) => {
      counts.scope++
      if (options.scopeError) throw new Error('SYNTHETIC_PRIVATE_SCOPE_ERROR')
      if (options.noScope || options.drift === 'missing' && counts.scope >= (options.driftAt || 2)) return null
      const drift = counts.scope >= (options.driftAt || 2)
      return { id: args.where.id, activo: !(options.invalidScope || drift && options.drift === 'invalid'),
        email: drift && options.drift === 'email' ? 'changed@example.test' : ' Own@Example.Test ',
        perfilAsignado: DRAXTON_PAGE_PROFILE, permisosArea4Vivos: true }
    } },
    permisoUsuario: { findMany: async () => grants.map(grant => ({ ...grant, area: { codigo: grant.codigo, activo: true } })) },
    auditoriaPermisosArea4: { findFirst: async (args: any) => {
      assert.equal(args.where.origen, DRAXTON_PAGE_AUDIT_ORIGIN)
      if (options.noScope || options.drift === 'missing' && counts.scope >= (options.driftAt || 2)) return null
      return { despues: { usuarioId: args.where.objetivoUsuarioId, perfilAsignado: DRAXTON_PAGE_PROFILE,
        revision: options.drift === 'revision' && counts.scope >= (options.driftAt || 2) ? '0'.repeat(64) : server.draxtonPageRevision({
          userId: args.where.objetivoUsuarioId, activo: !options.invalidScope, permisosArea4Vivos: true, perfilAsignado: DRAXTON_PAGE_PROFILE, grants }) } }
    } },
    empleado: { findMany: async (args: any) => {
      counts.employee++
      assert.deepEqual(clone(args), { where: { email: { equals: 'own@example.test', mode: 'insensitive' } }, select: { id: true, email: true, estado: true }, take: 2 })
      if (options.employee === 'missing') return []
      const employee = { id, email: options.employee === 'foreign' ? 'third@example.test' : 'OWN@example.test', estado: options.employee === 'inactive' ? 'INACTIVO' : 'ACTIVO' }
      return options.employee === 'duplicate' ? [employee, { ...employee, id: 'synthetic-duplicate' }] : [employee]
    } },
    gasto: {
      findMany: async (args: any) => {
        counts.business++; assert.deepEqual(clone(args.where), { empleadoId: { equals: 'own@example.test', mode: 'insensitive' } })
        assert.deepEqual(clone(args.select), clone(operational.draxtonOwnGastoSelect))
        if (options.businessError) throw new Error('SYNTHETIC_PRIVATE_BUSINESS_ERROR')
        assert.equal('archivoUrl' in args.select, false)
        return [{ id: 'own-gasto', concepto: 'Own expense', importe: 1, fecha: iso, estado: 'PENDIENTE', motivoRechazo: null, clienteNombre: null, proyecto: null, metodoPago: 'TARJETA_EMPRESA' }]
      },
      count: async (args: any) => { counts.business++; assert.deepEqual(clone(args.where), { empleadoId: { equals: 'own@example.test', mode: 'insensitive' } }); return 1 },
    },
    peticionInterna: { findMany: async (args: any) => {
      counts.business++; assert.deepEqual(clone(args.where.usuarioEmail), { equals: 'own@example.test', mode: 'insensitive' })
      if (options.businessError) throw new Error('SYNTHETIC_PRIVATE_BUSINESS_ERROR')
      if (args.where.estado) {
        assert.equal(args.where.estado, 'pendiente_validacion')
        assert.deepEqual(clone(args.select), { id: true, titulo: true, fechaResolucion: true })
        return [{ id: 1, titulo: 'Own request', fechaResolucion: iso }]
      }
      assert.deepEqual(clone(args.select), clone(operational.draxtonOwnPeticionSelect))
      assert.equal('notasAdmin' in args.select || 'resueltaPor' in args.select || 'autorEmail' in args.select.mensajes.select, false)
      return [{ id: 1, titulo: 'Own request', captura: '/synthetic-own-capture.png', mensajes: [{ id: 1, autorNombre: 'Synthetic admin', autorTipo: 'admin', tipo: 'comentario', mensaje: 'Own conversation', createdAt: iso }] }]
    } },
  }
  const database = { ...adapter, $transaction: async (fn: (tx: any) => Promise<unknown>, settings: any) => {
    counts.tx++; assert.deepEqual(clone(settings), { isolationLevel: 'Serializable' }); return fn(adapter)
  } }
  const decodeNativeToken = async (args: any) => {
    counts.token++; assert.equal(args.cookieName, '__Secure-next-auth.session-token')
    assert.equal(args.secret, env.NEXTAUTH_SECRET)
    if (options.tokenError) throw new Error('SYNTHETIC_NATIVE_DECODE_ERROR')
    return options.noToken ? null : (options.nativeActing ?? !options.ordinary) ? token : { id: '5', userType: 'admin' }
  }
  server = ownSourceModule('lib/area4/draxton-page-server.ts', { './draxton-page-contract': ownContract,
    '@/lib/impersonation-context': context, '@/lib/area4/policy': ownSourceModule('lib/area4/policy.ts', {}, env),
    'next-auth': { getServerSession: async () => { counts.session++; return effectiveSession } }, '@/lib/auth': { authOptions: {} },
    'next-auth/jwt': { getToken: decodeNativeToken },
    '@/lib/impersonation': native }, env)
  const operational = ownSourceModule('lib/area4/draxton-operational.ts', { './draxton-page-server': server }, env)
  const request = (path: string, method = 'GET', signed: Record<string, unknown> | null = {}, headers: Record<string, string> = {}) => {
    const nextUrl = new URL(path, ownStageOrigin)
    const req: any = { url: nextUrl.href, nextUrl, method, headers: new Headers(headers),
      cookies: { getAll: () => options.noCookie ? [] : [{ name: '__Secure-next-auth.session-token', value: 'SYNTHETIC-JWE' }] },
      json: async () => { counts.body++; throw new Error('Body must never be read') },
      formData: async () => { counts.body++; throw new Error('FormData must never be read') },
      clone: () => { counts.clone++; throw new Error('Clone must never be read') } }
    if (signed !== null) req.headers.set('x-io-impersonation-context', context.signTrustedImpersonationContext({
      v: 'v1', sessionId: id, actorId: 3, targetId: 5, reason: null, method, path: nextUrl.pathname, action: null,
      ip: null, ipSource: 'untrusted_proxy', ...signed }))
    activeRequest = req
    return req
  }
  // Real legacy delegates are guarded separately; these counters are not merely declared zero.
  const legacyDatabase = new Proxy(database, { get(target, name) {
    const value = Reflect.get(target, name)
    // Own business runs only on the injected tx adapter, never these global legacy delegates.
    if (['empleado', 'gasto', 'peticionInterna'].includes(String(name))) return new Proxy(value, { get: () => async () => {
      counts.legacyBusiness++; throw new Error('No legacy business delegate')
    } })
    return value
  } })
  const uploadBoundary = async () => { counts.upload++; counts.graph++; throw new Error('No Graph upload boundary') }
  const fetchBoundary = async (url: string) => { if (url.includes('/ocr')) counts.ocr++; else counts.graph++; throw new Error('No OCR/Graph fetch boundary') }
  const wrappers = (kind: 'gastos' | 'peticiones') => ownSourceModule(kind === 'gastos' ? 'app/api/empleado/gastos/route.ts' : 'app/api/peticiones/route.ts', {
    '@/lib/prisma': { __esModule: true, default: legacyDatabase }, '@/lib/area4/draxton-operational': operational,
    '@/lib/area4/draxton-page-server': server, '@/lib/area4/draxton-page-contract': ownContract,
    '@/lib/auth': { authOptions: {} }, 'next-auth': { getServerSession: async () => { counts.legacySession++; return null } },
    '@/lib/finanzas/onedrive-tickets': { uploadTicketToOneDrive: uploadBoundary },
    __ownFetch: fetchBoundary,
  }, env)
  return { counts, server, operational, context, native, database, request, wrappers, env, token, session: effectiveSession,
    decodeNativeToken, legacyDatabase, uploadBoundary, fetchBoundary,
    nativeRequestIO: { headers: async () => activeRequest.headers, cookies: async () => activeRequest.cookies } }
}
const ownNoDispatch = (rig: ReturnType<typeof ownRig>, transaction = 0) => {
  for (const key of ['body', 'clone', 'legacySession', 'legacyBusiness', 'business', 'upload', 'ocr', 'graph'] as const) assert.equal(rig.counts[key], 0, key)
  assert.equal(rig.counts.tx, transaction, 'Own transaction count')
  if (transaction === 0) assert.equal(rig.counts.employee, 0, 'no employee business lookup before admission')
}

test('OWN01 · contrato real: tres páginas exactas/dos APIs GET, query cerrada y límite page Stage200', () => {
  assert.equal(ownContract.DRAXTON_PAGE_ACL_ROWS, 122)
  assert.equal(ownContract.draxtonExactAcl(syntheticGrants()), true)
  for (const path of ['/empleado', '/empleado/gastos', '/peticiones', '/api/empleado/gastos', '/api/peticiones']) {
    assert.equal(ownContract.draxtonActingReadAllows(path, 'GET', new URLSearchParams()), true, path)
    assert.equal(ownContract.draxtonActingReadCode(path), path.includes('peticiones') ? 'empleado.peticiones' : 'empleado.portal')
    for (const method of ['HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE']) assert.equal(ownContract.draxtonActingReadAllows(path, method, new URLSearchParams()), false)
    for (const neighbor of [path + '/', path + '/child']) assert.equal(ownContract.draxtonActingReadAllows(neighbor, 'GET', new URLSearchParams()), false)
  }
  for (const path of ['/empleado', '/empleado/gastos', '/peticiones']) {
    assert.equal(ownContract.draxtonActingReadAllows(path, 'GET', new URLSearchParams('_rsc=A_1-z')), true)
    for (const query of ['_rsc=', '_rsc=a&_rsc=b', 'as=x', 'page=1', '_rsc=' + 'a'.repeat(101), '_rsc=a.b']) assert.equal(ownContract.draxtonActingReadAllows(path, 'GET', new URLSearchParams(query)), false)
  }
  for (const query of ['', 'page=200&limit=100', 'limit=1']) assert.equal(ownContract.draxtonOwnQueryAllowed('gastos', 'GET', new URLSearchParams(query)), true)
  for (const query of ['page=201', 'page=0', 'page=01', 'page=1.0', 'page=1&page=2', 'limit=101', 'limit=0', 'page=1e2', 'empleadoId=x', '_rsc=x', 'limit=1000000']) assert.equal(ownContract.draxtonOwnQueryAllowed('gastos', 'GET', new URLSearchParams(query)), false)
  for (const query of ['', 'resumen=validacion']) assert.equal(ownContract.draxtonOwnQueryAllowed('peticiones', 'GET', new URLSearchParams(query)), true)
  for (const query of ['as=x', 'id=1', '_rsc=a', 'resumen=x', 'resumen=validacion&resumen=validacion', 'resumen=validacion&as=x']) assert.equal(ownContract.draxtonOwnQueryAllowed('peticiones', 'GET', new URLSearchParams(query)), false)
  for (const surface of DRAXTON_PAGE_SURFACES) assert.equal(ownContract.draxtonActingReadAllows(surface.api, 'GET', new URLSearchParams()), true)
  assert.equal(ownPolicy.configuredArea4OwnerId(), 3)
})

test('OWN01P · cuarta página propia baseline y payroll GET-only: Portal V existente, RSC nativo y APIs de query exacta', () => {
  assert.equal(DRAXTON_OWN_PAGES.length, 4)
  assert.deepEqual(DRAXTON_OWN_PAGES[3], { name: 'Mis nóminas', path: '/empleado/nominas' })
  const registered = area4RegisteredSurface('/empleado/nominas', 'page')
  assert.ok(registered?.baseline)
  assert.equal(registered.surface.path, '/empleado/nominas')
  assert.equal(registered.section.areaCode, 'empleado.portal')
  assert.deepEqual(registered.surface.actions, ['V'])
  const acl = syntheticGrants()
  assert.equal(ownContract.draxtonExactAcl(acl), true)
  assert.deepEqual([acl.length, acl.filter(grant => grant.lectura).length, acl.filter(grant => grant.escritura).length], [122, 6, 3])
  const payrollPaths = ['/empleado/nominas', '/api/empleado/nominas', '/api/empleado/nominas/documento/FileID_1']
  for (const path of payrollPaths) {
    assert.equal(ownContract.draxtonActingReadCode(path), 'empleado.portal')
    assert.equal(ownContract.draxtonActingReadAllows(path, 'GET', new URLSearchParams()), true)
    const decision = ownActingPolicy.impersonationRouteDecision(path, 'GET', new URLSearchParams(), 5)
    assert.equal(decision.allowed, true); assert.equal(decision.targetOnly, true)
    assert.deepEqual(clone(decision.permission), { areas: ['empleado.portal'], required: 'lectura' })
    for (const method of ['HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE']) {
      assert.equal(ownContract.draxtonActingReadAllows(path, method, new URLSearchParams()), false)
      assert.equal(ownActingPolicy.impersonationRequestAllowed(path, method, new URLSearchParams(), 5), false)
    }
    for (const suffix of ['/', '/extra']) assert.equal(ownContract.draxtonActingReadAllows(path + suffix, 'GET', new URLSearchParams()), false)
  }
  assert.equal(ownContract.draxtonActingReadAllows('/empleado/nominas', 'GET', new URLSearchParams('_rsc=A_1-z')), true)
  assert.equal(ownActingPolicy.impersonationRequestAllowed('/empleado/nominas', 'GET', new URLSearchParams('_rsc=A_1-z'), 5), true)
  for (const query of ['_rsc=', '_rsc=a&_rsc=b', 'as=x', 'offset=0', '_rsc=' + 'a'.repeat(101), '_rsc=a.b']) {
    assert.equal(ownContract.draxtonActingReadAllows('/empleado/nominas', 'GET', new URLSearchParams(query)), false)
    assert.equal(ownActingPolicy.impersonationRequestAllowed('/empleado/nominas', 'GET', new URLSearchParams(query), 5), false)
  }
  for (const query of ['', 'offset=0', 'offset=1', 'offset=100000']) {
    assert.equal(ownContract.draxtonOwnPayrollRequestAllowed('/api/empleado/nominas', 'GET', new URLSearchParams(query)), true)
    assert.equal(ownActingPolicy.impersonationRequestAllowed('/api/empleado/nominas', 'GET', new URLSearchParams(query), 5), true)
  }
  for (const query of ['offset=', 'offset=01', 'offset=-1', 'offset=100001', 'offset=1.0', 'offset=1e2', 'offset=0&offset=1', 'as=x', 'empleadoId=x', 'offset=0&as=x', '_rsc=a']) {
    assert.equal(ownContract.draxtonOwnPayrollRequestAllowed('/api/empleado/nominas', 'GET', new URLSearchParams(query)), false)
    assert.equal(ownActingPolicy.impersonationRequestAllowed('/api/empleado/nominas', 'GET', new URLSearchParams(query), 5), false)
  }
  for (const query of ['offset=0', '_rsc=a', 'as=x', 'download=1']) {
    assert.equal(ownContract.draxtonOwnPayrollRequestAllowed(payrollPaths[2], 'GET', new URLSearchParams(query)), false)
    assert.equal(ownActingPolicy.impersonationRequestAllowed(payrollPaths[2], 'GET', new URLSearchParams(query), 5), false)
  }
  for (const path of ['/empleado/nominas/', '/empleado/nominas/extra', '/empleado/nominas-extra', '/admin/nominas', '/admin/empleados/nominas', '/api/admin/nominas', '/api/admin/nominas/descargar', '/api/empleado/nominas/documento', '/api/empleado/nominas/documento/FileID_1/extra']) {
    assert.equal(ownContract.draxtonActingReadAllows(path, 'GET', new URLSearchParams()), false, path)
    assert.equal(ownActingPolicy.impersonationRequestAllowed(path, 'GET', new URLSearchParams(), 5), false, path)
  }
})

test('OWN02 · fuentes reales S1/O1: MAC válido, ledger nativo, selects propios y Serializable en ambas APIs', async () => {
  for (const kind of ['gastos', 'peticiones'] as const) for (const ordinary of [false, true]) {
    const rig = ownRig({ ordinary })
    const response = await rig.operational.handleDraxtonOwnRequest(rig.database, rig.request(kind === 'gastos' ? '/api/empleado/gastos?page=200&limit=100' : '/api/peticiones', 'GET', ordinary ? null : {}), kind)
    assert.equal(response.status, 200)
    const result = await response.json()
    assert.equal(result.usuarioEmail, 'own@example.test')
    assert.equal(result.isImpersonating, !ordinary)
    assert.equal(JSON.stringify(result).includes('CACHED-UNTRUSTED'), false)
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
    assert.equal(rig.counts.tx, 1)
    if (!ordinary) assert.ok(rig.counts.nativeLedger >= 2, 'initial and fresh native ledger reads')
    if (kind === 'gastos') {
      assert.equal(result.readonly, true); assert.equal(result.verTodos, false); assert.equal(result.page, 200)
      assert.equal(result.gastos[0].id, 'own-gasto'); assert.equal('archivoUrl' in result.gastos[0], false)
    } else {
      assert.equal(result.peticiones[0].id, 1)
      assert.equal('autorEmail' in result.peticiones[0].mensajes[0], false)
    }
    for (const key of ['body', 'clone', 'legacySession', 'legacyBusiness', 'upload', 'ocr', 'graph'] as const) assert.equal(rig.counts[key], 0)
  }
  const rig = ownRig()
  const response = await rig.operational.handleDraxtonOwnRequest(rig.database, rig.request('/api/peticiones?resumen=validacion'), 'peticiones')
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { peticiones: [{ id: 1, titulo: 'Own request', fechaResolucion: iso }], total: 1, isImpersonating: true, usuarioEmail: 'own@example.test' })
})

test('OWN03 · MAC-first y stale header: ambos autorizadores/entry wrappers rechazan antes de sesión/body/tx', async () => {
  for (const kind of ['gastos', 'peticiones'] as const) for (const invalid of ['mac', 'stale']) {
    const rig = ownRig()
    const req = rig.request(kind === 'gastos' ? '/api/empleado/gastos' : '/api/peticiones')
    if (invalid === 'mac') req.headers.set('x-io-impersonation-context', 'invalid.mac')
    else req.headers.set('x-io-acting-session', id)
    const response = await rig.wrappers(kind).GET(req)
    assert.equal(response.status, 403)
    assert.equal(rig.counts.session, 0); assert.equal(rig.counts.scope, 0); ownNoDispatch(rig)
    const admin = await rig.server.authorizeDraxtonOperationalRequest(rig.database, req)
    assert.equal(admin.ok, false); assert.equal(admin.response.status, 403); assert.equal(rig.counts.session, 0)
  }
})

test('OWN04 · initial missing-session/scope, wrong-type, invalid-context y ausencia MAC no caen a legacy', async () => {
  for (const options of [{ noSession: true }, { wrongType: true }, { noScope: true }, { invalidScope: true }, { scopeError: true }]) {
    const rig = ownRig(options)
    const response = await rig.wrappers('peticiones').GET(rig.request('/api/peticiones'))
    assert.equal(response.status, 403); ownNoDispatch(rig)
    assert.doesNotMatch(JSON.stringify(await response.json()), /SYNTHETIC_PRIVATE/)
  }
  const absent = ownRig()
  const response = await absent.wrappers('gastos').GET(absent.request('/api/empleado/gastos', 'GET', null))
  assert.equal(response.status, 403); ownNoDispatch(absent)
  for (const options of [{ ordinary: true, noScope: true }, { ordinary: true, noSession: true }, { ordinary: true, wrongType: true }]) {
    const rig = ownRig(options)
    assert.equal(await rig.operational.handleDraxtonOwnRequest(rig.database, rig.request('/api/peticiones', 'GET', null), 'peticiones'), null)
    ownNoDispatch(rig)
  }
  const legacy = ownRig({ ordinary: true, noScope: true })
  assert.equal((await legacy.wrappers('peticiones').GET(legacy.request('/api/peticiones', 'GET', null))).status, 401)
  assert.equal(legacy.counts.legacySession, 1, 'ordinary/no-scope still reaches its literal legacy entry')
})

test('OWN05 · owner/actor/target/session/path/method/action binding y alias HTTPS/env Stage exactos', async () => {
  for (const signed of [{ actorId: 4 }, { targetId: 7 }, { sessionId: '00000000-0000-4000-8000-000000000002' },
    { path: '/api/empleado/gastos' }, { method: 'HEAD' }, { action: 'comentario' }]) {
    const rig = ownRig()
    const response = await rig.wrappers('peticiones').GET(rig.request('/api/peticiones', 'GET', signed))
    assert.equal(response.status, 403); ownNoDispatch(rig)
  }
  for (const sessionPatch of [{ actorId: '4' }, { targetId: '7' }, { sessionId: '00000000-0000-4000-8000-000000000002' }]) {
    const rig = ownRig({ sessionPatch })
    assert.equal((await rig.wrappers('peticiones').GET(rig.request('/api/peticiones'))).status, 403); ownNoDispatch(rig)
  }
  for (const env of [{ AREA4_OWNER_USER_ID: '4' }, { AREA4_OWNER_USER_ID: '', IMPERSONATION_ALLOWED_ACTOR_IDS: '3,4' },
    { VERCEL_GIT_COMMIT_REF: 'main' }, { VERCEL_ENV: 'production' }, { FINANCE_STAGING_SANDBOX: '0' }, { DATABASE_URL: 'not-a-dsn' }]) {
    const rig = ownRig({ env })
    assert.equal((await rig.wrappers('peticiones').GET(rig.request('/api/peticiones'))).status, 403); ownNoDispatch(rig)
  }
  for (const origin of ['http://staging.internetoperadores.com', 'https://other-preview.example.test', 'https://internetoperadores.com']) {
    const rig = ownRig(); const req = rig.request(origin + '/api/peticiones')
    assert.equal((await rig.wrappers('peticiones').GET(req)).status, 403); ownNoDispatch(rig)
  }
})

test('OWN06 · ledger nativo real: inexistente/cerrado/caducado/fingerprint/identidades/error y token inexistente', async () => {
  for (const ledger of ['missing', 'closed', 'expired', 'fingerprint', 'actor', 'target', 'error'] as const) {
    const rig = ownRig({ ledger })
    const response = await rig.wrappers('peticiones').GET(rig.request('/api/peticiones'))
    assert.equal(response.status, 403); ownNoDispatch(rig)
    assert.doesNotMatch(JSON.stringify(await response.json()), /SYNTHETIC_PRIVATE/)
    assert.ok(rig.counts.nativeLedger > 0)
  }
  const rig = ownRig({ noToken: true })
  assert.equal((await rig.wrappers('gastos').GET(rig.request('/api/empleado/gastos'))).status, 403); ownNoDispatch(rig)
  assert.equal(rig.counts.nativeLedger, 0)
})

test('OWN07 · query/selectors/duplicados/HEAD/OPTIONS/writes/slash/hijos: cero body, legado y transacción', async () => {
  for (const kind of ['gastos', 'peticiones'] as const) {
    const path = kind === 'gastos' ? '/api/empleado/gastos' : '/api/peticiones'
    const queries = kind === 'gastos' ? ['?as=x', '?empleadoId=x', '?page=1&page=2', '?page=201', '?limit=101'] : ['?as=x', '?id=1', '?resumen=x', '?resumen=validacion&resumen=validacion']
    for (const query of queries) {
      const rig = ownRig()
      assert.equal((await rig.wrappers(kind).GET(rig.request(path + query))).status, 403); ownNoDispatch(rig)
    }
    for (const method of ['HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE']) for (const ordinary of [false, true]) {
      const rig = ownRig({ ordinary })
      const req = rig.request(path, method, ordinary ? null : {})
      const wrapper = rig.wrappers(kind)
      const response = wrapper[method] ? await wrapper[method](req) : await rig.operational.handleDraxtonOwnRequest(rig.database, req, kind)
      assert.equal(response.status, 403); ownNoDispatch(rig)
    }
    for (const suffix of ['/', '/child']) {
      const rig = ownRig()
      assert.equal((await rig.wrappers(kind).GET(rig.request(path + suffix))).status, 403); ownNoDispatch(rig)
    }
    const action = ownRig()
    assert.equal((await action.wrappers(kind).GET(action.request(path, 'GET', {}, { 'next-action': 'synthetic-action' }))).status, 403); ownNoDispatch(action)
  }
})

test('OWN08 · scope/revision/email drift transaccional y empleado missing/inactivo/duplicado/tercero impiden business', async () => {
  for (const drift of ['revision', 'email', 'missing', 'invalid'] as const) for (const kind of ['gastos', 'peticiones'] as const) {
    const rig = ownRig({ drift })
    const path = kind === 'gastos' ? '/api/empleado/gastos' : '/api/peticiones'
    assert.equal((await rig.wrappers(kind).GET(rig.request(path))).status, 403); ownNoDispatch(rig, 1)
    assert.equal(rig.counts.employee, 0)
  }
  for (const employee of ['missing', 'inactive', 'duplicate', 'foreign'] as const) {
    const rig = ownRig({ employee })
    assert.equal((await rig.wrappers('gastos').GET(rig.request('/api/empleado/gastos'))).status, 403); ownNoDispatch(rig, 1)
    assert.equal(rig.counts.employee, 1)
  }
  const later = ownRig({ drift: 'email', driftAt: 3 })
  assert.equal((await later.wrappers('gastos').GET(later.request('/api/empleado/gastos'))).status, 403); ownNoDispatch(later, 1)
  assert.equal(later.counts.employee, 1, 'fresh revalidation after unique active employee lookup')
})

test('OWN09 · errores business no serializan detalles internos ni vuelven al legado', async () => {
  for (const kind of ['gastos', 'peticiones'] as const) {
    const rig = ownRig({ businessError: true })
    const response = await rig.wrappers(kind).GET(rig.request(kind === 'gastos' ? '/api/empleado/gastos' : '/api/peticiones'))
    assert.equal(response.status, 500); assert.equal(rig.counts.legacySession, 0); assert.equal(rig.counts.body, 0)
    assert.doesNotMatch(JSON.stringify(await response.json()), /SYNTHETIC_PRIVATE|database|SQL/)
  }
})

function ownProxy(rig: ReturnType<typeof ownRig>, ordinary = false) {
  // Compile the exact native helper region; unrelated later financial dispatch is not emulated.
  const text = source('proxy.js')
  const helperRegion = "import { NextResponse } from 'next/server';\n" + text.slice(text.indexOf('const SAFE_API_METHODS'), text.indexOf('const ALWAYS_BLOCKED_AUTOMATIC_RECONCILIATION_POSTS'))
  return ownSourceModule('proxy.js', {
    'next-auth/jwt': { getToken: async () => ordinary ? { id: '5', userType: 'admin' } : rig.token },
    '@/lib/impersonation-policy': ownActingPolicy, '@/lib/impersonation': rig.native,
    '@/lib/impersonation-context': rig.context, '@/lib/area4/draxton-page-contract': ownContract,
    '@/lib/area4/draxton-page-server': rig.server, '@/lib/prisma': { __esModule: true, default: rig.database },
    '@/lib/area4/policy': ownSourceModule('lib/area4/policy.ts', {}, rig.env),
    '@/lib/impersonation-denied-page': requireLocal('../lib/impersonation-denied-page'),
  }, rig.env, '\nexport const ownProxyFunctions = { impersonationBoundary, draxtonPersonalPageBoundary };\n', helperRegion).ownProxyFunctions
}

test('OWN10 · proxy real GET de tres páginas y dos APIs: MAC firmado vivo, ningún early-next y consultas cerradas', async () => {
  for (const path of ['/empleado?_rsc=A_1', '/empleado/gastos', '/peticiones', '/api/empleado/gastos?page=200&limit=100', '/api/peticiones?resumen=validacion']) {
    const rig = ownRig(); const proxy = ownProxy(rig); const req = rig.request(path)
    const acting = await proxy.impersonationBoundary(req)
    assert.equal(acting.response, undefined)
    assert.equal(acting.draxtonScope.valid, true)
    const signed = rig.context.resolveSignedImpersonationContext(acting.headers.get('x-io-impersonation-context'))
    assert.equal(signed.status, 'valid'); assert.equal(signed.context.path, req.nextUrl.pathname)
    const personal = await proxy.draxtonPersonalPageBoundary(req, acting.draxtonScope)
    assert.equal(personal.response, undefined); assert.equal(personal.nativeMutationAllowed, false)
    assert.ok(rig.counts.nativeAudit > 0); ownNoDispatch(rig)
  }
  for (const path of ['/empleado?as=third', '/peticiones?_rsc=a&_rsc=b', '/empleado/gastos?limit=1', '/api/peticiones?as=third', '/api/empleado/gastos?page=201', '/peticiones/child', '/empleado/']) {
    const rig = ownRig(); const proxy = ownProxy(rig)
    assert.ok([400, 403].includes((await proxy.impersonationBoundary(rig.request(path))).response.status), 'native canonical-path denial or scoped denial')
    ownNoDispatch(rig)
  }
})

test('OWN10P · proxy real de payroll propio: página con RSC nativo, lista/documento exactos y vecinos/query denegados', async () => {
  for (const path of ['/empleado/nominas', '/empleado/nominas?_rsc=A_1-z', '/api/empleado/nominas', '/api/empleado/nominas?offset=100000', '/api/empleado/nominas/documento/FileID_1']) {
    const rig = ownRig(); const proxy = ownProxy(rig); const req = rig.request(path)
    const acting = await proxy.impersonationBoundary(req)
    assert.equal(acting.response, undefined, path)
    assert.equal(acting.draxtonScope.valid, true)
    const signed = rig.context.resolveSignedImpersonationContext(acting.headers.get('x-io-impersonation-context'))
    assert.equal(signed.status, 'valid'); assert.equal(signed.context.path, req.nextUrl.pathname)
    const personal = await proxy.draxtonPersonalPageBoundary(req, acting.draxtonScope)
    assert.equal(personal.response, undefined); assert.equal(personal.nativeMutationAllowed, false)
    assert.ok(rig.counts.nativeAudit > 0); ownNoDispatch(rig)
  }
  for (const path of ['/empleado/nominas/', '/empleado/nominas/extra', '/empleado/nominas-extra', '/empleado/nominas?as=third', '/empleado/nominas?_rsc=a&_rsc=b', '/api/empleado/nominas?offset=01', '/api/empleado/nominas?offset=100001', '/api/empleado/nominas?as=third', '/api/empleado/nominas?offset=0&offset=1', '/api/empleado/nominas/documento/FileID_1?download=1', '/api/empleado/nominas/documento/FileID_1/extra', '/admin/empleados/nominas', '/api/admin/nominas/descargar']) {
    const rig = ownRig(); const proxy = ownProxy(rig)
    assert.ok([400, 403].includes((await proxy.impersonationBoundary(rig.request(path))).response.status), path)
    ownNoDispatch(rig)
  }
})

test('OWN11P · payroll propio HEAD/OPTIONS/writes y Server Actions denegados antes de payload, clone o business', async () => {
  for (const path of ['/empleado/nominas', '/api/empleado/nominas', '/api/empleado/nominas/documento/FileID_1']) {
    for (const method of ['HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE']) for (const contentType of ['application/json', 'multipart/form-data; boundary=synthetic']) {
      const rig = ownRig(); const proxy = ownProxy(rig)
      const req = rig.request(path, method, {}, { 'content-type': contentType })
      assert.equal(req.headers.has('x-io-acting-session'), false)
      assert.equal((await proxy.impersonationBoundary(req)).response.status, 403)
      assert.equal(rig.counts.clone, 0, `${method} ${path} (${contentType}): payload clone must remain unread before denial`)
      ownNoDispatch(rig)
    }
    const rig = ownRig(); const proxy = ownProxy(rig)
    assert.equal((await proxy.impersonationBoundary(rig.request(path, 'POST', {}, { 'next-action': 'synthetic', 'content-type': 'application/json' }))).response.status, 403)
    ownNoDispatch(rig)
  }
})

test('OWN11 · proxy E0 acting writes/Server Actions y scoped ordinary writes: body/clone lanzan pero quedan cero', async () => {
  for (const path of ['/empleado', '/empleado/gastos', '/peticiones', '/api/empleado/gastos', '/api/peticiones']) {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']) {
      const rig = ownRig(); const proxy = ownProxy(rig)
      const req = rig.request(path, method, {}, { 'content-type': 'application/json', 'x-io-acting-session': id })
      assert.equal((await proxy.impersonationBoundary(req)).response.status, 403)
      ownNoDispatch(rig)
    }
    const action = ownRig(); const proxy = ownProxy(action)
    assert.equal((await proxy.impersonationBoundary(action.request(path, 'POST', {}, { 'next-action': 'synthetic', 'content-type': 'application/json' }))).response.status, 403)
    ownNoDispatch(action)
  }
  for (const path of ['/api/empleado/gastos', '/api/peticiones']) {
    const rig = ownRig({ ordinary: true }); const proxy = ownProxy(rig, true)
    const result = await proxy.draxtonPersonalPageBoundary(rig.request(path, 'POST', null, { 'content-type': 'application/json' }))
    assert.equal(result.response.status, 403); assert.equal(result.nativeMutationAllowed, false); ownNoDispatch(rig)
  }
  for (const env of [{ AREA4_OWNER_USER_ID: '4' }, { VERCEL_GIT_COMMIT_REF: 'main' }]) {
    const rig = ownRig({ env }); const proxy = ownProxy(rig)
    assert.equal((await proxy.impersonationBoundary(rig.request('/peticiones'))).response.status, 403); ownNoDispatch(rig)
  }
})

function ownLayout(rig: ReturnType<typeof ownRig>) {
  return ownSourceModule('app/empleado/layout.tsx', {
    '../../lib/prisma': { __esModule: true, default: rig.database },
    '../../lib/area4/draxton-page-server': rig.server, '../../lib/area4/draxton-page-contract': ownContract,
    '@/lib/area4/policy': ownSourceModule('lib/area4/policy.ts', {}, rig.env),
    '@/lib/impersonation-context': rig.context, '@/lib/auth': { authOptions: {} },
    '@/lib/impersonation': rig.native, 'next-auth/jwt': { getToken: rig.decodeNativeToken }, 'next/headers': rig.nativeRequestIO,
    'next-auth': { getServerSession: async () => { rig.counts.session++; return rig.session } },
    '../../lib/middleware/auth': { requireAuth: async () => { rig.counts.legacySession++; return rig.session } },
    '../../lib/admin-panel-access': { canAccessAdminPanel: async () => { rig.counts.legacyBusiness++; return false } },
  }, rig.env).default
}

test('OWN12 · layout empleado real: MAC antes de requireAuth, identidad/session/path/action/scope y shell Stage restricted', async () => {
  const invalid = ownRig(); const req = invalid.request('/empleado'); req.headers.set('x-io-impersonation-context', 'invalid.mac')
  const denied = await ownLayout(invalid)({ children: 'synthetic child' })
  assert.equal(denied.props.role, 'alert'); assert.equal(invalid.counts.session, 0); ownNoDispatch(invalid)
  for (const options of [{ noSession: true }, { wrongType: true }, { noScope: true }, { invalidScope: true }, { scopeError: true }, { sessionPatch: { actorId: '4' } }]) {
    const rig = ownRig(options); rig.request('/empleado')
    assert.equal((await ownLayout(rig)({ children: 'synthetic child' })).props.role, 'alert'); ownNoDispatch(rig)
  }
  for (const signed of [{ actorId: 4 }, { targetId: 7 }, { method: 'POST' }, { action: 'save' }, { sessionId: '00000000-0000-4000-8000-000000000002' }, { path: '/peticiones' }]) {
    const rig = ownRig(); rig.request('/empleado', 'GET', signed)
    assert.equal((await ownLayout(rig)({ children: 'synthetic child' })).props.role, 'alert'); ownNoDispatch(rig)
  }
  for (const path of ['/empleado', '/empleado/gastos', '/empleado/nominas']) {
    const rig = ownRig(); rig.request(path)
    const tree = await ownLayout(rig)({ children: 'synthetic child' })
    assert.equal(tree.props.restricted, true)
    assert.equal(tree.props.children.props.children.type, 'div', 'existing restricted shell; no legacy impersonation provider')
    ownNoDispatch(rig)
  }
})

test('OWN13 · wrappers mínimos antes de try/session/body, dispatch Stage íntegro y recovery exacto sin segundo banner', () => {
  for (const [path, kind, methods] of [
    ['app/api/empleado/gastos/route.ts', 'gastos', ['GET', 'POST']],
    ['app/api/peticiones/route.ts', 'peticiones', ['GET', 'PUT', 'PATCH', 'DELETE', 'POST']],
  ] as const) {
    const text = source(path)
    for (const method of methods) assert.ok(text.includes(`export async function ${method}(req: NextRequest) {\n  const operational = await handleDraxtonOwnRequest(prisma, req, '${kind}')`), method)
    assert.equal((text.match(/if \(operational !== null\) return operational/g) || []).length, methods.length)
  }
  const proxy = source('proxy.js')
  const dispatcher = proxy.slice(proxy.indexOf('export async function proxy(request)'), proxy.indexOf('const conciliarRuntime =', proxy.indexOf('export async function proxy(request)')))
  assert.ok(dispatcher.indexOf('impersonationBoundary(request)') < dispatcher.indexOf('draxtonPersonalPageBoundary(request'))
  assert.ok(dispatcher.indexOf('draxtonPersonalPageBoundary(request') < dispatcher.indexOf('const draxtonNativeMutationAllowed'))
  assert.doesNotMatch(dispatcher, /NextResponse\.next|continueRequest\(/)
  assert.match(proxy, /Scoped ordinary Own writes are already closed by Stage/)
  assert.match(proxy, /const action = ownBodyDenied \? null : await impersonationAction\(request\)/)
  assert.match(proxy, /!acting && request\.method === 'POST'[\s\S]*?\['\/api\/admin\/clientes\/ggcc\/draxton\/guardias', '\/api\/admin\/clientes\/ggcc\/draxton\/actualizaciones'\]\.includes\(path\)/)
  const provider = source('components/impersonation/ActuationProvider.tsx')
  assert.match(provider, /window\.location\.pathname !== '\/peticiones'/)
  assert.doesNotMatch(provider, /pathname\.startsWith\('\/peticiones'\)/)
  assert.equal((source('components/PublicRuntimeProviders.tsx').match(/<ActuationProvider>/g) || []).length, 1)
  assert.equal((source('components/PublicRuntimeProviders.tsx').match(/<ImpersonationBanner\s*\/>/g) || []).length, 1)
  assert.match(source('components/RootRuntimeSurface.tsx'), /if \(admin\) return <>{children}<\/>/)
  assert.match(source('components/RootRuntimeSurface.tsx'), /return <PublicRuntimeProviders/)
  assert.doesNotMatch(source('app/empleado/layout.tsx'), /<ActuationProvider|<ImpersonationBanner\s*\/>/)
  assert.match(source('lib/area4/draxton-page-server.ts'), /area4\/staging\/draxton-pages\/v1/)
  assert.doesNotMatch(source('lib/area4/draxton-operational.ts'), /mutateDraxtonOwn|DRAXTON_PRODUCTION_BINDING_HASH|draxtonProductionEnvironment/)
})

test('OWN14 · revalidación lee ledger global fresco antes de business; cuatro APIs administrativas Stage conservan su contrato', async () => {
  for (const kind of ['gastos', 'peticiones'] as const) {
    const rig = ownRig({ ledgerDrift: true })
    const response = await rig.wrappers(kind).GET(rig.request(kind === 'gastos' ? '/api/empleado/gastos' : '/api/peticiones'))
    assert.equal(response.status, 403); ownNoDispatch(rig, 1)
    assert.equal(rig.counts.employee, 0); assert.equal(rig.counts.nativeLedger, 2)
  }
  for (const surface of DRAXTON_PAGE_SURFACES) {
    const rig = ownRig({ ordinary: true })
    const authorization = await rig.server.authorizeDraxtonOperationalRequest(rig.database, rig.request(surface.api, 'GET', null), 'lectura')
    assert.equal(authorization.ok, true); ownNoDispatch(rig)
    if (surface.editable) {
      const write = ownRig({ ordinary: true })
      assert.equal((await write.server.authorizeDraxtonOperationalRequest(write.database, write.request(surface.api, 'POST', null), 'escritura')).ok, true)
      ownNoDispatch(write)
    }
  }
})

// B1 native-identity additions: synthetic source/IO tests only; never live acceptance.
const ownB1NativeActingFailures: OwnRigOptions[] = [
  { noSession: true }, { wrongType: true }, { noScope: true },
  { noSession: true, noScope: true }, { wrongType: true, noScope: true },
  { ordinary: true, nativeActing: true }, { ordinary: true, nativeActing: true, noScope: true },
  { ordinary: true, nativeActing: true, wrongType: true }, { ordinary: true, nativeActing: true, noSession: true },
  { ordinary: true, nativeActing: true, wrongType: true, noScope: true },
]

test('OWN14B1 · JWT nativo acting + MAC ausente: missing-session/wrong-type/scope-null jamás abren wrappers legacy', async () => {
  for (const options of ownB1NativeActingFailures) for (const kind of ['gastos', 'peticiones'] as const) {
    const rig = ownRig(options)
    const req = rig.request(kind === 'gastos' ? '/api/empleado/gastos' : '/api/peticiones', 'GET', null)
    assert.equal(req.headers.has('x-io-impersonation-context'), false)
    assert.equal(req.headers.has('x-io-acting-session'), false)
    assert.ok(rig.token.impersonation)
    const response = await rig.wrappers(kind).GET(req)
    assert.equal(response.status, 403)
    assert.equal(rig.counts.token, 1, 'native decode precedes every legacy early-null path')
    assert.equal(rig.counts.nativeLedger, 0, 'no live authority without session projection and MAC')
    ownNoDispatch(rig)
    assert.doesNotMatch(JSON.stringify(await response.json()), /SYNTHETIC_PRIVATE|SYNTHETIC_NATIVE/)
  }
  for (const options of ownB1NativeActingFailures) {
    const rig = ownRig(options)
    const authorization = await rig.server.authorizeDraxtonOperationalRequest(rig.database,
      rig.request(DRAXTON_PAGE_SURFACES[0].api, 'GET', null), 'lectura')
    assert.equal(authorization.ok, false); assert.equal(authorization.response.status, 403)
    assert.equal(rig.counts.token, 1); ownNoDispatch(rig)
  }
})

test('OWN14B2 · shell consulta JWT nativo antes de requireAuth/scope-null y no fabrica una identidad acting', async () => {
  for (const options of ownB1NativeActingFailures) for (const path of ['/empleado', '/empleado/gastos', '/empleado/nominas']) {
    const rig = ownRig(options); rig.request(path, 'GET', null)
    const tree = await ownLayout(rig)({ children: 'synthetic child' })
    assert.equal(tree.props.role, 'alert')
    assert.equal(rig.counts.token, 1); assert.equal(rig.counts.nativeLedger, 0)
    ownNoDispatch(rig)
  }
  // A valid MAC plus native JWT still cannot replace a missing session impersonation projection.
  for (const noScope of [false, true]) {
    const rig = ownRig({ ordinary: true, nativeActing: true, noScope }); rig.request('/empleado')
    assert.equal((await ownLayout(rig)({ children: 'synthetic child' })).props.role, 'alert')
    assert.equal(rig.counts.nativeLedger, 0); ownNoDispatch(rig)
  }
})

test('OWN14B3 · decode nulo con cookie nativa/chunks o decode lanzado deniega antes de legacy/session', async () => {
  for (const options of [{ ordinary: true, noToken: true, noScope: true },
    { ordinary: true, tokenError: true, noScope: true },
    { ordinary: true, tokenError: true, noCookie: true, noSession: true }]) {
    for (const chunked of [false, true]) {
      const api = ownRig(options); const req = api.request('/api/peticiones', 'GET', null)
      if (chunked && !options.noCookie) req.cookies.getAll = () => [{ name: '__Secure-next-auth.session-token.0', value: 'SYNTHETIC-JWE-CHUNK' }]
      assert.equal((await api.wrappers('peticiones').GET(req)).status, 403)
      assert.equal(api.counts.session, 0); assert.equal(api.counts.token, 1); ownNoDispatch(api)
      const shell = ownRig(options); const shellReq = shell.request('/empleado', 'GET', null)
      if (chunked && !options.noCookie) shellReq.cookies.getAll = () => [{ name: '__Secure-next-auth.session-token.0', value: 'SYNTHETIC-JWE-CHUNK' }]
      assert.equal((await ownLayout(shell)({ children: 'synthetic child' })).props.role, 'alert')
      assert.equal(shell.counts.session, 0); assert.equal(shell.counts.token, 1); ownNoDispatch(shell)
    }
  }
  for (const shellMode of [false, true]) {
    const rig = ownRig({ ordinary: true, noToken: true, noCookie: true, noScope: true })
    const req = rig.request(shellMode ? '/empleado' : '/api/peticiones', 'GET', null, { authorization: 'Bearer SYNTHETIC-UNDECODABLE' })
    if (shellMode) assert.equal((await ownLayout(rig)({ children: 'synthetic child' })).props.role, 'alert')
    else assert.equal((await rig.wrappers('peticiones').GET(req)).status, 403)
    assert.equal(rig.counts.session, 0); ownNoDispatch(rig)
  }
})

test('OWN14B4 · ordinary/no-scope y token realmente ausente conservan null/legacy y requireAuth originales', async () => {
  for (const missingToken of [false, true]) for (const patch of [{ noScope: true }, { noSession: true }, { wrongType: true }]) {
    const options = { ordinary: true, noToken: missingToken, noCookie: missingToken, ...patch }
    const direct = ownRig(options)
    assert.equal(await direct.operational.handleDraxtonOwnRequest(direct.database, direct.request('/api/peticiones', 'GET', null), 'peticiones'), null)
    assert.equal(direct.counts.token, 1); ownNoDispatch(direct)
    const api = ownRig(options)
    assert.equal((await api.wrappers('peticiones').GET(api.request('/api/peticiones', 'GET', null))).status, 401)
    assert.equal(api.counts.legacySession, 1)
    for (const key of ['legacyBusiness', 'business', 'body', 'clone', 'tx', 'upload', 'ocr', 'graph'] as const) assert.equal(api.counts[key], 0)
    const shell = ownRig(options); shell.request('/empleado', 'GET', null)
    const tree = await ownLayout(shell)({ children: 'synthetic child' })
    assert.equal(shell.counts.legacySession, 1, 'the original requireAuth seam remains the ordinary authority')
    if ('noScope' in patch) {
      assert.equal(tree.props.restricted, false)
      assert.equal(shell.counts.legacyBusiness, 1, 'ordinary shell retains the admin-panel access lookup')
    } else assert.equal(tree.props.role, 'alert')
    assert.equal(shell.counts.token, 1); assert.equal(shell.counts.nativeLedger, 0); assert.equal(shell.counts.tx, 0)
  }
})

test('OWN14B5 · shell acting válido reusa un solo decodedToken y exige ledger nativo vivo', async () => {
  for (const path of ['/empleado', '/empleado/gastos', '/empleado/nominas']) {
    const rig = ownRig(); rig.request(path)
    assert.equal((await ownLayout(rig)({ children: 'synthetic child' })).props.restricted, true)
    assert.equal(rig.counts.token, 1); assert.equal(rig.counts.nativeLedger, 1); ownNoDispatch(rig)
  }
  for (const ledger of ['missing', 'closed', 'expired', 'fingerprint', 'actor', 'target', 'error'] as const) {
    const rig = ownRig({ ledger }); rig.request('/empleado')
    assert.equal((await ownLayout(rig)({ children: 'synthetic child' })).props.role, 'alert')
    assert.equal(rig.counts.token, 1); assert.ok(rig.counts.nativeLedger > 0); ownNoDispatch(rig)
  }
})

test('OWN14B6 · E0 proxy sin stale header: métodos no-GET y Server Actions deniegan sin body/clone/legacy/business/tx', async () => {
  for (const path of ['/empleado', '/empleado/gastos', '/peticiones', '/api/empleado/gastos', '/api/peticiones']) {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']) for (const contentType of ['application/json', 'multipart/form-data; boundary=synthetic']) {
      const rig = ownRig(); const proxy = ownProxy(rig)
      const req = rig.request(path, method, {}, { 'content-type': contentType })
      assert.equal(req.headers.has('x-io-acting-session'), false, 'isolate method E0 rather than stale-header rejection')
      assert.equal((await proxy.impersonationBoundary(req)).response.status, 403)
      ownNoDispatch(rig)
    }
    const rig = ownRig(); const proxy = ownProxy(rig)
    const req = rig.request(path, 'POST', {}, { 'next-action': 'synthetic', 'content-type': 'application/json' })
    assert.equal(req.headers.has('x-io-acting-session'), false)
    assert.equal((await proxy.impersonationBoundary(req)).response.status, 403); ownNoDispatch(rig)
  }
})

test('OWN14B7 · counters de límites IO tienen controles positivos; captura es campo propio permitido, no claim sin attachments', async () => {
  const calibration = ownRig()
  await assert.rejects(calibration.legacyDatabase.gasto.findMany({}))
  await assert.rejects(calibration.uploadBoundary())
  await assert.rejects(calibration.fetchBoundary('https://synthetic.example.test/api/tickets/1/ocr'))
  await assert.rejects(calibration.fetchBoundary('https://graph.microsoft.com/synthetic'))
  assert.equal(calibration.counts.legacyBusiness, 1)
  assert.equal(calibration.counts.upload, 1); assert.equal(calibration.counts.ocr, 1); assert.equal(calibration.counts.graph, 2)
  assert.equal(calibration.counts.tx, 0, 'controls invoke injected IO only, never network or a business transaction')
  for (const ordinary of [false, true]) {
    const rig = ownRig({ ordinary })
    assert.equal(rig.operational.draxtonOwnPeticionSelect.captura, true)
    const response = await rig.wrappers('peticiones').GET(rig.request('/api/peticiones', 'GET', ordinary ? null : {}))
    assert.equal(response.status, 200)
    const result = await response.json()
    assert.equal(result.peticiones[0].captura, '/synthetic-own-capture.png', 'preserve the allowed Own capture DTO/UI field')
    for (const key of ['body', 'clone', 'legacySession', 'legacyBusiness', 'upload', 'ocr', 'graph'] as const) assert.equal(rig.counts[key], 0)
  }
})
