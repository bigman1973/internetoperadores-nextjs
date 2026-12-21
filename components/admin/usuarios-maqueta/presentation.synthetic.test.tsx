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

// Real Usuarios client + real Next router provider; reuse the snapshot, kit and
// CSS/font handling above. SSR deliberately runs no effects or HTTP requests.
const beforeClientCss = require.extensions['.css']
require.extensions['.css'] = () => {}
const { default: UsuariosAdminClient } = require('../UsuariosAdminClient')
if (beforeClientCss) require.extensions['.css'] = beforeClientCss
else delete require.extensions['.css']
const { AppRouterContext } = require('next/dist/shared/lib/app-router-context.shared-runtime')
const noRouterAction = () => { throw new Error('El render SSR no navega ni modifica la presentación') }
const router = { back: noRouterAction, forward: noRouterAction, refresh: noRouterAction,
  push: noRouterAction, replace: noRouterAction, prefetch: noRouterAction }
function renderUsuarios(menuOrderedStaging?: boolean) {
  const priorFetch = globalThis.fetch
  let requests = 0
  globalThis.fetch = (() => { requests++; throw new Error('La regresión de presentación no permite red ni PUT') }) as typeof fetch
  try {
    const props = menuOrderedStaging === undefined ? { initialSnapshot: snapshot } : { initialSnapshot: snapshot, menuOrderedStaging }
    const html = renderToStaticMarkup(<AppRouterContext.Provider value={router}><UsuariosAdminClient {...props} /></AppRouterContext.Provider>)
    assert.equal(requests, 0, 'el render real no envía requests ni escribe configuración')
    return html
  } finally { globalThis.fetch = priorFetch }
}

test('Usuarios ordenado staging muestra una nota readonly sin MenuControl ni controles PUT del menú', () => {
  const html = renderUsuarios(true)
  assert.match(html, /Menú ordenado · solo staging\./)
  assert.match(html, /Nadie pierde acceso a lo que ya ve hoy\./)
  assert.match(html, /Solo cambia DÓNDE está cada enlace\./)
  assert.match(html, /El interruptor guardado del menú anterior no se ha cambiado\./)
  const note = html.match(/<div class="note[^\"]*">(?:(?!<\/div>)[\s\S])*Menú ordenado(?:(?!<\/div>)[\s\S])*<\/div>/)?.[0]
  assert.ok(note, 'el aviso se renderiza con el componente Note real')
  assert.doesNotMatch(note, /<button|<input|<select|<form|href=/, 'la nota no incluye acciones de escritura ni navegación')
  assert.doesNotMatch(html, /aria-label="Menú nuevo"|Menú en 7 grupos|Elige quién verá el menú agrupado\.|Confirmar cambio de menú|>Apagado<|>Solo yo<|>Todos</, 'ningún control del antiguo interruptor PUT aparece en staging ordenado')
  assert.match(html, /Invitar por correo/, 'la nota no elimina el resto de Usuarios')
})

for (const [name, ordered] of [['false / producción', false], ['prop omitida / default', undefined]] as const) {
  test(`Usuarios ${name} mantiene MenuControl real y no muestra el aviso staging`, () => {
    const html = renderUsuarios(ordered)
    assert.doesNotMatch(html, /Menú ordenado · solo staging|Nadie pierde acceso a lo que ya ve hoy|Solo cambia DÓNDE está cada enlace|El interruptor guardado del menú anterior no se ha cambiado/)
    assert.match(html, /Menú en 7 grupos/)
    assert.match(html, /aria-label="Menú nuevo"/)
    for (const label of ['Apagado', 'Solo yo', 'Todos']) assert.match(html, new RegExp(`<button[^>]*>${label}<\/button>`))
    assert.match(html, /Comprobando configuración…/, 'el control mantiene su estado inicial de lectura')
  })
}
