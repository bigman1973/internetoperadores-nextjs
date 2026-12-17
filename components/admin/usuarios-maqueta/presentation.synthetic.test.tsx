import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { UsersSnapshot } from '@/lib/area4/users-contract'

// El kit y los componentes son reales; Node no procesa hojas de estilo.
const require = createRequire(resolve(process.cwd(), 'components/admin/usuarios-maqueta/presentation.synthetic.test.tsx'))
const priorCss = require.extensions['.css']
require.extensions['.css'] = () => {}
const fontPath = require.resolve('../../io-ui/fonts')
const priorFonts = require.cache[fontPath]
require.cache[fontPath] = { exports: { ioFontClasses: 'synthetic-fonts' } } as NodeModule
const { default: UsersPanel } = require('./UsersPanel')
const { default: ApplyDialog } = require('./ApplyDialog')
const { ChangesTable, RolesTable } = require('./Tables')
if (priorFonts) require.cache[fontPath] = priorFonts
else delete require.cache[fontPath]
if (priorCss) require.extensions['.css'] = priorCss
else delete require.extensions['.css']

const snapshot: UsersSnapshot = {
  users: [{ id: 101, name: 'Persona ficticia', email: 'persona@example.test', active: true, lastAccess: null,
    currentRoleLabel: 'Empleado', role: 'empleado', extras: { finanzas: 'VE' }, current: { finanzas: 'VECX' },
    next: { finanzas: 'VE' }, protected: false }],
  roles: [{ key: 'empleado', name: 'Empleado', description: 'Portal y peticiones', permissions: { finanzas: 'VE' } }],
  sections: [{ key: 'finanzas', label: 'Conciliar', group: 'Finanzas', codes: ['admin.finanzas'] }],
  proposal: { revision: 'a'.repeat(64), drafts: [{ userId: 101, role: 'empleado', active: true, extras: { finanzas: 'VE' } }],
    rows: [{ userId: 101, name: 'Persona ficticia', currentRoleLabel: 'Empleado', role: 'empleado', active: true,
      extras: { finanzas: 'VE' }, changes: true, differences: [{ section: 'admin.finanzas', label: 'Conciliar', lost: 'CX', gained: '' }] }] },
  applyingAllowed: true, environmentLabel: 'Prueba sin BD', warnings: ['Aviso ficticio de revisión'],
}

const render = () => renderToStaticMarkup(<UsersPanel snapshot={snapshot} drafts={snapshot.proposal.drafts}
  rows={snapshot.proposal.rows} selectedId={101} onSelect={() => {}} onUpdate={() => {}} onAction={() => {}}
  events={[]} auditLoading={false} auditError="" auditCursor={null} onLoadHistory={() => {}} busy={false} />)

test('la tabla principal ocupa una columna y la ficha empieza plegada', () => {
  const html = render()
  assert.match(html, /grid-template-columns:minmax\(0, 1fr\)/)
  assert.match(html, /<summary class="btn">Ficha y permisos de Persona ficticia<\/summary>/)
  assert.doesNotMatch(html, /<details[^>]*\bopen(?:=|>)/)
  assert.match(html, /Personas y permisos propuestos/)
  assert.match(html, /<th class="c" scope="col">confirmar<\/th>/)
  assert.match(html, /Límites de estos permisos/)
  assert.doesNotMatch(html, /VISOR|guardias|ACL/)
})

test('las tablas muestran acciones con nombre, sin abreviaturas', () => {
  const roles = renderToStaticMarkup(<RolesTable snapshot={snapshot} />)
  assert.match(roles, /ver · editar/)
  assert.match(roles, /Detalle y límites de los roles/)
  const changes = renderToStaticMarkup(<ChangesTable snapshot={snapshot} rows={snapshot.proposal.rows} />)
  assert.match(changes, /confirmar, exportar/)
  assert.doesNotMatch(changes, />CX</)
})

test('los avisos están plegados y aplicar sigue bloqueado sin confirmación', () => {
  const html = renderToStaticMarkup(<ApplyDialog snapshot={snapshot} proposal={snapshot.proposal} busy={false}
    error="" onClose={() => {}} onApply={() => { throw new Error('SSR no aplica cambios') }} />)
  assert.match(html, /<details><summary class="small muted">Detalles de la revisión · 1 avisos<\/summary>/)
  assert.doesNotMatch(html, /<details[^>]*\bopen(?:=|>)/)
  assert.match(html, /Confirmo que he revisado todas las pérdidas/)
  assert.match(html, /<button[^>]+disabled=""[^>]*>Confirmar y aplicar esta revisión<\/button>/)
})
