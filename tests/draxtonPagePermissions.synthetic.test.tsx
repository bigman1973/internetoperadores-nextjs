import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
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
function Providers({ children, acting = false, restricted = true }: { children: React.ReactNode; acting?: boolean; restricted?: boolean }) {
  return <AppRouterContext.Provider value={router}>
    <PathnameContext.Provider value={DRAXTON_PAGE_SURFACES[0].path}>
      <SearchParamsContext.Provider value={new URLSearchParams()}>
        <PathParamsContext.Provider value={{}}>
          <SessionProvider session={session} refetchInterval={0} refetchOnWindowFocus={false}>
            <Scope.DraxtonPageScopeProvider restricted={restricted}>
              <Roles.RoleProvider userRole="VISOR" userRoles={['VISOR']} isArea4Owner={false} userId={5}
                initialPermissions={syntheticGrants()} initialPermissionsLoaded permissionsAdopted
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
const render = (element: React.ReactNode, options: { acting?: boolean; restricted?: boolean } = {}) =>
  renderToStaticMarkup(<Providers {...options}>{element}</Providers>)
const hrefs = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map(match => match[1].replaceAll('&amp;', '&')).sort()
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
    ['app/admin/clientes/ggcc/draxton/organigrama/page.tsx', orgDisplay],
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

test('SSR04 · portal real limitado sólo siete destinos propios/Draxton, sin hermanos ni avisos y cero llamadas', t => {
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => { calls++; throw new Error('limited portal must not fetch') })
  const html = render(<EmpleadoPage />)
  assert.deepEqual(hrefs(html), expectedPages)
  assert.doesNotMatch(html, /Avisos|Proyectos|Imputaciones|Nóminas|Censos|CRM|0,00|0\.00|€|Cargando avisos/i)
  assert.doesNotMatch(html, economicLinks)
  assert.equal(calls, 0)
  // A display seed controls presentation only; server tests separately bind identity and ACL.
  assert.match(source('components/admin/DraxtonPageScope.tsx'), /Every route\/API resolves the live marker and ACL again/)
})

test('SSR05 · menú interactivo real colapsado: grupos autorizados y marca permitida; Scope false conserva otros perfiles', t => {
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => { calls++; throw new Error('menu SSR must not fetch') })
  const menu = <InteractiveAdminSidebarMenu user={{ name: 'Cuenta de prueba', email: '', role: 'VISOR' }} financeEnvironment="staging" conciliarEnabled menuPresentation="ordenado" />
  const html = render(menu)
  assert.deepEqual(hrefs(html), [DRAXTON_PAGE_SURFACES[0].path], 'los grupos empiezan colapsados, no hay prueba de siete links visibles aquí')
  assert.match(html, /Clientes/)
  assert.match(html, /Mi espacio/)
  assert.doesNotMatch(html, /Dinero|Herramientas|Dashboard|href="\/admin"|href="\/admin\/crm"/)
  assert.doesNotMatch(html, economicLinks)
  const actingHtml = render(menu, { acting: true })
  assert.deepEqual(hrefs(actingHtml), [DRAXTON_PAGE_SURFACES[0].path])
  assert.match(actingHtml, /Mi espacio/)
  const other = render(<InteractiveAdminSidebarMenu user={{ name: 'Cuenta de prueba', email: '', role: 'VISOR' }} financeEnvironment="production" menuPresentation="agrupado" />, { restricted: false })
  assert.ok(hrefs(other).includes('/admin'), 'Scope false no sustituye la marca original')
  assert.equal(calls, 0)
})

test('SSR06 · menú de empleado limitado: siete hojas exactas, sin padres ni hermanos y página activa', t => {
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => { calls++; throw new Error('limited employee menu must not fetch') })
  const menu = <EmpleadoSidebar canAccessAdmin={false} user={{ name: 'Cuenta de prueba', email: '', role: 'VISOR' }} />
  const html = render(menu)
  assert.deepEqual(hrefs(html), expectedPages)
  assert.doesNotMatch(html, economicLinks)
  assert.doesNotMatch(html, /href="(?:\/admin|\/admin\/clientes|\/admin\/clientes\/ggcc\/draxton)"|Revisar gastos|Avisos|Nóminas|Imputaciones/)
  const activePath = DRAXTON_PAGE_SURFACES[1].path
  const activeHtml = render(<PathnameContext.Provider value={activePath}>{menu}</PathnameContext.Provider>)
  const activeLink = [...activeHtml.matchAll(/<a\b[^>]*>/g)].map(match => match[0]).find(tag => tag.includes(`href="${activePath}"`))
  assert.ok(activeLink)
  assert.match(activeLink, /aria-current="page"/)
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
