import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Session } from 'next-auth'
import { canReadPanelStatus, panelStatusStagingEnabled } from '../lib/estado-panel/access'
import { withPanelStatusSummary, withPanelStatusUnavailable } from '../lib/estado-panel/dashboard'
import PanelStatusView from '../components/admin/estado-panel/PanelStatusView'
import type { PanelStatus } from '../lib/estado-panel/types'
import type { DashboardModel } from '../lib/area4/dashboard-contract'

const oldOwner = process.env.AREA4_OWNER_USER_ID
process.env.AREA4_OWNER_USER_ID = '3'
test.after(() => { if (oldOwner === undefined) delete process.env.AREA4_OWNER_USER_ID; else process.env.AREA4_OWNER_USER_ID = oldOwner })
const session = { user: { id: '3', userType: 'admin', role: 'SUPER_ADMIN' }, expires: '2027-01-01' } as Session
const principal = { id: 3, activo: true, rol: 'SUPER_ADMIN', roles: [] }
const status: PanelStatus = { generatedAt: '2026-12-24T16:00:00.000Z', day: '2026-12-24',
  processes: [{ id: 'isp', name: 'Lectura ISP', lastRunAt: null, result: 'Sin datos', processedRows: null, error: null, light: 'amber', detail: 'Sin registro fiable.', href: '/admin/crm/isp', evidence: 'Registros guardados.' },
    { id: 'onedrive', name: 'Facturas OneDrive', lastRunAt: '2026-12-24T15:00:00.000Z', result: 'Correcto', processedRows: 0, error: null, light: 'green', detail: 'Cero filas nuevas.', href: '/admin/finanzas/facturas', evidence: 'Ejecución guardada.' }],
  alerts: [{ key: 'wrong-customer', label: 'Cliente distinto del contrato', state: 'ready', count: 2, detail: 'Dos diferencias comprobadas.', items: [], truncated: false },
    { key: 'missing-payment', label: 'Cobro esperado', state: 'unavailable', count: null, detail: 'No se puede comprobar.', items: [], truncated: false }] }
const model = { version: 1, role: 'superadmin', owner: true, acting: false, actorId: 3, viewerId: 3,
  columns: [[{ id: 'decisiones', title: 'Necesita tu decisión', sectionKey: 'inicio', help: '', state: 'empty' }], [{ id: 'avisos', title: 'Avisos', sectionKey: 'inicio', help: '', state: 'empty' }]], kpis: [] } as unknown as DashboardModel

test('solo propietario SUPER_ADMIN vivo, sin actuación y con identidad coincidente', () => {
  assert.equal(canReadPanelStatus(session, principal), true)
  for (const p of [null, { ...principal, activo: false }, { ...principal, id: 4 }, { ...principal, rol: 'GERENTE' }, { ...principal, rol: 'CONTABILIDAD' }, { ...principal, rol: 'VISOR' }]) assert.equal(canReadPanelStatus(session, p), false)
  assert.equal(canReadPanelStatus(null, principal), false)
  assert.equal(canReadPanelStatus({ ...session, impersonation: {} } as Session, principal), false)
  assert.equal(canReadPanelStatus({ ...session, user: { ...session.user, userType: 'cliente' } } as Session, principal), false)
})
test('conserva staging preview y permite solo Production Main con target ausente o production', () => {
  const allowedEnvironments: ReadonlyArray<Record<string, string | undefined>> = [
    { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging' },
    { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'staging', VERCEL_TARGET_ENV: 'custom-stage' },
    { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main' },
    { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main', VERCEL_TARGET_ENV: 'production' },
  ]
  const deniedEnvironments: ReadonlyArray<Record<string, string | undefined>> = [
    {},
    { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'staging' },
    { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'staging', VERCEL_TARGET_ENV: 'production' },
    { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'main' },
    { VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'main', VERCEL_TARGET_ENV: 'production' },
    { VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'feature', VERCEL_TARGET_ENV: 'production' },
    { VERCEL_ENV: 'development', VERCEL_GIT_COMMIT_REF: 'main', VERCEL_TARGET_ENV: 'production' },
    { VERCEL_ENV: 'production', VERCEL_TARGET_ENV: 'production' },
    { VERCEL_GIT_COMMIT_REF: 'main', VERCEL_TARGET_ENV: 'production' },
    ...['preview', 'staging', 'development', 'custom-prod', ''].map(VERCEL_TARGET_ENV => ({
      VERCEL_ENV: 'production', VERCEL_GIT_COMMIT_REF: 'main', VERCEL_TARGET_ENV,
    })),
  ]
  for (const env of allowedEnvironments) assert.equal(panelStatusStagingEnabled(env), true, JSON.stringify(env))
  for (const env of deniedEnvironments) assert.equal(panelStatusStagingEnabled(env), false, JSON.stringify(env))
})
test('decisiones y avisos reciben el resumen sin convertir unknown en cero', () => {
  const projected = withPanelStatusSummary(model, status)
  assert.equal(projected.columns[0][0].rows?.[0].title, 'Cliente distinto del contrato')
  assert.ok(projected.columns[1][0].rows?.some(row => row.badge === 'Sin dato'))
  assert.ok(projected.columns[1][0].rows?.some(row => row.title === 'Procesos por revisar'))
  assert.equal(model.columns[0][0].rows, undefined)
})
test('resumen no viaja a otros roles, personas ni Actuar como', () => {
  for (const changed of [{ role: 'gerente' }, { owner: false }, { acting: true }, { previewingPerson: true }, { actorId: 4 }]) {
    const preview = { ...model, ...changed } as DashboardModel
    assert.equal(withPanelStatusSummary(preview, status), preview)
  }
})
test('pantalla diferencia cero real, sin registro y fuente no disponible con semáforo textual', () => {
  const html = renderToStaticMarkup(<PanelStatusView model={status} />)
  assert.match(html, /Estado del panel/)
  assert.match(html, /Sin registro/)
  assert.match(html, /Sin dato/)
  assert.match(html, />0<\/dd>/)
  assert.match(html, /Sin datos fiables/)
  assert.match(html, /Al día/)
  assert.match(html, /Revisar/)
  assert.doesNotMatch(html, /<button|<form|Sincronizar ahora|Enviar correo/)
  assert.match(html, /no ejecuta procesos/)
})
test('API GET únicamente y consulta posterior a guardia viva; página posterior a permiso', () => {
  const api = readFileSync('app/api/admin/estado-panel/route.ts', 'utf8')
  assert.match(api, /export async function GET/)
  assert.doesNotMatch(api, /export (?:async )?function (POST|PUT|PATCH|DELETE)/)
  assert.ok(api.indexOf('if (access.ok === false)') < api.indexOf('await readPanelStatus()'))
  assert.match(api, /private, no-store/)
  const page = readFileSync('app/admin/estado-panel/page.tsx', 'utf8')
  assert.ok(page.indexOf('if (!canReadPanelStatus') < page.indexOf('await readPanelStatus()'))
})

test('casos comprobados con total desconocido se muestran como mínimo, no como cero', () => {
  const partial: PanelStatus = { ...status, alerts: [{ key: 'pending-confirming', label: 'Liquidación pendiente', state: 'unavailable', count: null, detail: 'Hay un caso confirmado y otros sin poder comprobar.', truncated: false, items: [{ id: 'known', title: 'Caso comprobado', detail: 'Pendiente de revisar.', light: 'amber', href: '/admin/finanzas/conciliar', action: 'Revisar' }] }] }
  const projected = withPanelStatusSummary(model, partial)
  assert.equal(projected.columns[0][0].rows?.[0].badge, '≥ 1')
  const html = renderToStaticMarkup(<PanelStatusView model={partial} />)
  assert.match(html, /≥ 1/)
  assert.match(html, /total incompleto/)
  assert.match(html, /Caso comprobado/)
})

test('monitor caído conserva Dashboard y añade un aviso sin inventar cero incidencias', () => {
  const projected = withPanelStatusUnavailable(model)
  assert.equal(projected.columns[0][0], model.columns[0][0])
  assert.equal(projected.columns[1][0].rows?.[0].badge, 'Sin dato')
  assert.match(projected.columns[1][0].rows?.[0].title ?? '', /No se ha podido comprobar/)
  for (const changed of [{ role: 'gerente' }, { owner: false }, { acting: true }, { previewingPerson: true }, { actorId: 4 }]) {
    const preview = { ...model, ...changed } as DashboardModel
    assert.equal(withPanelStatusUnavailable(preview), preview)
  }
})
test('resumen cliente no importa servidor ni bloquea el Dashboard con consultas de fuentes', () => {
  const source = readFileSync('components/admin/estado-panel/DashboardStatusClient.tsx', 'utf8')
  assert.match(source, /^'use client'/)
  assert.match(source, /useEffect/)
  assert.match(source, /fetch\('\/api\/admin\/estado-panel', \{ method: 'GET', cache: 'no-store'/)
  assert.match(source, /controller\.abort\(\)/)
  assert.match(source, /!model\.acting && !model\.previewingPerson/)
  assert.doesNotMatch(source, /@\/lib\/(prisma|estado-panel\/server)|readBusinessAlerts|readProcessStatuses|POST/)
})
