import assert from 'node:assert/strict'
import test from 'node:test'
import { area4CanManagePayroll, area4PayrollSurface, area4OwnPayrollDownload, area4CanReadOwnPayrollDocument } from '../lib/area4/payroll-access'

process.env.AREA4_OWNER_USER_ID = '3'
const owner = { id: 3, activo: true, rol: 'SUPER_ADMIN', email: 'owner@example.invalid' }
const reviewer = { id: 21, activo: true, rol: 'GERENTE', email: 'david.perez@internetoperadores.com' }
const accounting = { id: 22, activo: true, rol: 'CONTABILIDAD', email: 'accounting@example.invalid' }

test('propietario nativo y revisor base; ningún rol ni entorno amplía salario', () => {
  assert.equal(area4CanManagePayroll(owner), true)
  assert.equal(area4CanManagePayroll(reviewer), true)
  for (const user of [accounting, { ...accounting, rol: 'RRHH' }, { ...accounting, rol: 'GERENTE' }, { ...owner, id: 23 }, { ...reviewer, activo: false }]) assert.equal(area4CanManagePayroll(user), false)
  assert.equal(area4CanManagePayroll(owner, true), false)
  assert.equal(area4CanManagePayroll(reviewer, true), false)
  process.env.AREA5_REVISORES = accounting.email
  assert.equal(area4CanManagePayroll({ ...accounting, rol: 'GERENTE' }), false)
  delete process.env.AREA5_REVISORES
})
test('superficies salariales cerradas; lista y ficha RRHH quedan al contrato seguro', () => {
  for (const p of ['/admin/empleados/nominas','/admin/empleados/escenarios-salariales','/api/admin/nominas/upload','/api/admin/nominas/debug','/api/admin/nominas/sync','/api/admin/finanzas/nominas','/api/admin/finanzas/nominas-propuestas','/api/admin/finanzas/nominas/empleados','/api/admin/empleados/condiciones-salariales','/api/admin/empleados/escenarios-salariales/informe','/api/admin/empleados/simulacion-salarial/informe','/api/admin/empleados/organigrama/informe','/api/admin/empleados/28/documentos/99']) assert.equal(area4PayrollSurface(p), true, p)
  for (const p of ['/api/admin/empleados','/api/admin/empleados/28','/api/empleado/nominas','/empleado/nominas','/api/admin/empleados/plan-carrera']) assert.equal(area4PayrollSurface(p), false, p)
  assert.equal(area4OwnPayrollDownload('/api/admin/nominas/download/FILE-1', 'GET'), 'FILE-1')
  assert.equal(area4OwnPayrollDownload('/api/admin/nominas/download/FILE-1', 'POST'), null)
})
test('descarga solo de documento relacionado con empleado propio, incluido legado', async () => {
  let employeeId = 'employee-28', documentEmployeeId = 'employee-28', legacy = false
  const db = { empleado: { findFirst: async () => ({ id: employeeId }) }, nominaDocumento: { findUnique: async () => legacy ? null : ({ nomina: { empleadoId: documentEmployeeId } }) }, nomina: { findFirst: async () => ({ empleadoId: documentEmployeeId }) } }
  assert.equal(await area4CanReadOwnPayrollDocument(db, accounting.email, 'FILE-1'), true)
  documentEmployeeId = 'employee-29'
  assert.equal(await area4CanReadOwnPayrollDocument(db, accounting.email, 'FILE-1'), false)
  legacy = true
  assert.equal(await area4CanReadOwnPayrollDocument(db, accounting.email, 'FILE-1'), false)
  employeeId = 'employee-29'
  assert.equal(await area4CanReadOwnPayrollDocument(db, accounting.email, 'FILE-1'), true)
  assert.equal(await area4CanReadOwnPayrollDocument(db, null, 'FILE-1'), false)
  assert.equal(await area4CanReadOwnPayrollDocument(db, accounting.email, '../FILE'), false)
})
