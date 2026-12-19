import assert from 'node:assert/strict'
import { test } from 'node:test'
import { APPROVED_ROLES, USERS_SECTIONS } from '@/lib/area4/approved-roles'
import { AREA4_DRAXTON_TECHNICAL_MENU } from '@/lib/area4/section-registry'
import type { UsersPerson, UsersSnapshot } from '@/lib/area4/users-contract'
import { cleanExtras, currentRoleKey, effectivePermissions, expandedPermissions, initialDrafts, localRows, normalizeActions, personDraft, safeDrafts } from './model'

function fixture(): UsersSnapshot {
  const users: UsersPerson[] = [
    { id: 101, name: 'Persona sintética', email: 'persona@example.test', active: true, lastAccess: null, currentRoleLabel: 'Gerente + RRHH', role: 'empleado', extras: { finanzas: 'V' }, current: { finanzas: 'VECX' }, next: { finanzas: 'V' }, protected: false },
    { id: 102, name: 'Cuenta fuera del lote', email: 'fuera@example.test', active: true, lastAccess: null, currentRoleLabel: 'Comercial', role: 'empleado', extras: {}, current: { finanzas: 'VX' }, next: { finanzas: 'VX' }, protected: false },
    { id: 303, name: 'Propietario sintético', email: 'owner@example.test', active: true, lastAccess: null, currentRoleLabel: 'Superadmin', role: 'superadmin', extras: {}, current: { finanzas: 'VECX' }, next: { finanzas: 'VECX' }, protected: true, protectionReason: 'Propietario protegido' },
  ]
  return {
    users, roles: APPROVED_ROLES,
    sections: [{ key: 'finanzas', label: 'Conciliar', group: 'Finanzas', codes: ['admin.finanzas'] }],
    proposal: {
      revision: 'a'.repeat(64),
      drafts: [{ userId: 101, role: 'empleado', active: true, extras: { finanzas: 'V' } }],
      rows: [{
        userId: 101, name: users[0].name, currentRoleLabel: users[0].currentRoleLabel,
        role: 'empleado', active: true, extras: { finanzas: 'V' }, changes: true,
        differences: [
          { section: 'admin.finanzas', label: 'Conciliar · admin.finanzas', lost: 'ECX', gained: '' },
          { section: 'admin.finanzas.detalle', label: 'Conciliar · admin.finanzas.detalle', lost: 'X', gained: '' },
        ],
      }],
    },
    applyingAllowed: false, environmentLabel: 'Sintético sin BD', warnings: [],
  }
}

// Fixture local: no asigna personas reales, no altera las seis plantillas MAIN.
function appliedFixture(): UsersSnapshot {
  const snapshot = fixture()
  snapshot.users = [
    { ...snapshot.users[0], currentRoleLabel: 'Empleado', current: { finanzas: 'V' }, next: { finanzas: 'V' } },
    ...[201, 202].map(id => ({
      ...snapshot.users[0], id, name: `Cuenta técnica sintética ${id}`, email: `tecnica${id}@example.test`,
      currentRoleLabel: 'Empleado', role: 'draxton' as const, extras: {}, current: {}, next: {},
    })),
    snapshot.users[2],
  ]
  snapshot.proposal.drafts = snapshot.users.filter(person => !person.protected).map(personDraft)
  snapshot.proposal.rows = snapshot.proposal.drafts.map(draft => {
    const person = snapshot.users.find(item => item.id === draft.userId)!
    return {
      ...draft, name: person.name, currentRoleLabel: person.currentRoleLabel, changes: false,
      differences: [{ section: 'admin.finanzas.detalle', label: 'Detalle sintético de intención', lost: 'X', gained: '' }],
    }
  })
  return snapshot
}

test('plantilla aplicada con intención residual y etiqueta Empleado para Técnico Draxton cuenta cero', () => {
  const snapshot = appliedFixture()
  const drafts = initialDrafts(snapshot).map(draft => ({ ...draft, extras: { ...draft.extras } }))
  const rows = localRows(snapshot, drafts)
  assert.equal(snapshot.proposal.rows.length, 3)
  assert.ok(snapshot.roles.find(role => role.key === 'draxton')?.name !== 'Empleado')
  assert.ok(rows.filter(row => row.role === 'draxton').every(row => row.currentRoleLabel === 'Empleado'))
  assert.deepEqual(rows.slice(0, 3).map(row => row.differences), snapshot.proposal.rows.map(row => row.differences))
  assert.equal(rows.filter(row => row.changes).length, 0)
})

test('cambiar realmente el rol sí cuenta aunque el servidor diga cero y no cambien acciones', () => {
  const snapshot = appliedFixture()
  const drafts = initialDrafts(snapshot).map(draft => draft.userId === 201 ? { ...draft, role: 'empleado' as const } : draft)
  const rows = localRows(snapshot, drafts)
  assert.deepEqual(rows.find(row => row.userId === 201)?.differences, [])
  assert.deepEqual(rows.filter(row => row.changes).map(row => row.userId), [201])
  assert.equal(localRows(snapshot, initialDrafts(snapshot)).filter(row => row.changes).length, 0)
})

test('cambiar realmente los extras de un borrador aplicado sí cuenta', () => {
  const snapshot = appliedFixture()
  const drafts = initialDrafts(snapshot).map(draft => draft.userId === 101 ? { ...draft, extras: { finanzas: 'VE' } } : draft)
  const rows = localRows(snapshot, drafts)
  assert.deepEqual(rows.find(row => row.userId === 101)?.differences, [{ section: 'finanzas', label: 'Conciliar', lost: '', gained: 'E' }])
  assert.deepEqual(rows.filter(row => row.changes).map(row => row.userId), [101])
})

test('cambiar realmente el estado de un borrador aplicado sí cuenta', () => {
  const snapshot = appliedFixture()
  const drafts = initialDrafts(snapshot).map(draft => draft.userId === 101 ? { ...draft, active: false } : draft)
  const rows = localRows(snapshot, drafts)
  assert.deepEqual(rows.find(row => row.userId === 101)?.differences, [{ section: 'finanzas', label: 'Conciliar', lost: 'V', gained: '' }])
  assert.deepEqual(rows.filter(row => row.changes).map(row => row.userId), [101])
})

test('servidor changes=true conserva el detalle granular aunque la unión visual sea igual', () => {
  const snapshot = appliedFixture()
  snapshot.proposal.rows[0].changes = true
  const rows = localRows(snapshot, initialDrafts(snapshot))
  assert.deepEqual(snapshot.users[0].current, snapshot.users[0].next)
  assert.deepEqual(rows[0].differences, snapshot.proposal.rows[0].differences)
  assert.deepEqual(rows.filter(row => row.changes).map(row => row.userId), [101])
})

test('borrador original respeta changes=false incluso con diferencias e intención de asignación', () => {
  const snapshot = fixture()
  snapshot.users[0].role = 'contabilidad'
  snapshot.users[0].extras = {}
  snapshot.proposal.rows[0].changes = false
  const before = structuredClone(snapshot)
  const draft = initialDrafts(snapshot)[0]
  assert.notEqual(draft.role, snapshot.users[0].role)
  assert.notDeepEqual(snapshot.users[0].current, snapshot.users[0].next)
  const row = localRows(snapshot, [{ ...draft, extras: { ...draft.extras } }])[0]
  assert.equal(row.changes, false)
  assert.deepEqual(row.differences, snapshot.proposal.rows[0].differences)
  assert.deepEqual(snapshot, before, 'la preparación local no modifica usuarios, permisos ni plantillas del snapshot')
})

test('etiquetas legacy y perfiles no convierten una propuesta original sin cambios en cambio real', () => {
  for (const label of ['Empleado', 'VISOR', 'Empleado + RRHH · Perfil anterior']) {
    const snapshot = appliedFixture()
    snapshot.users[1].currentRoleLabel = label
    snapshot.proposal.rows[1].currentRoleLabel = label
    const row = localRows(snapshot, initialDrafts(snapshot)).find(item => item.userId === 201)!
    assert.equal(row.role, 'draxton')
    assert.equal(row.currentRoleLabel, label)
    assert.equal(row.changes, false)
  }
})

test('cuenta protegida nunca cuenta aunque tenga borrador manipulado y servidor changes=true', () => {
  const snapshot = appliedFixture()
  const person = snapshot.users.find(item => item.protected)!
  const draft = { userId: person.id, role: 'empleado' as const, extras: {}, active: false }
  snapshot.proposal.drafts.push(draft)
  snapshot.proposal.rows.push({
    ...draft, name: person.name, currentRoleLabel: person.currentRoleLabel, changes: true,
    differences: [{ section: 'admin.finanzas', label: 'Conciliar sintético', lost: 'VECX', gained: '' }],
  })
  const row = localRows(snapshot, [...initialDrafts(snapshot), draft]).find(item => item.userId === person.id)!
  assert.equal(row.changes, false)
  assert.equal(row.blockedReason, person.protectionReason)
  assert.equal(localRows(snapshot, [...initialDrafts(snapshot), draft]).filter(item => item.changes).length, 0)
})

test('el bloqueo prudente Personal sin nóminas del servidor permanece en borradores originales y editados', () => {
  const snapshot = fixture()
  const reason = 'Personal sin nóminas no está aislado: API de empleados incluye nóminas/salarios y usa admin.personal.empleados. Requiere separación autorizada del dueño del módulo.'
  snapshot.proposal.rows[0].blockedReason = reason
  const original = localRows(snapshot, initialDrafts(snapshot))[0]
  const edited = localRows(snapshot, [{ userId: 101, role: 'gerente', extras: {}, active: true }])[0]
  assert.equal(original.blockedReason, reason)
  assert.equal(original.changes, true)
  assert.equal(edited.blockedReason, reason)
  assert.equal(edited.changes, true)
})

test('extras de Personal o Nóminas nunca conceden salarios a los roles ordinarios restringidos', () => {
  const snapshot = { ...fixture(), sections: USERS_SECTIONS }
  for (const role of ['contabilidad', 'comercial', 'draxton', 'empleado'] as const) {
    const next = expandedPermissions(snapshot, role, { personal: 'VECX', nominas: 'VECX' })
    assert.equal(next.nominas, '', `nóminas no se hereda por extras para ${role}`)
  }
})

test('E/C/X requieren V y letras quedan normalizadas', () => {
  assert.equal(normalizeActions('XCE'), 'VECX')
  assert.equal(normalizeActions('fooVV'), 'V')
  assert.equal(normalizeActions(''), '')
})

test('extras solo admiten section keys visibles, nunca códigos ocultos', () => {
  assert.deepEqual(cleanExtras({ finanzas: 'EC', 'admin.hidden': 'VECX' }, fixture().sections), { finanzas: 'VEC' })
})

test('el lote inicial solo incluye drafts del servidor; no propietario ni desconocidos', () => {
  assert.deepEqual(initialDrafts(fixture()).map(draft => draft.userId), [101])
  assert.deepEqual(safeDrafts(fixture(), [{ userId: 303, role: 'empleado', extras: {}, active: false }]), [])
})

test('nunca se promueve a superadmin desde un borrador manipulado', () => {
  assert.equal(safeDrafts(fixture(), [{ userId: 101, role: 'superadmin', extras: {}, active: true }])[0].role, 'empleado')
})

test('la propuesta original conserva TODOS los códigos y acciones aunque V permanezca', () => {
  const snapshot = fixture()
  const row = localRows(snapshot, initialDrafts(snapshot))[0]
  assert.deepEqual(row.differences, snapshot.proposal.rows[0].differences)
  assert.equal(row.differences[0].lost, 'ECX')
})

test('el borrador local compara E/C/X, no solo visibilidad', () => {
  const snapshot = fixture()
  const row = localRows(snapshot, [{ userId: 101, role: 'gerente', extras: {}, active: true }])[0]
  assert.deepEqual(row.differences, [{ section: 'finanzas', label: 'Conciliar', lost: 'EC', gained: '' }])
})

test('cuentas sin borrador y protegidas no aparecen cambiadas', () => {
  const snapshot = fixture()
  const rows = localRows(snapshot, initialDrafts(snapshot))
  assert.equal(rows.find(row => row.userId === 102)?.changes, false)
  assert.equal(rows.find(row => row.userId === 303)?.changes, false)
  assert.deepEqual(effectivePermissions(snapshot, snapshot.users[2], { userId: 303, role: 'empleado', extras: {}, active: false }), { finanzas: 'VECX' })
})

test('desactivar representa pérdida de todas las acciones, solo en borrador', () => {
  const snapshot = fixture()
  const row = localRows(snapshot, [{ userId: 101, role: 'empleado', extras: {}, active: false }])[0]
  assert.equal(row.active, false)
  assert.equal(row.differences[0].lost, 'VECX')
  assert.equal(snapshot.users[0].active, true)
})

test('recuentos usan rol principal actual, no propuesta ni etiquetas legacy extra', () => {
  const snapshot = fixture()
  assert.equal(currentRoleKey(snapshot, snapshot.users[0]), 'gerente')
  assert.equal(currentRoleKey(snapshot, snapshot.users[1]), 'comercial')
  assert.equal(currentRoleKey(snapshot, snapshot.users[2]), 'superadmin')
})

test('un borrador idéntico al original usa next exacto del servidor', () => {
  const snapshot = fixture()
  snapshot.users[0].next = { finanzas: 'VX' }
  assert.deepEqual(effectivePermissions(snapshot, snapshot.users[0], initialDrafts(snapshot)[0]), { finanzas: 'VX' })
})

test('Clientes V se expande a Draxton, Exagrid e hijos con el mismo helper del servidor', () => {
  const snapshot = { ...fixture(), sections: USERS_SECTIONS }
  const next = expandedPermissions(snapshot, 'contabilidad', { clientes: 'V', personal: 'VEC', nominas: 'VECX' })
  assert.equal(next.draxton, 'V')
  assert.equal(next.exagrid, 'V')
  const technical = AREA4_DRAXTON_TECHNICAL_MENU.map(item => item.section)
  assert.equal(technical.length, 8)
  assert.ok(technical.every(key => next[key] === 'V'))
  assert.equal(USERS_SECTIONS.filter(section => section.key.startsWith('draxton-') && next[section.key].includes('V')).length, 8)
  assert.equal(next['draxton-actuaciones-facturables'], '')
  assert.equal(next.nominas, '')
})

test('Técnico Draxton tiene ocho hijos VE pero no padre; Gastos sin código no se concede', () => {
  const snapshot = { ...fixture(), sections: USERS_SECTIONS }
  const next = expandedPermissions(snapshot, 'draxton', {})
  assert.equal(next.draxton, '')
  const technical = AREA4_DRAXTON_TECHNICAL_MENU.map(item => item.section)
  assert.equal(technical.length, 8)
  assert.ok(technical.every(key => next[key] === 'VE'))
  assert.equal(USERS_SECTIONS.filter(section => section.key.startsWith('draxton-') && next[section.key].includes('V')).length, 8)
  assert.equal(next['draxton-actuaciones-facturables'], '')
  if (!USERS_SECTIONS.find(section => section.key === 'gastos')!.codes.length) assert.equal(next.gastos, '')
})
