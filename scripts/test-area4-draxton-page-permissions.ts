import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import ts from 'typescript'
import * as payrollContract from '../lib/area4/draxton-page-contract'
import * as actingPolicy from '../lib/impersonation-policy'
import {
  DRAXTON_PAGE_ACL_ROWS, DRAXTON_PAGE_GRANTS, DRAXTON_PAGE_PROFILE, DRAXTON_PAGE_SURFACES,
  DRAXTON_OWN_PAGES, draxtonPageAllows, draxtonPagePath, draxtonApiCapability,
  draxtonActingReadAllows, draxtonHasIdentitySelector, draxtonOwnPermissionsRead,
  draxtonStageEnvironment, draxtonExactAcl,
} from '../lib/area4/draxton-page-contract'
import {
  draxtonPageRevision, draxtonPersonalProfileValid, readDraxtonPageScope,
  draxtonScopeCapability, DRAXTON_PAGE_AUDIT_ORIGIN,
  type DraxtonPageDatabase,
} from '../lib/area4/draxton-page-server'
import * as operational from '../lib/area4/draxton-operational'
import { hasAccess } from '../components/admin/sidebar-access-evaluator'
import {
  filterAuthorizedSidebarNavigation, isSidebarNavigationGroup,
  type SidebarNavigationEntry, type SidebarNavigationItem,
} from '../components/admin/sidebar-navigation'

// Offline synthetic tests only. No PrismaClient, connection, session, env changes or real user data.
const root = fileURLToPath(new URL('../', import.meta.url))
const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const pages = [...DRAXTON_PAGE_SURFACES, ...DRAXTON_OWN_PAGES].map(page => page.path).sort()
const closed = { lectura: false, escritura: false, confirmar: false, exportar: false }
const grants = () => [
  ...DRAXTON_PAGE_GRANTS.map(grant => ({ ...grant })),
  ...Array.from({ length: 116 }, (_, i) => ({ codigo: `synthetic.denied.${String(i).padStart(3, '0')}`, ...closed })),
]
const uuid = '00000000-0000-4000-8000-000000000001'
const date = new Date('2026-12-21T09:00:00.000Z')
// A noncredential string used exclusively by pure predicates / in-memory application adapters.
const fakeStage = {
  FINANCE_STAGING_SANDBOX: '1', VERCEL_ENV: 'preview',
  DATABASE_URL: 'postgresql://io_staging_finanzas:FAKE-NOT-A-CREDENTIAL@yamanote.proxy.rlwy.net:34880/io_staging_finanzas?sslmode=require',
}
const forbidden = /cost|precio|price|tarifa|importe|salari|salary|n[oó]mina|payroll|devengado|margen|saldo|balance|factur|billing|billable|imputa|horas|factorconversion|basecotizacion|^rate/i
function assertNoEconomy(value: unknown): void {
  if (Array.isArray(value)) { value.forEach(assertNoEconomy); return }
  if (!value || typeof value !== 'object' || value instanceof Date) return
  for (const [key, child] of Object.entries(value)) {
    assert.equal(forbidden.test(key.replace(/[_-]/g, '')), false, `clave prohibida: ${key}`)
    assertNoEconomy(child)
  }
}
const secrets = { costeHora: 987.25, importe: 432.5, tarifa: 765.75, nomina: { salario: 123.5 }, horasFacturables: 99, imputaciones: [{ saldo: 77 }] }
const personal = () => ({
  ...secrets, id: uuid, contratoDraxtonId: uuid, empleadoId: uuid, porcentajeDedicacion: 25,
  nivelTecnico: 2, rol: 'Técnico de prueba', funciones: 'Soporte sintético', fechaInicio: date,
  fechaFin: null, activo: true, notas: null,
  empleado: { ...secrets, id: uuid, nombreCompleto: 'Cuenta de prueba', categoria: 'Prueba', departamento: 'Prueba', estado: 'ACTIVO' },
  contratoDraxton: { ...secrets, id: uuid, titulo: 'Contrato sintético', tipo: 'Prueba', modalidadContrato: 'horas' },
  tareas: [{ ...secrets, id: uuid, personalContratoId: uuid, descripcion: 'Tarea sintética', completada: false, orden: 1 }],
})
const tecnico = () => ({ ...secrets, id: uuid, empleado: { ...secrets, nombreCompleto: 'Cuenta de prueba' } })
const asignacion = () => ({ ...secrets, id: uuid, tecnicoId: uuid, semanaInicio: date, semanaFin: date, notas: null, tecnico: tecnico() })
const incidencia = () => ({ ...secrets, id: uuid, configId: uuid, asignacionId: null, fechaHora: date, resumen: 'Incidencia sintética', descripcion: null,
  avisadoPor: 'Cuenta de prueba', departamento: null, zonaAfectada: null, urgencia: 'inmediata', estado: 'abierta',
  tipoResolucion: null, fechaResolucion: null, detalleResolucion: null, escaladoInterno: false, escaladoCliente: false,
  detalleEscalado: null, categoria: null, planta: null, horaInicio: null, horaFin: null })
const plan = () => ({ ...secrets, id: uuid, titulo: 'Plan sintético', descripcion: null, prioridad: 'normal', estado: 'pendiente', fechaPropuesta: date,
  servidoresAfectados: null, plantasAfectadas: null, solicitadoPor: null, tecnicoAsignado: null, notas: null })
const ejecucion = () => ({ ...secrets, id: uuid, planificacionId: null, fecha: date, tecnicoId: null, tecnicoNombre: null, descripcion: 'Prueba', tipo: 'remoto', plantasAfectadas: null })
const org = () => ({ ...secrets, id: uuid, nombre: 'Cuenta de prueba', rol: 'Prueba', tipoEntidad: 'interno', empresa: null,
  ubicacion: 'Prueba', departamento: null, esColaborador: false, especialidad: null, reportaAId: null, orden: 1 })
const db = (value: object) => value as unknown as operational.DraxtonOperationalDatabase
function leaves(tree: readonly SidebarNavigationEntry[]): string[] {
  const visit = (node: SidebarNavigationItem): SidebarNavigationItem[] => [node, ...(node.subitems || []).flatMap(visit)]
  return tree.flatMap(entry => isSidebarNavigationGroup(entry) ? entry.children.flatMap(visit) : visit(entry))
    .filter(node => !node.containerOnly).map(node => node.href).sort()
}

test('01 · ocho páginas exactas; Finanzas, CRM, Dashboard, vecinos, herramientas y alias A5 denegados', () => {
  assert.equal(pages.length, 8)
  pages.forEach(path => assert.equal(draxtonPageAllows(path), true))
  assert.equal(draxtonPageAllows('/empleado/nominas'), true)
  const denied = ['/admin', '/admin/clientes', '/admin/crm', '/admin/finanzas/clientes/ggcc-draxton',
    '/admin/clientes/ggcc/draxton/finanzas', '/admin/clientes/ggcc/draxton', '/admin/clientes/ggcc/draxton/informes',
    '/admin/clientes/ggcc/draxton/kpis', '/admin/clientes/ggcc/draxton/proyectos', '/admin/clientes/ggcc/draxton/seguimiento',
    '/admin/sistemas', '/admin/configuracion', '/empleado/tickets', '/empleado/nominas/', '/empleado/nominas/extra',
    '/empleado/Nominas', '/empleado/%6eominas', '/admin/empleados/nominas', '/admin/gastos-extras']
  for (const path of denied) assert.equal(draxtonPageAllows(path), false, path)
  for (const path of [pages[0] + '/extra', pages[0] + '-extra', pages[0] + '/', '/%61dmin/clientes/ggcc/draxton/personal',
    '//admin/clientes/ggcc/draxton/personal', '/admin/../admin/clientes/ggcc/draxton/personal', '/empleado\\gastos', '/empleado#x']) {
    assert.equal(draxtonPageAllows(path), false, path)
  }
  assert.equal(draxtonPagePath('/empleado?pagina=2'), '/empleado')
})

test('02 · cuatro GET DTO, sólo dos POST V/E, contratos propios y selectores cerrados', () => {
  for (const surface of DRAXTON_PAGE_SURFACES) {
    assert.deepEqual(draxtonApiCapability(surface.api, 'GET'), { code: surface.code, capability: 'lectura' })
    assert.equal(draxtonApiCapability(surface.api, 'POST') !== null, surface.editable)
    for (const method of ['HEAD', 'OPTIONS', 'PUT', 'PATCH', 'DELETE', 'get']) assert.equal(draxtonApiCapability(surface.api, method), null)
    assert.equal(draxtonApiCapability(surface.api + '/extra', 'GET'), null)
  }
  for (const method of ['GET', 'POST', 'PUT', 'DELETE']) assert.equal(draxtonApiCapability('/api/peticiones', method)?.code, 'empleado.peticiones')
  assert.equal(draxtonApiCapability('/api/admin/peticiones', 'GET'), null)
  for (const method of ['GET', 'POST']) assert.deepEqual(draxtonApiCapability('/api/empleado/gastos', method), { code: 'empleado.portal', capability: 'lectura' })
  for (const path of ['/api/empleado/gastos/clientes', '/api/empleado/usuarios', '/api/empleado/alertas', '/api/admin/finanzas/clientes/ggcc-draxton']) assert.equal(draxtonApiCapability(path, 'GET'), null)
  for (const selector of ['as', 'empleado', 'empleadoId', 'usuario_id', 'user-id', 'actorId', 'targetId', 'verComo', 'view_as', 'impersonate']) {
    assert.equal(draxtonHasIdentitySelector(new URLSearchParams([[selector, '999']])), true)
  }
  assert.equal(draxtonHasIdentitySelector(new URLSearchParams('page=1&limit=25')), false)
  assert.equal(draxtonOwnPermissionsRead('/api/admin/permisos', 'GET', new URLSearchParams('action=usuario&usuarioId=5'), 5), true)
  for (const query of ['action=usuario&usuarioId=7', 'action=usuario&usuarioId=5&as=5', 'action=usuarios&usuarioId=5']) {
    assert.equal(draxtonOwnPermissionsRead('/api/admin/permisos', 'GET', new URLSearchParams(query), 5), false)
  }
})

test('03 · actuación ocho páginas y GET propios exactos; vecinos, HEAD y toda escritura fuera', () => {
  for (const surface of DRAXTON_PAGE_SURFACES) {
    assert.equal(draxtonActingReadAllows(surface.path, 'GET', new URLSearchParams()), true)
    assert.equal(draxtonActingReadAllows(surface.path, 'GET', new URLSearchParams('_rsc=synthetic-1')), true)
    assert.equal(draxtonActingReadAllows(surface.api, 'GET', new URLSearchParams()), true)
    for (const query of ['_rsc=a&_rsc=b', '_rsc=', '_rsc=a&as=5', '_rsc=a/b', 'page=1', 'section=all']) assert.equal(draxtonActingReadAllows(surface.path, 'GET', new URLSearchParams(query)), false)
    for (const query of ['_rsc=a', 'anio=2026', 'section=all', 'as=5']) assert.equal(draxtonActingReadAllows(surface.api, 'GET', new URLSearchParams(query)), false)
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']) {
      assert.equal(draxtonActingReadAllows(surface.api, method, new URLSearchParams()), false)
      assert.equal(draxtonActingReadAllows(surface.path, method, new URLSearchParams()), false)
    }
    assert.equal(draxtonActingReadAllows(surface.path + '/extra', 'GET', new URLSearchParams()), false)
  }
  for (const path of [...DRAXTON_OWN_PAGES.map(p => p.path), '/api/peticiones', '/api/empleado/gastos']) {
    assert.equal(draxtonActingReadAllows(path, 'GET', new URLSearchParams()), true)
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']) assert.equal(draxtonActingReadAllows(path, method, new URLSearchParams()), false)
    assert.equal(draxtonActingReadAllows(path + '/extra', 'GET', new URLSearchParams()), false)
    assert.equal(draxtonActingReadAllows(path, 'GET', new URLSearchParams('as=5')), false)
  }
  for (const path of ['/api/empleado/alertas', '/admin/clientes/ggcc/draxton/informes']) {
    assert.equal(draxtonActingReadAllows(path, 'GET', new URLSearchParams()), false)
  }
  // Payroll is independent of the pre-existing own expense/petition query contracts.
  const page = '/empleado/nominas'
  const list = '/api/empleado/nominas'
  const document = `${list}/documento/ABcd!_.~-`
  assert.equal(draxtonActingReadAllows(page, 'GET', new URLSearchParams('_rsc=synthetic-1')), true)
  for (const query of ['_rsc=', '_rsc=a&_rsc=b', '_rsc=a&as=5', '_rsc=a/b', 'offset=0', 'page=1']) {
    assert.equal(draxtonActingReadAllows(page, 'GET', new URLSearchParams(query)), false, query)
  }
  for (const query of ['', 'offset=0', 'offset=1', 'offset=99999', 'offset=100000']) {
    assert.equal(draxtonActingReadAllows(list, 'GET', new URLSearchParams(query)), true, query)
  }
  for (const query of ['offset=', 'offset=00', 'offset=01', 'offset=-1', 'offset=100001', 'offset=1.0', 'offset=1e2',
    'offset=%2B1', 'offset=+1', 'offset=0%0A', 'offset=0&offset=0', 'Offset=0', 'page=1', 'limit=50', '_rsc=a',
    'as=5', 'empleadoId=5', 'targetId=5', 'offset=0&x=']) {
    assert.equal(draxtonActingReadAllows(list, 'GET', new URLSearchParams(query)), false, query)
  }
  for (const id of ['ABcd', 'Ab09!_.~-', 'a'.repeat(4), 'a'.repeat(220)]) {
    assert.equal(draxtonActingReadAllows(`${list}/documento/${id}`, 'GET', new URLSearchParams()), true, id)
  }
  for (const query of ['offset=0', '_rsc=a', 'as=5', 'usuarioId=5', 'download=1', 'x=']) {
    assert.equal(draxtonActingReadAllows(document, 'GET', new URLSearchParams(query)), false, query)
  }
  for (const path of [list, document]) {
    assert.deepEqual(draxtonApiCapability(path, 'GET'), { code: 'empleado.portal', capability: 'lectura' })
    for (const method of ['HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE', 'get']) {
      assert.equal(draxtonApiCapability(path, method), null, `${method} ${path}`)
      assert.equal(draxtonActingReadAllows(path, method, new URLSearchParams()), false, `${method} ${path}`)
    }
  }
  for (const path of [list + '/', list + '/extra', list + '/Documento/ABcd', '/api/empleado/Nominas',
    '/api/empleado/%6eominas', '/api/empleado//nominas', '/api/admin/nominas/download/ABcd',
    list + '/download/ABcd', ...['', 'abc', 'a'.repeat(221), 'abcé', 'abc ', 'abc+', '%41Bcd', 'ABcd/extra', 'ABcd/', 'ABcd\n']
      .map(id => `${list}/documento/${id}`)]) {
    assert.equal(draxtonApiCapability(path, 'GET'), null, path)
    assert.equal(draxtonActingReadAllows(path, 'GET', new URLSearchParams()), false, path)
  }
})

test('04 · predicado puro: Stage, adopción, marcador, revisión/auditoría, áreas activas y ACL exacta', () => {
  const acl = grants()
  assert.equal(acl.length, DRAXTON_PAGE_ACL_ROWS)
  assert.equal(draxtonExactAcl(acl), true)
  assert.deepEqual([acl.filter(g => g.lectura).length, acl.filter(g => g.escritura).length, acl.filter(g => g.confirmar).length, acl.filter(g => g.exportar).length], [6, 3, 0, 0])
  const base = { userId: 5, activo: true, permisosArea4Vivos: true, perfilAsignado: DRAXTON_PAGE_PROFILE, grants: acl }
  const revision = draxtonPageRevision(base)
  const input = { ...base, positiveAreasActive: true, revision, audited: { revision, usuarioId: 5, perfilAsignado: DRAXTON_PAGE_PROFILE } }
  assert.equal(draxtonPersonalProfileValid(input, fakeStage), true)
  for (const patch of [{ userId: 9 }, { activo: false }, { permisosArea4Vivos: false }, { perfilAsignado: 'area4:draxton-pages:v2' },
    { perfilAsignado: null }, { positiveAreasActive: false }, { revision: '0'.repeat(64) }, { audited: null },
    { audited: { ...input.audited, usuarioId: 7 } }, { audited: { ...input.audited, perfilAsignado: 'invalid' } },
    { grants: acl.slice(1) }, { grants: [...acl.slice(0, -1), acl[0]] }, { grants: acl.map((g, i) => i === 6 ? { ...g, lectura: true } : g) }]) {
    assert.equal(draxtonPersonalProfileValid({ ...input, ...patch }, fakeStage), false)
  }
  for (const patch of [{ VERCEL_ENV: 'production' }, { FINANCE_STAGING_SANDBOX: '0' }, { IO_PRODUCTION_READ_ONLY: '1' },
    { FINANCE_DEPLOYMENT_READ_ONLY: '1' }, { DATABASE_URL: 'not-a-dsn' },
    { DATABASE_URL: fakeStage.DATABASE_URL.replace('34880', '5432') }, { DATABASE_URL: fakeStage.DATABASE_URL.replace('yamanote.proxy.rlwy.net', 'invalid.test') },
    { DATABASE_URL: fakeStage.DATABASE_URL.replace('/io_staging_finanzas?', '/wrong?') },
    { DATABASE_URL: fakeStage.DATABASE_URL.replace(':FAKE-NOT-A-CREDENTIAL', '') },
    { DATABASE_URL: fakeStage.DATABASE_URL + '#synthetic' }, { DATABASE_URL: fakeStage.DATABASE_URL + '&sslmode=require' },
    { DATABASE_URL: fakeStage.DATABASE_URL + '&schema=public' }]) {
    assert.equal(draxtonPersonalProfileValid(input, { ...fakeStage, ...patch }), false)
  }
  const scope = { userId: 5, valid: false, email: '', revision, grants: acl }
  assert.equal(draxtonScopeCapability(scope, DRAXTON_PAGE_SURFACES[0].code, 'lectura'), false)
  assert.equal(draxtonScopeCapability({ ...scope, valid: true }, DRAXTON_PAGE_SURFACES[2].code, 'escritura'), false)
})

test('05 · revisión canónica e invariante; lector scope usa ids/select mínimo y sólo metadata auditada', async () => {
  const base = { userId: 5, activo: true, permisosArea4Vivos: true, perfilAsignado: DRAXTON_PAGE_PROFILE, grants: grants() }
  const revision = draxtonPageRevision(base)
  assert.match(revision, /^[a-f0-9]{64}$/)
  assert.equal(draxtonPageRevision({ ...base, grants: [...base.grants].reverse().map(g => ({ ...g, ignored: 'synthetic' })) }), revision)
  assert.notEqual(draxtonPageRevision({ ...base, userId: 7 }), revision)
  assert.notEqual(draxtonPageRevision({ ...base, grants: base.grants.map((g, i) => i === 6 ? { ...g, escritura: true } : g) }), revision)
  const calls: string[] = []
  const fake = {
    $queryRaw: async function(this: DraxtonPageDatabase, query: import('@prisma/client').Prisma.Sql): Promise<unknown[]> {
      assert.match(query.sql, /ORDER BY created_at DESC LIMIT 1/)
      assert.deepEqual(query.values, [5, 5, DRAXTON_PAGE_AUDIT_ORIGIN, 5])
      // Bind to each spread fixture, so negative delegate overrides remain effective.
      const user = await this.usuarioAdmin.findUnique({ where: { id: 5 },
        select: { id: true, activo: true, email: true, perfilAsignado: true, permisosArea4Vivos: true } })
      const latest = await this.auditoriaPermisosArea4.findFirst({
        where: { objetivoUsuarioId: 5, operacion: 'PERMISO_CAMBIO', origen: DRAXTON_PAGE_AUDIT_ORIGIN },
        orderBy: { createdAt: 'desc' }, select: { despues: true },
      })
      // The missing-user fixture has no ACL rows; do not invoke its sentinel delegate.
      const rows = user ? await this.permisoUsuario.findMany({ where: { usuarioId: 5 },
        select: { lectura: true, escritura: true, confirmar: true, exportar: true, area: { select: { codigo: true, activo: true } } } }) : []
      return [{ user, latest, rows }]
    },
    usuarioAdmin: { findUnique: async (args: any) => {
      calls.push('user'); assert.deepEqual(args, { where: { id: 5 }, select: { id: true, activo: true, email: true, perfilAsignado: true, permisosArea4Vivos: true } })
      return { ...base, id: 5, email: '' }
    } },
    permisoUsuario: { findMany: async (args: any) => {
      calls.push('acl'); assert.deepEqual(args, { where: { usuarioId: 5 }, select: { lectura: true, escritura: true, confirmar: true, exportar: true, area: { select: { codigo: true, activo: true } } } })
      return base.grants.map(g => ({ ...g, area: { codigo: g.codigo, activo: true } }))
    } },
    auditoriaPermisosArea4: { findFirst: async (args: any) => {
      calls.push('audit'); assert.deepEqual(args, { where: { objetivoUsuarioId: 5, operacion: 'PERMISO_CAMBIO', origen: DRAXTON_PAGE_AUDIT_ORIGIN }, orderBy: { createdAt: 'desc' }, select: { despues: true } })
      return { despues: { usuarioId: 5, revision, perfilAsignado: DRAXTON_PAGE_PROFILE } }
    } },
  } as unknown as DraxtonPageDatabase
  assert.equal(await readDraxtonPageScope(fake, 9), null)
  assert.equal(calls.length, 0)
  const scope = await readDraxtonPageScope(fake, 5)
  assert.deepEqual(calls, ['user', 'audit', 'acl'])
  assert.equal(scope?.revision, revision)
  // The reader has no env parameter. Do not mutate process.env to manufacture Stage.
  assert.equal(scope?.valid, draxtonStageEnvironment())
  const nonAdopted = { ...fake, usuarioAdmin: { findUnique: async () => ({ ...base, id: 5, email: '', perfilAsignado: null }) },
    auditoriaPermisosArea4: { findFirst: async () => null } } as unknown as DraxtonPageDatabase
  assert.equal(await readDraxtonPageScope(nonAdopted, 5), null)
  const invalid = { ...fake, auditoriaPermisosArea4: { findFirst: async () => null } } as unknown as DraxtonPageDatabase
  assert.equal((await readDraxtonPageScope(invalid, 5))?.valid, false)
  for (const perfilAsignado of [null, 'synthetic-other-profile']) {
    const appliedButMarkerRemoved = { ...fake,
      usuarioAdmin: { findUnique: async () => ({ ...base, id: 5, email: '', perfilAsignado }) },
    } as unknown as DraxtonPageDatabase
    const removed = await readDraxtonPageScope(appliedButMarkerRemoved, 5)
    assert.equal(removed !== null, true, 'audit nativo impide recuperar fallback legacy')
    assert.equal(removed?.valid, false)
  }
  let missingUserAclReads = 0
  const missingUserWithAudit = { ...fake, usuarioAdmin: { findUnique: async () => null },
    permisoUsuario: { findMany: async () => { missingUserAclReads++; throw new Error('missing user ACL must not be read') } },
  } as unknown as DraxtonPageDatabase
  const missing = await readDraxtonPageScope(missingUserWithAudit, 5)
  assert.equal(missing !== null, true)
  assert.equal(missing?.valid, false)
  assert.equal(missingUserAclReads, 0)
  const failedRead = { ...fake, auditoriaPermisosArea4: { findFirst: async () => { throw new Error('SYNTHETIC_READ_FAILURE') } } } as unknown as DraxtonPageDatabase
  await assert.rejects(readDraxtonPageScope(failedRead, 5), /SYNTHETIC_READ_FAILURE/)
})

test('06 · filtro posterior a ACL original, ocho enlaces sin padre; callback denegado y otros perfiles intactos', () => {
  const access = (section: string) => hasAccess({ section, effectiveRole: 'VISOR', isSuperAdmin: false, isArea4Owner: false,
    isViewingAs: false, isViewingAsUser: false, viewAsRole: null, userRoles: ['VISOR'], viewingUser: null,
    permisosGranulares: grants(), tienePermisosGranulares: true, permissionsAdopted: true })
  const tree = filterAuthorizedSidebarNavigation('staging', access, true, 'ordenado', draxtonPageAllows)
  assert.deepEqual(leaves(tree), pages)
  assert.deepEqual(tree.map(entry => entry.name), ['Clientes', 'Mi espacio'])
  const nodes = (node: SidebarNavigationItem): SidebarNavigationItem[] => [node, ...(node.subitems || []).flatMap(nodes)]
  for (const node of tree.flatMap(entry => isSidebarNavigationGroup(entry) ? entry.children.flatMap(nodes) : nodes(entry)).filter(n => n.subitems?.length)) {
    assert.equal(node.containerOnly, true, 'el padre estructural no se convierte en enlace')
  }
  const removed = filterAuthorizedSidebarNavigation('staging', section => section !== DRAXTON_PAGE_SURFACES[0].code && access(section), true, 'ordenado', draxtonPageAllows)
  assert.deepEqual(leaves(removed), pages.filter(path => path !== DRAXTON_PAGE_SURFACES[0].path))
  assert.deepEqual(filterAuthorizedSidebarNavigation('staging', () => false, true, 'ordenado', draxtonPageAllows), [])
  const otherSurface = (href: string) => href === '/admin/crm/contactos'
  const original = filterAuthorizedSidebarNavigation('production', section => section === 'admin.crm.contactos', false, 'agrupado', otherSurface)
  const scopeFalse = false
  assert.deepEqual(filterAuthorizedSidebarNavigation('production', section => section === 'admin.crm.contactos', false, 'agrupado', href => (!scopeFalse || draxtonPageAllows(href)) && otherSurface(href)), original)
  assert.deepEqual(leaves(original), ['/admin/crm/contactos'])
})

test('07 · selects mínimos y whitelists profundas descartan extras económicos, sin ceros sustitutos', async () => {
  const selects = [operational.guardiaConfigOperationalSelect, operational.guardiaTecnicoOperationalSelect,
    operational.guardiaAsignacionOperationalSelect, operational.guardiaIncidenciaOperationalSelect,
    operational.actualizacionPlanOperationalSelect, operational.actualizacionEjecucionOperationalSelect,
    operational.personalOperationalSelect, operational.organigramaOperationalSelect]
  selects.forEach(assertNoEconomy)
  const projected = [operational.projectGuardiaConfig({ ...secrets, id: uuid, contratoId: uuid, observaciones: null } as any),
    operational.projectGuardiaTecnico(tecnico()), operational.projectGuardiaAsignacion(asignacion()),
    operational.projectGuardiaIncidencia(incidencia()), operational.projectActualizacionPlan(plan()),
    operational.projectActualizacionEjecucion(ejecucion()), operational.projectDraxtonPersonal(personal()), operational.projectDraxtonOrganigrama(org())]
  projected.forEach(assertNoEconomy)
  assert.equal((projected[0] as ReturnType<typeof operational.projectGuardiaConfig>).observaciones, null)
  assert.equal((projected[6] as ReturnType<typeof operational.projectDraxtonPersonal>).empleado.nombreCompleto, 'Cuenta de prueba')
  const service = source('lib/area4/draxton-operational.ts')
  const projections = service.slice(service.indexOf('export function projectGuardiaConfig'), service.indexOf('/** GuardiaConfig'))
  assert.doesNotMatch(projections, /\.\.\.(?:row|tarea)/)
  const safeError = operational.draxtonOperationalErrorResponse(new Error('synthetic-secret-never-serialize'))
  assert.equal(safeError.status, 500)
  assert.doesNotMatch(await safeError.text(), /synthetic-secret-never-serialize/)
})

test('08 · acciones desconocidas y payload económico rechazan 400 antes de cualquier lectura o efecto ORM', async () => {
  let touched = 0
  const trap = new Proxy({}, { get() { touched++; throw new Error('offline ORM must not be touched') } })
  const cases: Array<['guardias' | 'actualizaciones', unknown]> = [
    ['guardias', { action: 'configurarTarifas' }], ['guardias', { action: 'importar' }],
    ['guardias', { action: 'asignarSemana', tecnicoId: uuid, semanaInicio: '2026-12-21', semanaFin: '2026-12-27', tarifa: 100 }],
    ['guardias', { action: 'crearIncidencia', fechaHora: '2026-12-21T09:00:00Z', resumen: 'Prueba', avisadoPor: 'Prueba', importe: 100 }],
    ['actualizaciones', { action: 'crearEjecucion' }], ['actualizaciones', { action: 'eliminarEjecucion', ejecucionId: uuid }],
    ['actualizaciones', { action: 'actualizarEjecucion', ejecucionId: uuid, descripcion: 'Prueba', horasDedicadas: 1 }],
    ['actualizaciones', { action: 'crearPlanificacion', titulo: 'Prueba', nested: { coste: 1 } }],
    ['guardias', null], ['actualizaciones', { action: 'actualizarPlanificacion', planificacionId: uuid }],
  ]
  for (const [kind, payload] of cases) await assert.rejects(operational.mutateDraxtonOperational(db(trap), kind, payload), error => error instanceof operational.DraxtonOperationalError && error.status === 400)
  assert.equal(touched, 0)
})

test('09 · metadatos válidos preservan columnas económicas existentes por claves de update/upsert', async () => {
  const writes: string[] = []
  const moneyBefore = JSON.stringify(secrets)
  const executionRow = ejecucion()
  const fake = db({ actualizacionEjecucion: {
    findUnique: async (args: any) => { assert.deepEqual(args, { where: { id: uuid }, select: { id: true } }); return { id: uuid } },
    update: async (args: any) => {
      assert.deepEqual(args.where, { id: uuid }); assert.deepEqual(args.select, operational.actualizacionEjecucionOperationalSelect)
      assertNoEconomy(args.data); writes.push('execution')
      for (const [key, value] of Object.entries(args.data)) if (value !== undefined) (executionRow as any)[key] = value
      return executionRow
    },
  } })
  const result = await operational.mutateDraxtonOperational(fake, 'actualizaciones', { action: 'actualizarEjecucion', ejecucionId: uuid, fecha: '2026-12-21', descripcion: 'Metadato sintético', tipo: 'presencial' })
  assertNoEconomy(result)
  assert.equal(JSON.stringify(Object.fromEntries(Object.keys(secrets).map(key => [key, (executionRow as any)[key]]))), moneyBefore)
  const assignmentRow = asignacion()
  const guardiaDb = db({
    contratoDraxton: { findUnique: async (args: any) => { assert.deepEqual(args.select, { id: true }); return { id: operational.DRAXTON_GUARDIAS_CONTRACT_ID } } },
    guardiaConfig: { findUnique: async (args: any) => { assert.deepEqual(args.select, operational.guardiaConfigOperationalSelect); return { id: uuid, contratoId: operational.DRAXTON_GUARDIAS_CONTRACT_ID, observaciones: null } } },
    guardiaTecnico: { findFirst: async (args: any) => { assert.deepEqual(args.where, { id: uuid, configId: uuid, activo: true }); return { id: uuid } } },
    guardiaAsignacion: { upsert: async (args: any) => {
      assertNoEconomy(args.create); assertNoEconomy(args.update); assert.deepEqual(args.select, operational.guardiaAsignacionOperationalSelect)
      assert.equal(args.create.semanaInicio.toISOString(), '2026-12-21T00:00:00.000Z'); writes.push('assignment'); return assignmentRow
    } },
  })
  assertNoEconomy(await operational.mutateDraxtonOperational(guardiaDb, 'guardias', { action: 'asignarSemana', tecnicoId: uuid, semanaInicio: '2026-12-21', semanaFin: '2026-12-27', notas: 'Cobertura sintética' }))
  assert.equal(assignmentRow.importe, secrets.importe)
  assert.deepEqual(writes, ['execution', 'assignment'])
})

test('10 · GET Personal sólo select laboral; nóminas/costes lanzan si se intentan leer', async () => {
  const calls: string[] = []
  const fake: Record<string, unknown> = {
    personalContratoDraxton: { findMany: async (args: any) => {
      calls.push('personal'); assert.deepEqual(args, { select: operational.personalOperationalSelect, orderBy: { createdAt: 'asc' } })
      return [personal()]
    } },
  }
  for (const key of ['nomina', 'nominaEmpleado', 'costePersonal', 'empleado', 'contratoDraxton']) {
    Object.defineProperty(fake, key, { get() { throw new Error('economic delegate forbidden') } })
  }
  assertNoEconomy(await operational.readDraxtonOperational(db(fake), 'personal'))
  assert.deepEqual(calls, ['personal'])
  const route = source('app/api/admin/clientes/ggcc/draxton/personal-contrato/route.ts')
  assert.ok(route.indexOf("readDraxtonOperational(prisma, 'personal')") < route.indexOf('costeHoraActual: true'))
})

test('11 · seguridad estructural: scope inválido cerrado, POST nativo exacto antes de Stage y matriz no-payroll inmutable', () => {
  const server = source('lib/area4/draxton-page-server.ts')
  assert.match(server, /if \(!scope\.valid \|\| scope\.userId !== Number\(session\.user\.id\) \|\| draxtonHasIdentitySelector/)
  assert.match(server, /if \(identifiableActing\)/)
  assert.match(server, /!session\.impersonation \|\| context\.status !== 'valid' \|\| !draxtonActingReadAllows/)
  assert.match(server, /request\.method === 'GET' && query\.size !== 0/)
  assert.doesNotMatch(server, /request\.(?:headers|nextUrl\.searchParams)\.get\(['"](?:scope|restricted|role|userId)/)
  const proxy = source('proxy.js')
  const boundary = proxy.slice(proxy.indexOf('async function draxtonPersonalPageBoundary'), proxy.indexOf('/** Document navigations'))
  assert.match(boundary, /if \(!scope\.valid \|\| request\.headers\.has\('next-action'\)\) return deny\(\)/)
  assert.ok(boundary.indexOf('request.cookies.getAll()') < boundary.indexOf("import('@/lib/prisma')"), 'sin cookie no se inicializa Prisma')
  assert.ok(boundary.indexOf('contract.isDraxtonPageTarget') < boundary.indexOf("import('@/lib/prisma')"), 'target no nativo no inicializa el lector personal')
  assert.match(boundary, /nativeMutationAllowed: !acting && request\.method === 'POST'/)
  assert.match(boundary, /\['\/api\/admin\/clientes\/ggcc\/draxton\/guardias', '\/api\/admin\/clientes\/ggcc\/draxton\/actualizaciones'\]\.includes\(path\)/)
  assert.ok(boundary.indexOf('!scope.valid') < boundary.lastIndexOf('nativeMutationAllowed: !acting'))
  const main = proxy.slice(proxy.indexOf('export async function proxy'))
  assert.ok(main.indexOf('draxtonDecision.response') < main.indexOf("process.env.FINANCE_STAGING_SANDBOX === '1' && request.nextUrl.pathname.startsWith('/api/')"))
  assert.match(main, /\|\| draxtonNativeMutationAllowed;/)
  for (const kind of ['guardias', 'actualizaciones']) {
    const route = source(`app/api/admin/clientes/ggcc/draxton/${kind}/route.ts`)
    const post = route.slice(route.indexOf('export async function POST'))
    assert.ok(post.indexOf('operational.ok === false') < post.indexOf('mutateDraxtonOperational'))
    assert.ok(post.indexOf('searchParams.size !== 0') < post.indexOf('mutateDraxtonOperational'))
  }
  for (const method of ['POST', 'PUT', 'DELETE']) {
    const route = source('app/api/admin/clientes/ggcc/draxton/organigrama/route.ts')
    const body = route.slice(route.indexOf(`export async function ${method}`))
    assert.ok(body.indexOf('new DraxtonOperationalError(403)') < body.indexOf('getServerSession(authOptions)'))
  }
  const personalRoute = source('app/api/admin/clientes/ggcc/draxton/personal-contrato/route.ts')
  const personalPost = personalRoute.slice(personalRoute.indexOf('export async function POST'))
  assert.ok(personalPost.indexOf('new DraxtonOperationalError(403)') < personalPost.indexOf('getServerSession(authOptions)'))
  // Read-only local git comparison; no checkout, commit, network or GitHub operations.
  const baseline = execFileSync('git', ['show', '2bc12097be0ea879e446c6e76fa126558006ccf7:lib/impersonation-policy.ts'], { cwd: root, encoding: 'utf8' })
  const current = source('lib/impersonation-policy.ts')
  const module = { exports: {} as typeof actingPolicy }
  vm.runInNewContext(ts.transpileModule(baseline, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText, {
    module, exports: module.exports, URL, URLSearchParams, Date,
    require: (name: string) => {
      if (name === './area4/draxton-page-contract') return payrollContract
      throw new Error(`Uninjected dependency: ${name}`)
    },
  }, { filename: 'baseline-impersonation-policy.ts' })
  const original = module.exports
  const plain = (value: unknown) => JSON.parse(JSON.stringify(value))
  const ruleSignature = (rules: typeof actingPolicy.IMPERSONATION_ROUTE_MATRIX) => Array.from(rules, row => ({ ...plain(row), path: String(row.path) }))
  assert.deepEqual(ruleSignature(actingPolicy.IMPERSONATION_ROUTE_MATRIX.filter(row => !row.id.startsWith('employee-payroll-'))),
    ruleSignature(original.IMPERSONATION_ROUTE_MATRIX), 'todas las reglas no-payroll permanecen idénticas')
  assert.deepEqual(ruleSignature(actingPolicy.IMPERSONATION_ROUTE_MATRIX.filter(row => row.id.startsWith('employee-payroll-'))), [
    { id: 'employee-payroll-page', purpose: 'employee.self.payroll', path: '/empleado/nominas', methods: ['GET'], targetOnly: true, permission: { areas: ['empleado.portal'], required: 'lectura' } },
    { id: 'employee-payroll-list', purpose: 'employee.self.payroll', path: '/api/empleado/nominas', methods: ['GET'], targetOnly: true, permission: { areas: ['empleado.portal'], required: 'lectura' } },
    { id: 'employee-payroll-document', purpose: 'employee.self.payroll-document', path: String(/^\/api\/empleado\/nominas\/documento\/[A-Za-z0-9!_.~-]{4,220}$/), methods: ['GET'], targetOnly: true, permission: { areas: ['empleado.portal'], required: 'lectura' } },
  ], 'sólo las tres reglas propias exactas GET-only Portal V')
  const declaration = (input: string, name: string) => {
    const ast = ts.createSourceFile('impersonation-policy.ts', input, ts.ScriptTarget.Latest, true)
    const node = ast.statements.find(statement => ts.isFunctionDeclaration(statement) && statement.name?.text === name
      || ts.isVariableStatement(statement) && statement.declarationList.declarations.some(row => row.name.getText(ast) === name))
    assert.ok(node, name)
    return node.getText(ast)
  }
  for (const name of ['evaluateLiveImpersonation', 'targetHasLiveRoutePermission', 'manualMutationAllowed',
    'controlEndpointAllowed', 'ownPermissionReadAllowed', 'nextAuthAllowedDuringImpersonation', 'MANUAL_BODY_ACTIONS']) {
    assert.equal(declaration(current, name), declaration(baseline, name), `${name} permanece byteidéntico`)
  }
  for (const path of ['/api/admin/nominas/sync', '/api/admin/nominas/download/ABcd', '/api/admin/graph', '/api/empleado/mail', '/api/empleado/nominas/sync']) {
    assert.equal(actingPolicy.isSensitiveImpersonationPath(path), original.isSensitiveImpersonationPath(path), path)
  }
  for (const [path, method, query, action] of [
    ['/api/admin/finanzas/modo-facil', 'GET', '', null],
    ['/api/admin/finanzas/conciliar', 'POST', '', 'confirmar_traspasos_propios_manual'],
    ['/api/admin/finanzas/conciliar', 'POST', '', 'automatico'],
    ['/api/admin/actuar-como', 'POST', '', 'salir'], ['/api/empleado/alertas', 'HEAD', '', null],
    ['/api/admin/permisos', 'GET', 'action=usuario&usuarioId=5', null],
  ] as const) {
    assert.deepEqual(plain(actingPolicy.impersonationRouteDecision(path, method, new URLSearchParams(query), 5, action)),
      plain(original.impersonationRouteDecision(path, method, new URLSearchParams(query), 5, action)))
  }
  assert.match(source('components/admin/DraxtonPageScope.tsx'), /Presentation seed only/)
  assert.match(source('lib/area4/draxton-page-apply.ts'), /Prisma\.sql`SELECT[^`]+LIMIT 1`/)
})

test('12 · gastos propios: identidad fresca, selectors/terceros cerrados, mínimo/paginación y POST legacy sin invocarlo', () => {
  const route = source('app/api/empleado/gastos/route.ts')
  const branch = route.slice(route.indexOf('if (pageScope !== null)'), route.indexOf('const { searchParams }'))
  assert.match(branch, /!pageScope\.valid \|\| session\.impersonation \|\| draxtonHasIdentitySelector\(query\)/)
  assert.match(branch, /!\['page', 'limit'\]\.includes\(key\)/)
  assert.match(branch, /const where = \{ empleadoId: pageScope\.email \}/)
  assert.match(branch, /select: \{ id: true, email: true \}/)
  assert.match(branch, /take: limit,[\s\S]*select: \{ id: true, concepto: true/)
  assert.match(branch, /limit > 100/)
  assert.match(branch, /verTodos: false/)
  assert.doesNotMatch(branch, /esSupervisor\(|filtroEmpleado|include:/)
  assert.ok(route.indexOf('if (pageScope !== null)') < route.indexOf('const verTodos = esSupervisor'))
  const post = route.slice(route.indexOf('export async function POST'))
  assert.match(post, /formData\.get\('clienteNombre'\)/)
  assert.doesNotMatch(post, /formData\.get\('clienteId'\)/)
  const page = source('app/empleado/gastos/page.tsx')
  assert.match(page, /fetch\('\/api\/empleado\/gastos', \{ cache: 'no-store' \}\)/)
  assert.match(page, /if \(!restricted && verTodos\)/)
  assert.match(page, /async function buscarClientes\(q: string\) \{\s*if \(restricted\) return;/)
  assert.match(page, /restricted \? !clienteNombre\.trim\(\) : !clienteNombre/)
  // Structural checks only: no own-expense POST, OCR, Graph or business effect is executed.
})
