import assert from 'node:assert/strict'
import test from 'node:test'
import { APPROVED_ROLES, approvedCodePermissions, proposedRoleFor } from '../../lib/area4/approved-roles'
import {
  AREA4_ACTIONS, AREA4_DRAXTON_TECHNICAL_MENU, AREA4_SECTION_REGISTRY,
  area4RegisteredSurface, area4SectionByKey,
} from '../../lib/area4/section-registry'
import {
  DRAXTON_PAGE_ACL_ROWS, DRAXTON_PAGE_GRANTS, DRAXTON_PAGE_SURFACES, DRAXTON_OWN_PAGES,
  draxtonExactAcl, draxtonPageAllows, draxtonApiCapability, draxtonActingReadAllows,
  draxtonHasIdentitySelector, draxtonOwnPayrollRequestAllowed, draxtonOwnPermissionsRead,
} from '../../lib/area4/draxton-page-contract'
import type { Area4Grant, Area4Principal } from '../../lib/area4/policy'
import type { ApprovedRoleKey, PermissionMap } from '../../lib/area4/users-contract'
import type { DashboardContext, DashboardReaders, DashboardFinance } from '../../lib/area4/dashboard-model'
import type { ResumenCrm } from '../../lib/area1-crm-resumen'
import { operational, realPolicyModules } from './helpers/real-policy-modules'

/**
 * M14 offline policy regression. All people, employee/file IDs, values and IO are
 * synthetic. Names below are closed profile-matching inputs, NOT live identities.
 * ID 3 is only the dashboard's existing canonical-owner contract, never a lookup.
 * No process.env changes, native auth, PrismaClient, real DB, fetch or route calls.
 * Request-shape predicates do not establish session identity or file ownership.
 * own-payroll.ts's native-auth guard is deliberately outside this suite's scope.
 */
const { policy, payroll, dashboard } = realPolicyModules()
const people = {
  owner: { id: 3, name: 'Propietario M14 sintético', email: 'owner@m14.invalid', activo: true, rol: 'SUPER_ADMIN' },
  otherSuper: { id: 910004, name: 'Otro superadmin M14', email: 'other-super@m14.invalid', activo: true, rol: 'SUPER_ADMIN' },
  jesus: { id: 910001, name: 'Jesús Parra García', email: 'jesus@m14.invalid', activo: true, rol: 'VISOR' },
  alejandro: { id: 910002, name: 'Alejandro Martínez Cayuelas', email: 'alejandro@m14.invalid', activo: true, rol: 'VISOR' },
  accounting: { id: 910003, name: 'Lorena Gimeno Martínez', email: 'accounting@m14.invalid', activo: true, rol: 'CONTABILIDAD' },
} as const
const snapshot = Object.values(people).map(({ id, name }) => ({ id, name }))
const now = new Date('2026-12-15T12:00:00.000Z')
const codes = [...new Set(AREA4_SECTION_REGISTRY.map(section => section.areaCode))]
const closed = { lectura: false, escritura: false, confirmar: false, exportar: false }
function grantsFor(role: ApprovedRoleKey, extras: PermissionMap = {}): Area4Grant[] {
  return Object.entries(approvedCodePermissions(role, extras, codes)).map(([codigo, actions]) => ({
    codigo, lectura: actions.includes('V'), escritura: actions.includes('E'),
    confirmar: actions.includes('C'), exportar: actions.includes('X'),
  }))
}
function capability(principal: Area4Principal, grants: readonly Area4Grant[], codigoArea: string, action = 'lectura' as typeof AREA4_ACTIONS[number]['capability']) {
  return policy.evaluateArea4Capability({ principal, grants, codigoArea, capability: action, permissionsAdopted: true })
}
function contextFor(person: Area4Principal & { name: string }, role: ApprovedRoleKey, extras: PermissionMap = {}): DashboardContext {
  const grants = grantsFor(role, extras)
  return {
    principal: person, name: person.name, profile: APPROVED_ROLES.find(r => r.key === role)!.name,
    owner: policy.isArea4Owner(person), acting: false, now,
    canRead: (sectionKey, path) => {
      const section = area4SectionByKey(sectionKey)
      const surface = area4RegisteredSurface(path, 'page')
      return Boolean(section && surface && section.areaCode === surface.section.areaCode
        && capability(person, grants, section.areaCode))
    },
  }
}

// Separate distinctive canaries make reader invocation and result disclosure observable.
const CANARY = {
  finance: 781234.56, clients: 782345, contracts: 783456,
  margin: 84.7654321, legacyMargin: 85.654321, salary: 'M14-SALARY-NEVER-DISCLOSE',
  foreignRow: 'M14-FOREIGN-CRM-NEVER-DISCLOSE', decision: 'M14-OWNER-DECISION-PRIVATE',
}
function readers() {
  const calls: string[] = []
  const wrap = <T>(name: string, value: T) => async () => { calls.push(name); return structuredClone(value) }
  const finance: DashboardFinance = {
    points: [{ month: '2026-12', value: CANARY.finance }], yearTotal: CANARY.finance,
    monthTotal: CANARY.finance, invoiceCount: 2, monthCount: 2, confirmed: 17,
    pendingReal: 3, withoutStatement: 5, revisionCount: 1, cutoff: '2026-12-14',
  }
  const crm = {
    kpis: { leadsAbiertos: 2, leadsSinContactar: 1, reunionesSemana: 1, ganadosMes: 1 },
    reunionesHoy: [
      { id: 'm14-meeting-own', hora: '09:30', quien: 'M14-CRM-ALLOWED', que: 'Reunión sintética', contactoId: 'm14-allowed' },
      { id: 'm14-meeting-foreign', hora: '10:30', quien: CANARY.foreignRow, que: CANARY.salary, contactoId: 'm14-denied' },
    ],
    tareas: [{ id: 'm14-task-foreign', grupo: 'HOY', titulo: CANARY.foreignRow, detalle: CANARY.salary, contactoId: 'm14-denied' }],
    pipelines: [],
  } as unknown as ResumenCrm
  const value: DashboardReaders = {
    finance: wrap('finance', finance), clients: wrap('clients', { total: CANARY.clients, empresas: 1, particulares: 2 }),
    contracts: wrap('contracts', { total: CANARY.contracts, tarifas: 1 }), crm: wrap('crm', crm),
    rentabilidad: wrap('legacy-margin', [{ month: '2026-12', value: CANARY.legacyMargin }]),
    durableRentabilidad: wrap('durable-margin', {
      state: 'ready' as const, points: [{ month: '2026-12', value: CANARY.margin, provisional: true }],
      total: null, ytd: null, message: 'Margen M14 sintético',
    }),
    decisions: wrap('decisions', [{ badge: 'M14', title: CANARY.decision, detail: 'Decisión sintética' }]),
  }
  return { calls, value }
}
function assertNoCanaries(value: unknown, canaries: readonly (string | number)[]) {
  const serialized = JSON.stringify(value)
  for (const canary of canaries) assert.equal(serialized.includes(String(canary)), false, `Leaked canary: ${canary}`)
}

test('propietario SUPER_ADMIN: identidad configurada, no título, bandera o rol secundario', () => {
  assert.equal(policy.isArea4Owner(people.owner), true)
  assert.equal(payroll.area4CanManagePayroll(people.owner), true)
  for (const principal of [people.otherSuper, { ...people.owner, activo: false }, { ...people.owner, rol: 'GERENTE' },
    { ...people.owner, rol: 'VISOR', roles: ['SUPER_ADMIN'] }]) {
    assert.equal(policy.isArea4Owner(principal), false)
    assert.equal(payroll.area4CanManagePayroll(principal), false)
  }
  assert.equal(payroll.area4CanManagePayroll(people.owner, true), false)
})

test('configuración aislada: otro ID sintético puede ser owner de policy, nunca owner canónico de margen', () => {
  const isolated = realPolicyModules({ AREA4_OWNER_USER_ID: String(people.otherSuper.id) })
  assert.equal(isolated.policy.isArea4Owner(people.otherSuper), true)
  assert.equal(isolated.payroll.area4CanManagePayroll(people.otherSuper), true)
  assert.equal(isolated.policy.isArea4Owner(people.owner), false)
  const ctx = contextFor(people.otherSuper, 'superadmin'); ctx.owner = true; ctx.canRead = () => true
  assert.equal(isolated.dashboard.dashboardMarginOwnerAllowed(ctx), false)
  for (const env of [{}, { IMPERSONATION_ALLOWED_ACTOR_IDS: '910001,910002' }, { AREA4_OWNER_USER_ID: 'invalid' }]) {
    assert.equal(policy.isArea4Owner(people.owner, env), false)
  }
})

test('SUPER_ADMIN ajeno y owner actuando: ni un grant explícito concede áreas reservadas', () => {
  for (const code of ['admin.usuarios', 'admin.permisos', 'admin.auditoria', 'admin.rentabilidad', 'admin.sistemas']) {
    const grants = [{ codigo: code, lectura: true, escritura: true, confirmar: true, exportar: true }]
    for (const action of AREA4_ACTIONS) {
      assert.equal(capability(people.owner, [], code, action.capability), true)
      assert.equal(capability(people.otherSuper, grants, code, action.capability), false)
      assert.equal(policy.evaluateArea4Capability({ principal: people.owner, grants, codigoArea: code,
        capability: action.capability, isImpersonating: true, permissionsAdopted: true }), false)
      for (const principal of [people.jesus, people.alejandro, people.accounting]) {
        assert.equal(capability(principal, grants, code, action.capability), false)
      }
    }
  }
})

for (const person of [people.jesus, people.alejandro]) {
  test(`${person.name}: propuesta real Técnico Draxton con ID sintético; no concede salario`, () => {
    assert.deepEqual(proposedRoleFor(person, snapshot, people.owner.id), { role: 'draxton', extras: {} })
    const grants = grantsFor('draxton')
    assert.equal(payroll.area4CanManagePayroll(person), false)
    assert.equal(capability(person, grants, 'empleado.portal'), true)
    assert.equal(capability(person, grants, 'empleado.peticiones', 'escritura'), true)
    for (const item of AREA4_DRAXTON_TECHNICAL_MENU) {
      const section = area4SectionByKey(item.section); assert.ok(section)
      assert.equal(capability(person, grants, section.areaCode), true, item.href)
    }
    for (const code of ['admin.empleados.nominas', 'admin.finanzas.nominas', 'admin.rentabilidad', 'admin.peticiones']) {
      for (const action of AREA4_ACTIONS) assert.equal(capability(person, grants, code, action.capability), false, code)
    }
  })
}

test('propuesta por nombre cerrado: homónimos, desconocidos y owner no se asignan automáticamente', () => {
  assert.equal(proposedRoleFor(people.jesus, [...snapshot, { id: 919999, name: 'Jesus Parra' }]), null)
  assert.equal(proposedRoleFor({ id: 919998, name: 'Jesús Parra García Junior' }, snapshot), null)
  assert.equal(proposedRoleFor(people.jesus, snapshot, people.jesus.id), null)
  assert.deepEqual(proposedRoleFor({ ...people.alejandro, name: '  ALEJANDRO  MARTINEZ CAYUELAS ' }, snapshot), { role: 'draxton', extras: {} })
})

test('contabilidad: extras aprobados de Personal y Clientes no conceden salarios ni márgenes', () => {
  const proposal = proposedRoleFor(people.accounting, snapshot, people.owner.id)
  assert.ok(proposal); assert.equal(proposal.role, 'contabilidad')
  const grants = grantsFor(proposal.role, proposal.extras)
  assert.equal(capability(people.accounting, grants, 'admin.empleados'), true)
  assert.equal(capability(people.accounting, grants, 'admin.facturacion'), true)
  assert.equal(capability(people.accounting, grants, 'empleado.portal'), true)
  assert.equal(payroll.area4CanManagePayroll(people.accounting), false)
  const salaryGrants = grants.filter(grant => /nomina|salari/i.test(grant.codigo))
  assert.ok(salaryGrants.length > 0)
  for (const grant of salaryGrants) for (const action of AREA4_ACTIONS) {
    assert.equal(Boolean(grant[action.capability]), false, `${grant.codigo}: ${action.letter}`)
    assert.equal(capability(people.accounting, grants, grant.codigo, action.capability), false)
  }
  assert.equal(capability(people.accounting, grants, 'admin.rentabilidad'), false)
})

test('variables de revisores no amplían el guard de nómina; ningún GERENTE sintético es revisor por rol', () => {
  const extra = realPolicyModules({ AREA4_OWNER_USER_ID: '3', AREA5_REVISORES: people.accounting.email })
  for (const principal of [people.accounting, people.jesus, people.alejandro, people.otherSuper,
    { ...people.accounting, rol: 'GERENTE' }, { ...people.accounting, rol: 'RRHH' }]) {
    assert.equal(extra.payroll.area4CanManagePayroll(principal), false)
    assert.equal(extra.payroll.area4CanManagePayroll(principal, true), false)
  }
})

test('denegación hija prevalece frente a Personal padre y ACL adoptada vacía no recurre a GERENTE', () => {
  const grants = [
    { codigo: 'admin.empleados', lectura: true, escritura: true, confirmar: true, exportar: true },
    { codigo: 'admin.empleados.nominas', ...closed },
  ]
  assert.equal(capability(people.accounting, grants, 'admin.empleados'), true)
  for (const action of AREA4_ACTIONS) {
    assert.equal(capability(people.accounting, grants, 'admin.empleados.nominas', action.capability), false)
    assert.equal(policy.grantAllowsArea4Capability(grants, 'admin.empleados.nominas.documento', action.capability), false)
  }
  assert.equal(capability({ ...people.accounting, rol: 'GERENTE' }, [], 'admin.facturacion'), false)
  assert.equal(capability({ ...people.accounting, activo: false }, grants, 'admin.empleados'), false)
})

test('clasificación de superficies salariales no confunde la nómina propia con administración', () => {
  for (const path of ['/admin/empleados/nominas', '/admin/empleados/escenarios-salariales', '/api/admin/nominas/download/M14-File',
    '/api/admin/nominas/upload', '/api/admin/nominas/sync', '/api/admin/finanzas/nominas', '/api/admin/finanzas/nominas/empleados',
    '/api/admin/finanzas/nominas-propuestas', '/api/admin/empleados/condiciones-salariales',
    '/api/admin/empleados/simulacion-salarial/informe', '/api/admin/empleados/organigrama/informe',
    '/api/admin/empleados/m14-employee/documentos/m14-document']) assert.equal(payroll.area4PayrollSurface(path), true, path)
  for (const path of ['/api/admin/empleados', '/api/admin/empleados/m14-employee', '/empleado/nominas',
    '/api/empleado/nominas', '/api/empleado/nominas/documento/M14-File']) assert.equal(payroll.area4PayrollSurface(path), false, path)
})

test('excepción legacy: archivo exacto GET/HEAD, no padre, escritura, ruta vecina o ID codificado', () => {
  const path = '/api/admin/nominas/download/Ab09!_.~-'
  for (const method of ['GET', 'HEAD']) assert.equal(payroll.area4OwnPayrollDownload(path, method), 'Ab09!_.~-')
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'get']) assert.equal(payroll.area4OwnPayrollDownload(path, method), null)
  for (const invalid of ['/api/admin/nominas/download', '/api/admin/nominas', path + '/extra', path + '/',
    '/api/admin/nominas/download/abc', '/api/admin/nominas/download/' + 'a'.repeat(221),
    '/api/admin/nominas/download/%41bcd', '/api/admin/nominas/download/../Abcd']) {
    assert.equal(payroll.area4OwnPayrollDownload(invalid, 'GET'), null, invalid)
  }
})

// Faithful in-memory implementation of only the three selectors the real reader uses.
// Rich source rows have salary canaries; delegates enforce the real minimal selects.
function documentFixture() {
  const employees = [people.jesus, people.alejandro, people.accounting].map(person => ({
    id: `m14-employee-${person.id}`, email: person.email, salario: CANARY.salary,
  }))
  const documents = new Map([
    ['M14-Jesus', { empleadoId: employees[0].id, salario: CANARY.salary }],
    ['M14-Alejandro', { empleadoId: employees[1].id, salario: CANARY.salary }],
    ['M14-Accounting', { empleadoId: employees[2].id, salario: CANARY.salary }],
  ])
  const legacy = new Map([['/api/admin/nominas/download/M14-Legacy', { empleadoId: employees[0].id, salario: CANARY.salary }]])
  const calls: string[] = []
  const db: Parameters<typeof payroll.area4CanReadOwnPayrollDocument>[0] = {
    empleado: { findFirst: async args => {
      calls.push('employee')
      assert.deepEqual(args.select, { id: true }); assert.equal(args.where.email.mode, 'insensitive')
      const employee = employees.find(row => row.email.toLowerCase() === args.where.email.equals.toLowerCase())
      return employee ? { id: employee.id } : null
    } },
    nominaDocumento: { findUnique: async args => {
      calls.push('document')
      assert.deepEqual(args.select, { nomina: { select: { empleadoId: true } } })
      assert.deepEqual(Object.keys(args.where), ['driveItemId'])
      const document = documents.get(args.where.driveItemId)
      return document ? { nomina: { empleadoId: document.empleadoId } } : null
    } },
    nomina: { findFirst: async args => {
      calls.push('legacy')
      assert.deepEqual(args.select, { empleadoId: true }); assert.deepEqual(Object.keys(args.where), ['archivoUrl'])
      const row = legacy.get(args.where.archivoUrl)
      return row ? { empleadoId: row.empleadoId } : null
    } },
  }
  return { db, calls, legacy }
}

for (const person of [people.jesus, people.alejandro, people.accounting]) {
  test(`${person.name}: sólo documento del empleado propio; adivinar IDs ajenos no autoriza`, async () => {
    const fixture = documentFixture()
    const ownId = person.id === people.jesus.id ? 'M14-Jesus' : person.id === people.alejandro.id ? 'M14-Alejandro' : 'M14-Accounting'
    assert.equal(await payroll.area4CanReadOwnPayrollDocument(fixture.db, person.email.toUpperCase(), ownId), true)
    assert.deepEqual(fixture.calls, ['employee', 'document'])
    for (const fileId of ['M14-Jesus', 'M14-Alejandro', 'M14-Accounting'].filter(id => id !== ownId)) {
      fixture.calls.length = 0
      assert.equal(await payroll.area4CanReadOwnPayrollDocument(fixture.db, person.email, fileId), false)
      assert.deepEqual(fixture.calls, ['employee', 'document'], 'Foreign modern documents must not trigger a legacy rescue')
    }
    assert.equal(payroll.area4CanManagePayroll(person), false, 'Own read never becomes salary administration')
  })
}

test('documento legacy propio permitido; ajeno, inexistente y fallback contradictorio cerrados', async () => {
  const fixture = documentFixture()
  assert.equal(await payroll.area4CanReadOwnPayrollDocument(fixture.db, people.jesus.email, 'M14-Legacy'), true)
  assert.deepEqual(fixture.calls, ['employee', 'document', 'legacy'])
  assert.equal(await payroll.area4CanReadOwnPayrollDocument(fixture.db, people.alejandro.email, 'M14-Legacy'), false)
  assert.equal(await payroll.area4CanReadOwnPayrollDocument(fixture.db, people.jesus.email, 'M14-Missing'), false)
  fixture.legacy.set('/api/admin/nominas/download/M14-Alejandro', { empleadoId: `m14-employee-${people.jesus.id}`, salario: CANARY.salary })
  fixture.calls.length = 0
  assert.equal(await payroll.area4CanReadOwnPayrollDocument(fixture.db, people.jesus.email, 'M14-Alejandro'), false)
  assert.deepEqual(fixture.calls, ['employee', 'document'])
})

test('sin email/ID válido no hay IO; email sin empleado no llega a documentos; errores no autorizan', async () => {
  const fixture = documentFixture()
  for (const email of [null, undefined, '']) assert.equal(await payroll.area4CanReadOwnPayrollDocument(fixture.db, email, 'M14-Jesus'), false)
  for (const fileId of ['abc', '../M14-Jesus', '%4d14-Jesus', 'x'.repeat(221)]) {
    assert.equal(await payroll.area4CanReadOwnPayrollDocument(fixture.db, people.jesus.email, fileId), false)
  }
  assert.deepEqual(fixture.calls, [])
  assert.equal(await payroll.area4CanReadOwnPayrollDocument(fixture.db, 'unmapped@m14.invalid', 'M14-Jesus'), false)
  assert.deepEqual(fixture.calls, ['employee'])
  const failed = { ...fixture.db, empleado: { findFirst: async () => { throw new Error('M14-READ-FAILED') } } }
  await assert.rejects(payroll.area4CanReadOwnPayrollDocument(failed, people.jesus.email, 'M14-Jesus'), /M14-READ-FAILED/)
})

test('ACL Draxton exacta: sólo seis lecturas/tres escrituras; salarios, márgenes y extras no se promueven', () => {
  const forbidden = ['admin.empleados.nominas', 'admin.finanzas.nominas', 'admin.rentabilidad', 'admin.peticiones']
  const acl: Area4Grant[] = [
    ...DRAXTON_PAGE_GRANTS.map(g => ({ ...g })), ...forbidden.map(codigo => ({ codigo, ...closed })),
    ...Array.from({ length: DRAXTON_PAGE_ACL_ROWS - DRAXTON_PAGE_GRANTS.length - forbidden.length }, (_, i) => ({ codigo: `m14.denied.${i}`, ...closed })),
  ]
  assert.equal(draxtonExactAcl(acl), true)
  assert.equal(acl.filter(g => g.lectura).length, 6); assert.equal(acl.filter(g => g.escritura).length, 3)
  for (const action of AREA4_ACTIONS) {
    const escalated = acl.map(g => g.codigo === forbidden[0] ? { ...g, [action.capability]: true } : g)
    assert.equal(draxtonExactAcl(escalated), false, action.letter)
  }
  assert.equal(draxtonExactAcl(acl.slice(1)), false)
  assert.equal(draxtonExactAcl([...acl, { codigo: 'm14.extra', ...closed }]), false)
  assert.equal(draxtonExactAcl([...acl.slice(0, -1), { ...acl[0] }]), false)
  assert.equal(draxtonExactAcl(acl.map(g => g.codigo === DRAXTON_PAGE_SURFACES[2].code ? { ...g, escritura: true } : g)), false)
})

test('páginas Draxton exactas y propias: sin padres, vecinos, finanzas ni alias salarial admin', () => {
  for (const page of [...DRAXTON_PAGE_SURFACES, ...DRAXTON_OWN_PAGES]) {
    assert.equal(draxtonPageAllows(page.path), true, page.path)
    for (const suffix of ['/', '/extra', '-extra']) assert.equal(draxtonPageAllows(page.path + suffix), false)
  }
  for (const path of ['/admin', '/admin/clientes', '/admin/clientes/ggcc/draxton', '/admin/clientes/ggcc/draxton/finanzas',
    '/admin/rentabilidad', '/admin/empleados/nominas', '/empleado/%6eominas', '//empleado/nominas',
    '/empleado/../empleado/nominas', '/empleado/nominas#foreign', '/empleado\\nominas']) assert.equal(draxtonPageAllows(path), false, path)
})

test('API Draxton: GET exacto, POST sólo dos superficies editables; actuación GET-only', () => {
  for (const surface of DRAXTON_PAGE_SURFACES) {
    assert.deepEqual(draxtonApiCapability(surface.api, 'GET'), { code: surface.code, capability: 'lectura' })
    assert.deepEqual(draxtonApiCapability(surface.api, 'POST'), surface.editable ? { code: surface.code, capability: 'escritura' } : null)
    assert.equal(draxtonActingReadAllows(surface.api, 'GET', new URLSearchParams()), true)
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'get']) {
      assert.equal(draxtonActingReadAllows(surface.api, method, new URLSearchParams()), false)
      if (method !== 'POST') assert.equal(draxtonApiCapability(surface.api, method), null)
    }
    assert.equal(draxtonApiCapability(surface.api + '/exportar', 'GET'), null)
    assert.equal(draxtonActingReadAllows(surface.api, 'GET', new URLSearchParams('as=910002')), false)
  }
  for (const path of ['/api/admin/nominas/download/M14-Jesus', '/api/admin/nominas/sync', '/api/admin/finanzas/nominas']) {
    assert.equal(draxtonApiCapability(path, 'GET'), null)
    assert.equal(draxtonActingReadAllows(path, 'GET', new URLSearchParams()), false)
  }
})

test('nómina propia: offset canónico limitado; duplicados, selectors, notación numérica y writes cerrados', () => {
  const path = '/api/empleado/nominas'
  for (const query of ['', 'offset=0', 'offset=1', 'offset=99999', 'offset=100000']) {
    assert.equal(draxtonOwnPayrollRequestAllowed(path, 'GET', new URLSearchParams(query)), true, query)
    assert.equal(draxtonActingReadAllows(path, 'GET', new URLSearchParams(query)), true, query)
  }
  for (const query of ['offset=', 'offset=00', 'offset=01', 'offset=-1', 'offset=100001', 'offset=1.0', 'offset=1e2',
    'offset=%2B1', 'offset=0%0A', 'offset=0&offset=0', 'Offset=0', 'page=1', 'limit=50', '_rsc=m14',
    'as=910002', 'empleadoId=910002', 'usuarioId=910002', 'targetId=910002', 'offset=0&x=']) {
    assert.equal(draxtonOwnPayrollRequestAllowed(path, 'GET', new URLSearchParams(query)), false, query)
    assert.equal(draxtonActingReadAllows(path, 'GET', new URLSearchParams(query)), false, query)
  }
  for (const method of ['HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'get']) {
    assert.equal(draxtonOwnPayrollRequestAllowed(path, method, new URLSearchParams()), false)
  }
})

test('documento propio: ASCII mixto 4..220 y query vacía; newline, encoding y paths vecinos cerrados', () => {
  const base = '/api/empleado/nominas/documento/'
  for (const fileId of ['Ab09!_.~-', 'a'.repeat(4), 'Z'.repeat(220)]) {
    assert.equal(draxtonOwnPayrollRequestAllowed(base + fileId, 'GET', new URLSearchParams()), true)
    assert.deepEqual(draxtonApiCapability(base + fileId, 'GET'), { code: 'empleado.portal', capability: 'lectura' })
  }
  for (const fileId of ['', 'abc', 'a'.repeat(221), 'Abcd\n', 'Abcd\r\n', '%41bcd', 'Abcé', 'Abcd/extra', 'Abcd/', 'Abcd+', '../Abcd']) {
    assert.equal(draxtonOwnPayrollRequestAllowed(base + fileId, 'GET', new URLSearchParams()), false, JSON.stringify(fileId))
  }
  for (const query of ['as=910002', 'offset=0', '_rsc=m14', 'download=1', 'x=']) {
    assert.equal(draxtonOwnPayrollRequestAllowed(base + 'M14-Jesus', 'GET', new URLSearchParams(query)), false)
  }
})

test('selectores de identidad normalizados y lectura de permisos sólo del ID efectivo sintético', () => {
  for (const selector of ['as', 'empleado', 'empleadoId', 'USUARIO_ID', 'user-id', 'ActorId', 'target_id', 'verComo', 'view_as', 'impersonate']) {
    const query = new URLSearchParams([[selector, String(people.alejandro.id)]])
    assert.equal(draxtonHasIdentitySelector(query), true, selector)
    assert.equal(draxtonOwnPayrollRequestAllowed('/api/empleado/nominas', 'GET', query), false)
  }
  const own = new URLSearchParams(`action=usuario&usuarioId=${people.jesus.id}`)
  assert.equal(draxtonOwnPermissionsRead('/api/admin/permisos', 'GET', own, people.jesus.id), true)
  assert.equal(draxtonOwnPermissionsRead('/api/admin/permisos', 'GET', own, people.alejandro.id), false)
  for (const query of [`action=usuario&usuarioId=0${people.jesus.id}`, `action=usuario&usuarioId=${people.jesus.id}&as=${people.jesus.id}`,
    `action=usuario&usuarioId=${people.jesus.id}&usuarioId=${people.jesus.id}`, 'action=usuarios']) {
    assert.equal(draxtonOwnPermissionsRead('/api/admin/permisos', 'GET', new URLSearchParams(query), people.jesus.id), false)
  }
  assert.equal(draxtonOwnPermissionsRead('/api/admin/permisos', 'POST', own, people.jesus.id), false)
})

for (const person of [people.jesus, people.alejandro]) {
  test(`${person.name}: dashboard con ACL real técnico no invoca lectores globales ni revela canaries`, async () => {
    const fixture = readers(); const model = await dashboard.loadDashboardModel(contextFor(person, 'draxton'), fixture.value)
    assert.equal(model.role, 'draxton'); assert.equal(model.actorId, person.id); assert.equal(model.owner, false)
    assert.deepEqual(fixture.calls, [])
    assertNoCanaries(model, Object.values(CANARY))
    for (const item of [...model.kpis, ...model.columns.flat()]) assert.equal(contextFor(person, 'draxton').canRead(item.sectionKey, item.href!), true)
  })
}

test('dashboard contabilidad: facturación permitida, sin margen, decisiones ni salarios en bloques de Personal', async () => {
  const proposal = proposedRoleFor(people.accounting, snapshot)!
  const fixture = readers(); const model = await dashboard.loadDashboardModel(contextFor(people.accounting, 'contabilidad', proposal.extras), fixture.value)
  assert.equal(model.role, 'contabilidad'); assert.deepEqual(fixture.calls, ['finance'])
  assert.equal(model.columns.flat().find(b => b.id === 'facturado')?.points?.[0].value, CANARY.finance)
  assert.equal(model.columns.flat().find(b => b.id === 'gastos-equipo')?.state, 'soon')
  assertNoCanaries(model, [CANARY.margin, CANARY.legacyMargin, CANARY.salary, CANARY.decision, CANARY.foreignRow])
})

test('dashboard owner nativo: sólo adapter durable de margen; otro SUPER_ADMIN no ejecuta fuentes', async () => {
  const fixture = readers(); const ownerModel = await dashboard.loadDashboardModel(contextFor(people.owner, 'superadmin'), fixture.value)
  assert.equal(dashboard.dashboardMarginOwnerAllowed(contextFor(people.owner, 'superadmin')), true)
  assert.equal(ownerModel.columns.flat().find(b => b.id === 'margen')?.points?.[0].value, CANARY.margin)
  assert.equal(fixture.calls.includes('durable-margin'), true); assert.equal(fixture.calls.includes('legacy-margin'), false)
  assertNoCanaries(ownerModel, [CANARY.legacyMargin])
  const other = readers(); const model = await dashboard.loadDashboardModel(contextFor(people.otherSuper, 'superadmin'), other.value)
  assert.deepEqual(other.calls, []); assert.equal(model.owner, false)
  assert.equal(model.kpis.length, 0); assert.equal(model.columns.flat().length, 0)
  assertNoCanaries(model, Object.values(CANARY))
})

test('margen: owner alegado, inactivo, otro rol, actuación o fuente revocada no invocan ningún adapter', async () => {
  const patches: ((ctx: DashboardContext) => void)[] = [
    ctx => { ctx.owner = false }, ctx => { ctx.principal = people.otherSuper },
    ctx => { ctx.principal = { ...people.owner, activo: false } },
    ctx => { ctx.principal = { ...people.owner, rol: 'GERENTE' } }, ctx => { ctx.acting = true },
    ctx => { ctx.canRead = (key) => key !== 'rentabilidad' },
  ]
  for (const patch of patches) {
    const ctx = contextFor(people.owner, 'superadmin'); ctx.canRead = () => true; patch(ctx)
    const fixture = readers(); const model = await dashboard.loadDashboardModel(ctx, fixture.value)
    assert.equal(dashboard.dashboardMarginOwnerAllowed(ctx), false)
    assert.equal(fixture.calls.includes('durable-margin'), false); assert.equal(fixture.calls.includes('legacy-margin'), false)
    assertNoCanaries(model, [CANARY.margin, CANARY.legacyMargin])
  }
})

test('técnico con callback V demasiado amplio: el modelo todavía no consume economía global', async () => {
  const ctx = contextFor(people.jesus, 'draxton'); ctx.canRead = () => true
  const fixture = readers(); const model = await dashboard.loadDashboardModel(ctx, fixture.value)
  assert.equal(model.role, 'draxton'); assert.deepEqual(fixture.calls, [])
  assert.ok(model.kpis.length > 0, 'Exercise actual technical layout rather than an empty model')
  assert.ok(model.kpis.every(kpi => kpi.value === 'sin dato'))
  assertNoCanaries(model, Object.values(CANARY))
})

test('dashboard con toda V revocada: sin lectores, bloques, KPIs ni datos privados', async () => {
  const ctx = contextFor(people.owner, 'superadmin'); ctx.canRead = () => false
  const fixture = readers(); const model = await dashboard.loadDashboardModel(ctx, fixture.value)
  assert.deepEqual(fixture.calls, []); assert.deepEqual(model.kpis, []); assert.equal(model.columns.flat().length, 0)
  assertNoCanaries(model, Object.values(CANARY))
})

test('drill-down denegado elimina toda la fila y sus detalles salariales, no sólo el enlace', async () => {
  const ctx = contextFor(people.owner, 'superadmin'); const canRead = ctx.canRead
  ctx.canRead = (key, path) => !path.endsWith('/m14-denied') && canRead(key, path)
  const fixture = readers(); const model = await dashboard.loadDashboardModel(ctx, fixture.value)
  assert.equal(fixture.calls.includes('crm'), true)
  const rows = model.columns.flat().find(b => b.id === 'mi-dia')?.rows
  assert.deepEqual(rows?.map(row => row.title), ['M14-CRM-ALLOWED'])
  assertNoCanaries(model, [CANARY.foreignRow, CANARY.salary])
})

test('lectores fallidos y durable ausente: sin dato, nunca legacy ni un porcentaje cero inventado', async () => {
  const ctx = contextFor(people.owner, 'superadmin'); const fixture = readers()
  const errorDetail = 'M14-READER-ERROR-NOT-PUBLIC'
  fixture.value.finance = async () => { fixture.calls.push('finance-failed'); throw new Error(errorDetail) }
  fixture.value.durableRentabilidad = async () => { fixture.calls.push('durable-failed'); throw new Error(errorDetail) }
  const failed = await dashboard.loadDashboardModel(ctx, fixture.value)
  assert.equal(failed.kpis.find(k => k.id === 'margen-ultimo')?.value, 'sin dato')
  assert.equal(failed.columns.flat().find(b => b.id === 'margen')?.state, 'unavailable')
  assert.equal(failed.columns.flat().find(b => b.id === 'facturado')?.state, 'unavailable')
  assert.equal(fixture.calls.includes('legacy-margin'), false); assertNoCanaries(failed, [errorDetail, CANARY.margin, CANARY.legacyMargin])
  const absent = readers(); delete absent.value.durableRentabilidad
  const model = await dashboard.loadDashboardModel(ctx, absent.value)
  const margin = model.columns.flat().find(b => b.id === 'margen')!
  assert.equal(margin.state, 'unavailable'); assert.deepEqual(margin.points, [])
  assert.match(margin.message!, /Pendiente de actualizar/)
  assert.equal(model.kpis.find(k => k.id === 'margen-ultimo')?.value, 'sin dato')
  assert.equal(absent.calls.includes('legacy-margin'), false)
})

test('preview técnico/contable: estructura sin cifras, filas, puntos ni enlaces privados del owner', async () => {
  const fixture = readers(); const owner = await dashboard.loadDashboardModel(contextFor(people.owner, 'superadmin'), fixture.value)
  assert.equal(JSON.stringify(owner).includes(String(CANARY.margin)), true, 'Positive leak sentinel exists in the source model')
  const before = structuredClone(owner)
  for (const role of ['draxton', 'contabilidad', 'empleado'] as const) {
    const preview = dashboard.dashboardPreview(owner, role)
    assert.equal(preview.role, role); assert.equal(preview.acting, true)
    assert.ok(preview.kpis.every(k => k.value === 'sin dato' && !k.href))
    assert.ok(preview.columns.flat().every(b => !b.rows && !b.points && !b.href))
    assertNoCanaries(preview, Object.values(CANARY))
  }
  assert.deepEqual(owner, before, 'Preview must not mutate the original authorized model')
})

// Test projections against richer-than-select source objects; extra columns must
// be removed recursively, not hidden only at the top level or converted to zero.
const economic = { salario: CANARY.salary, costeHora: 98765.43, margen: CANARY.margin, tarifa: 87654.32,
  nomina: { salario: CANARY.salary }, imputaciones: [{ importe: 76543.21 }] }
function personalRow() {
  return {
    ...economic, id: 'm14-personal', contratoDraxtonId: 'm14-contract', empleadoId: 'm14-employee', porcentajeDedicacion: 25,
    nivelTecnico: 2, rol: 'Técnico sintético', funciones: 'Soporte M14', fechaInicio: now, fechaFin: null, activo: true, notas: null,
    empleado: { ...economic, id: 'm14-employee', nombreCompleto: 'Empleado M14 sintético', categoria: 'M14', departamento: 'M14', estado: 'ACTIVO' as const },
    contratoDraxton: { ...economic, id: 'm14-contract', titulo: 'Contrato M14', tipo: 'M14', modalidadContrato: 'horas' },
    tareas: [{ ...economic, id: 'm14-task', personalContratoId: 'm14-personal', descripcion: 'Tarea M14', completada: false, orden: 1 }],
  }
}
function assertNoEconomicKeys(value: unknown) {
  if (Array.isArray(value)) { value.forEach(assertNoEconomicKeys); return }
  if (!value || typeof value !== 'object' || value instanceof Date) return
  for (const [key, child] of Object.entries(value)) {
    assert.doesNotMatch(key, /salari|salary|coste|cost|margen|margin|tarifa|nomina|payroll|importe|imputacion/i)
    assertNoEconomicKeys(child)
  }
}

test('Personal operacional Draxton: whitelist profunda conserva metadatos y descarta salarios/costes/márgenes', () => {
  const row = personalRow(); const before = structuredClone(row)
  const projected = operational.projectDraxtonPersonal(row)
  assert.equal(projected.empleado.nombreCompleto, 'Empleado M14 sintético')
  assert.equal(projected.tareas[0].descripcion, 'Tarea M14'); assert.equal(projected.fechaFin, null)
  assert.equal(projected.contrato.titulo, 'Contrato M14'); assert.equal(projected.porcentajeDedicacion, 25)
  assertNoEconomicKeys(projected); assertNoEconomicKeys(operational.personalOperationalSelect)
  assertNoCanaries(projected, [CANARY.salary, CANARY.margin, economic.costeHora, economic.tarifa])
  assert.deepEqual(row, before)
})

test('lectura operacional Personal: sólo delegate/select laboral; delegates económicos atrapados no se tocan', async () => {
  const calls: string[] = []
  const adapter: Record<string, unknown> = {
    personalContratoDraxton: { findMany: async (args: unknown) => {
      calls.push('personal')
      assert.deepEqual(args, { select: operational.personalOperationalSelect, orderBy: { createdAt: 'asc' } })
      return [personalRow()]
    } },
  }
  for (const name of ['nomina', 'nominaDocumento', 'costePersonal', 'empleado', 'contratoDraxton']) {
    Object.defineProperty(adapter, name, { get() { throw new Error(`Economic delegate accessed: ${name}`) } })
  }
  const result = await operational.readDraxtonOperational(adapter as Parameters<typeof operational.readDraxtonOperational>[0], 'personal')
  assert.deepEqual(calls, ['personal']); assert.equal(result.operational, true)
  assertNoEconomicKeys(result); assertNoCanaries(result, [CANARY.salary, CANARY.margin])
})

test('selects operacionales y proyecciones de técnico/asignación/organigrama no filtran extras económicos', () => {
  for (const select of [operational.guardiaConfigOperationalSelect, operational.guardiaTecnicoOperationalSelect,
    operational.guardiaAsignacionOperationalSelect, operational.guardiaIncidenciaOperationalSelect,
    operational.actualizacionPlanOperationalSelect, operational.actualizacionEjecucionOperationalSelect,
    operational.personalOperationalSelect, operational.organigramaOperationalSelect]) assertNoEconomicKeys(select)
  const technician = { ...economic, id: 'm14-tech', empleado: { ...economic, nombreCompleto: 'Técnico M14' } }
  const results = [
    operational.projectGuardiaConfig({ ...economic, id: 'm14-config', contratoId: 'm14-contract', observaciones: null }),
    operational.projectGuardiaTecnico(technician),
    operational.projectGuardiaAsignacion({ ...economic, id: 'm14-assignment', tecnicoId: 'm14-tech', semanaInicio: now, semanaFin: now, notas: null, tecnico: technician }),
    operational.projectDraxtonOrganigrama({ ...economic, id: 'm14-node', nombre: 'Nodo M14', rol: 'M14', tipoEntidad: 'interno', empresa: null,
      ubicacion: 'M14', departamento: null, esColaborador: false, especialidad: null, reportaAId: null, orden: 1 }),
  ]
  assert.ok('nombre' in results[1])
  assert.equal(results[1].nombre, 'Técnico M14')
  results.forEach(assertNoEconomicKeys)
  results.forEach(result => assertNoCanaries(result, [CANARY.salary, CANARY.margin, economic.costeHora, economic.tarifa]))
})

test('error operacional: status genérico y no-store, sin serializar detalles económicos internos', async () => {
  const response = operational.draxtonOperationalErrorResponse(new Error(CANARY.salary))
  assert.equal(response.status, 500); assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.equal(response.headers.get('vary'), 'Cookie')
  const body = await response.json()
  assert.deepEqual(body, { error: 'No se pudo completar la operación.' })
  assertNoCanaries(body, [CANARY.salary])
})
