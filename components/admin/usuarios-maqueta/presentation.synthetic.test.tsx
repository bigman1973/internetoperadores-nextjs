import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { AppRouterContext, type AppRouterInstance } from 'next/dist/shared/lib/app-router-context.shared-runtime'
import { APPROVED_ROLES } from '@/lib/area4/approved-roles'
import type { UsersProposal, UsersSnapshot } from '@/lib/area4/users-contract'

// El kit y los componentes son reales; Node no procesa hojas de estilo.
const require = createRequire(resolve(process.cwd(), 'components/admin/usuarios-maqueta/presentation.synthetic.test.tsx'))
const priorCss = require.extensions['.css']
require.extensions['.css'] = () => {}
const fontPath = require.resolve('../../io-ui/fonts')
const priorFonts = require.cache[fontPath]
require.cache[fontPath] = { exports: { ioFontClasses: 'synthetic-fonts' } } as NodeModule
let UsersPanel: typeof import('./UsersPanel').default
let ApplyDialog: typeof import('./ApplyDialog').default
let ChangesTable: typeof import('./Tables').ChangesTable
let RolesTable: typeof import('./Tables').RolesTable
let UsuariosAdminClient: typeof import('../UsuariosAdminClient').default
try {
  UsersPanel = require('./UsersPanel').default
  ApplyDialog = require('./ApplyDialog').default
  ;({ ChangesTable, RolesTable } = require('./Tables'))
  UsuariosAdminClient = require('../UsuariosAdminClient').default
} finally {
  if (priorFonts) require.cache[fontPath] = priorFonts
  else delete require.cache[fontPath]
  if (priorCss) require.extensions['.css'] = priorCss
  else delete require.extensions['.css']
}

function renderClient(current: UsersSnapshot) {
  const unexpectedNavigation = () => { throw new Error('SSR sintético no navega ni actualiza rutas') }
  const router: AppRouterInstance = {
    back: unexpectedNavigation, forward: unexpectedNavigation, refresh: unexpectedNavigation,
    push: unexpectedNavigation, replace: unexpectedNavigation, prefetch: unexpectedNavigation,
  }
  return renderToStaticMarkup(<AppRouterContext.Provider value={router}>
    <UsuariosAdminClient initialSnapshot={current} />
  </AppRouterContext.Provider>)
}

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

function renderDialog(current: UsersSnapshot, proposal = current.proposal, busy = false) {
  return renderToStaticMarkup(<ApplyDialog snapshot={current} proposal={proposal} busy={busy}
    error="" onClose={() => {}} onApply={() => { throw new Error('SSR no aplica cambios') }} />)
}

function kpiFixture(): UsersSnapshot {
  const current = structuredClone(snapshot)
  const person = current.users[0]
  current.roles = structuredClone(APPROVED_ROLES)
  current.users = [
    { ...person, currentRoleLabel: 'Gerente + RRHH', role: 'empleado' },
    { ...person, id: 102, name: 'Propietario ficticio', email: 'owner@example.test', role: 'superadmin',
      currentRoleLabel: 'Superadmin', protected: true, protectionReason: 'Propietario protegido' },
    { ...person, id: 103, name: 'Gerente inactivo', email: 'inactivo@example.test', role: 'gerente', currentRoleLabel: 'Gerente', active: false },
    { ...person, id: 104, name: 'Comercial ficticio', email: 'comercial@example.test', role: 'gerente', currentRoleLabel: 'Comercial' },
    { ...person, id: 105, name: 'Gerente con perfil', email: 'perfil@example.test', role: 'draxton', currentRoleLabel: 'Gerente · Perfil anterior' },
  ]
  current.proposal.drafts = current.users.filter(item => !item.protected).map(item => ({
    userId: item.id, role: item.role, active: item.active, extras: { ...item.extras },
  }))
  current.proposal.rows = current.proposal.drafts.map(draft => {
    const user = current.users.find(item => item.id === draft.userId)!
    return { ...draft, name: user.name, currentRoleLabel: user.currentRoleLabel,
      changes: user.id === 104, differences: structuredClone(snapshot.proposal.rows[0].differences) }
  })
  return current
}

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
  assert.doesNotMatch(roles, /<details[^>]*\bopen(?:=|>)/)
  const changes = renderToStaticMarkup(<ChangesTable snapshot={snapshot} rows={snapshot.proposal.rows} />)
  assert.match(changes, /confirmar, exportar/)
  assert.doesNotMatch(changes, />CX</)
  assert.match(render(), /Conciliar · ver, editar/)
  assert.match(render(), /Conciliar: confirmar se pierde/)
  assert.match(render(), /Conciliar: exportar se pierde/)
})

test('los avisos están plegados y aplicar sigue bloqueado sin confirmación', () => {
  const html = renderDialog(snapshot)
  assert.match(html, /<details><summary class="small muted">Detalles de la revisión · 1 avisos<\/summary>/)
  assert.doesNotMatch(html, /<details[^>]*\bopen(?:=|>)/)
  assert.match(html, /Confirmo que he revisado todas las pérdidas/)
  assert.match(html, /<button[^>]+disabled=""[^>]*>Confirmar y aplicar esta revisión<\/button>/)
})

test('la cabecera tiene cuatro KPI calculados con personas activas y cambios efectivos del servidor', () => {
  const current = kpiFixture()
  const before = structuredClone(current)
  const html = renderClient(current)
  const kpis = [...html.matchAll(/<div class="kpi"><div class="eyebrow">([^<]+)<\/div><div class="v[^\"]*">(\d+)<\/div>/g)]
    .map(match => [match[1], Number(match[2])])
  assert.equal((html.match(/class="kpi"/g) ?? []).length, 4)
  assert.deepEqual(kpis, [['Personas activas', 4], ['Superadmin', 1], ['Gerentes', 2], ['Cambios propuestos', 1]])
  assert.match(html, /Condiciones y motivos pendientes/)
  assert.match(html, /<details id="area4-review-details">/)
  assert.match(html, /<details class="small muted area4-footnote"><summary>Cómo se revisan los cambios/)
  assert.match(html, /Revisar en servidor \(sin aplicar\)/)
  assert.match(html, /Restaurar sin aplicar/)
  assert.doesNotMatch(html, /<dialog\b/)
  assert.deepEqual(current, before)
  const roles = renderToStaticMarkup(<RolesTable snapshot={current} />)
  assert.match(roles, /Gerente<div class="small muted">2 pers\.<\/div>/)
  assert.match(roles, /Superadmin<div class="small muted">1 pers\.<\/div>/)
})

test('una etiqueta legacy distinta conserva Hoy y Quedaría sin marcar cambios efectivos en la lista', () => {
  const current = structuredClone(snapshot)
  current.roles = structuredClone(APPROVED_ROLES)
  current.users[0].role = 'draxton'
  current.users[0].currentRoleLabel = 'Empleado'
  current.proposal.drafts[0].role = 'draxton'
  current.proposal.rows[0].role = 'draxton'
  current.proposal.rows[0].changes = false
  const html = renderToStaticMarkup(<UsersPanel snapshot={current} drafts={current.proposal.drafts}
    rows={current.proposal.rows} selectedId={101} onSelect={() => { throw new Error('SSR no selecciona') }}
    onUpdate={() => { throw new Error('SSR no modifica') }} onAction={() => { throw new Error('SSR no actúa') }}
    events={[]} auditLoading={false} auditError="" auditCursor={null} onLoadHistory={() => {}} busy={false} />)
  assert.match(html, /Técnico Draxton/)
  assert.doesNotMatch(html, /<span class="chg">cambia<\/span>/)
  const changes = renderToStaticMarkup(<ChangesTable snapshot={current} rows={current.proposal.rows} />)
  assert.match(changes, /Empleado<div class="muted">Activa/)
  assert.match(changes, /<b>Técnico Draxton<\/b>/)
  // La comparación descriptiva de etiquetas no es el oráculo del KPI ni del lote.
  assert.equal(current.proposal.rows[0].changes, false)
})

test('confirmación humana preexistente conserva texto completo y comienza desmarcada', () => {
  const html = renderDialog(snapshot)
  assert.match(html, /Confirmo que he revisado todas las pérdidas, ganancias, cambios de rol y cambios de estado de esta revisión\. Las cuentas protegidas no se modificarán\./)
  assert.match(html, /<input[^>]+type="checkbox"/)
  assert.doesNotMatch(html, /<input[^>]+checked(?:=|\s|>)/)
  assert.match(html, /Cancelar, conservar borrador/)
  assert.match(html, /Referencia:/)
  assert.match(html, new RegExp(snapshot.proposal.revision))
})

test('bloqueo prudente RRHH y salarial sigue visible y deshabilita confirmación y aplicación', () => {
  const current = structuredClone(snapshot)
  current.proposal.rows[0].blockedReason = 'Personal sin nóminas no está aislado: API de empleados incluye nóminas/salarios y usa admin.personal.empleados. Requiere separación autorizada del dueño del módulo.'
  const html = renderDialog(current)
  assert.match(html, /Resuelve estos cambios bloqueados antes de confirmar/)
  assert.match(html, /Personal sin nóminas no está aislado/)
  assert.match(html, /nóminas\/salarios/)
  assert.match(html, /<input[^>]+type="checkbox"[^>]+disabled=""/)
  assert.match(html, /<button[^>]+disabled=""[^>]*>Confirmar y aplicar esta revisión<\/button>/)
  const client = renderClient(current)
  assert.match(client, /<button[^>]+disabled=""[^>]*>Aplicar los cambios<\/button>/)
  assert.match(client, /El lote contiene cambios bloqueados/)
})

test('entorno no autorizado, ocupación y revisión sin cambios mantienen aplicar deshabilitado', () => {
  const disabledEnvironment = structuredClone(snapshot)
  disabledEnvironment.applyingAllowed = false
  assert.match(renderDialog(disabledEnvironment), /En este entorno no se pueden aplicar cambios/)
  assert.match(renderDialog(disabledEnvironment), /<input[^>]+type="checkbox"[^>]+disabled=""/)
  for (const html of [renderDialog(disabledEnvironment), renderDialog(snapshot), renderDialog({
    ...snapshot, proposal: { ...snapshot.proposal, rows: snapshot.proposal.rows.map(row => ({ ...row, changes: false })) },
  })]) {
    assert.match(html, /<button[^>]+disabled=""[^>]*>Confirmar y aplicar esta revisión<\/button>/)
  }
  assert.match(renderDialog(snapshot, snapshot.proposal, true), /<button[^>]+disabled=""[^>]*>Aplicando…<\/button>/)
})

// Harness de estados/efectos, no DOM: ejecuta el hook real con React aislado.
// No sustituye lógica de borradores, ACL ni preview; no importa Prisma ni APIs.
// Los tests SSR anteriores siguen usando React real. Ambas cachés se restauran.
function mountWorkspace(initial: UsersSnapshot) {
  type Hook = typeof import('./useUsersDraft').useUsersDraft
  const values: unknown[] = []
  const mountedEffects = new Set<number>()
  const effects: React.EffectCallback[] = []
  let cursor = 0
  const reactPath = require.resolve('react')
  const realReact = require('react')
  const priorReact = require.cache[reactPath]
  const hookPath = require.resolve('./useUsersDraft')
  const priorHook = require.cache[hookPath]
  let hook!: Hook
  const hooks = {
    ...realReact,
    useState<T>(initialValue: T | (() => T)) {
      const index = cursor++
      if (!(index in values)) values[index] = typeof initialValue === 'function' ? (initialValue as () => T)() : initialValue
      const setState = (next: React.SetStateAction<T>) => {
        values[index] = typeof next === 'function' ? (next as (previous: T) => T)(values[index] as T) : next
      }
      return [values[index] as T, setState] as const
    },
    useMemo<T>(compute: () => T) { cursor++; return compute() },
    useEffect(effect: React.EffectCallback, deps?: React.DependencyList) {
      const index = cursor++
      assert.deepEqual(deps, [], 'este harness solo reproduce el efecto inicial de almacenamiento del hook MAIN')
      if (!mountedEffects.has(index)) { mountedEffects.add(index); effects.push(effect) }
    },
  }
  try {
    require.cache[reactPath] = { ...priorReact, exports: hooks } as NodeModule
    delete require.cache[hookPath]
    hook = require('./useUsersDraft').useUsersDraft
  } finally {
    if (priorReact) require.cache[reactPath] = priorReact
    else delete require.cache[reactPath]
    if (priorHook) require.cache[hookPath] = priorHook
    else delete require.cache[hookPath]
  }
  const current = () => { cursor = 0; return hook(initial) }
  current()
  for (const effect of effects.splice(0)) effect()
  return { current }
}

type SyntheticCall = { url: string; method: string; body: Record<string, unknown> | null }
async function withSyntheticIO(current: UsersSnapshot, run: (calls: SyntheticCall[], storage: Map<string, string>) => Promise<void>, preview: UsersProposal = current.proposal) {
  const priorFetch = globalThis.fetch
  const priorWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const calls: SyntheticCall[] = []
  const storage = new Map<string, string>()
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, value) },
      removeItem: (key: string) => { storage.delete(key) },
    },
  } })
  globalThis.fetch = async (input, init) => {
    const call: SyntheticCall = { url: String(input), method: init?.method ?? 'GET',
      body: typeof init?.body === 'string' ? JSON.parse(init.body) : null }
    calls.push(call)
    assert.equal(call.url, '/api/admin/usuarios/propuestas', 'sin usuarios, grants, plantillas ni otras APIs')
    assert.ok(call.method === 'GET' || (call.method === 'POST' && call.body?.action === 'preview'), 'solo lectura/preview; apply es un fallo del test')
    return new Response(JSON.stringify(call.method === 'GET' ? structuredClone(current) : { proposal: structuredClone(preview) }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    })
  }
  try { await run(calls, storage) } finally {
    globalThis.fetch = priorFetch
    if (priorWindow) Object.defineProperty(globalThis, 'window', priorWindow)
    else Reflect.deleteProperty(globalThis, 'window')
  }
}

test('SSR, montar, cargar, guardar/restaurar y preview no aplican usuarios, grants ni plantillas', async () => {
  const current = structuredClone(snapshot)
  const before = structuredClone(current)
  const preview = { ...structuredClone(current.proposal), revision: 'b'.repeat(64) }
  await withSyntheticIO(current, async (calls, storage) => {
    renderClient(current)
    const mounted = mountWorkspace(current)
    assert.deepEqual(calls, [], 'SSR y efecto inicial no aplican ni solicitan datos')
    assert.equal(mounted.current().confirmOpen, false)
    await mounted.current().applyConfirmed()
    assert.deepEqual(calls, [], 'sin revisión no hay aplicación')
    await mounted.current().refreshSnapshot(true)
    assert.equal(mounted.current().error, '')
    assert.deepEqual(calls.map(call => [call.method, call.body?.action]), [['GET', undefined]])
    mounted.current().saveLocal()
    assert.equal(storage.size, 1)
    mounted.current().restoreLocal()
    assert.equal(mounted.current().error, '')
    assert.equal(calls.length, 1, 'guardar/restaurar permanece local')
    await mounted.current().preparePreview()
    assert.equal(mounted.current().error, '')
    assert.equal(mounted.current().confirmOpen, true)
    assert.equal(mounted.current().proposal?.revision, preview.revision)
    assert.deepEqual(calls.map(call => [call.method, call.body?.action]), [['GET', undefined], ['POST', 'preview']])
    assert.deepEqual(calls[1].body, { action: 'preview', drafts: current.proposal.drafts })
    mounted.current().setConfirmOpen(false)
    mounted.current().updateDraft(101, { active: false })
    assert.equal(mounted.current().proposal, null, 'una edición invalida la revisión anterior')
    assert.equal(calls.length, 2, 'cerrar y editar no aplican')
    assert.deepEqual(current, before, 'snapshot de usuarios y plantillas inmutable')
  }, preview)
})

test('detalle residual con changes=false no prepara preview ni abre confirmación al montar', async () => {
  const current = structuredClone(snapshot)
  current.proposal.rows[0].changes = false
  await withSyntheticIO(current, async calls => {
    const mounted = mountWorkspace(current)
    assert.equal(mounted.current().changedCount, 0)
    assert.deepEqual(mounted.current().rows[0].differences, current.proposal.rows[0].differences)
    await mounted.current().preparePreview()
    assert.deepEqual(calls, [])
    assert.equal(mounted.current().confirmOpen, false)
    assert.equal(mounted.current().proposal, null)
  })
})

test('una revisión bloqueada por Personal/salarios no se aplica aunque el entorno permita aplicar', async () => {
  const current = structuredClone(snapshot)
  const preview = structuredClone(current.proposal)
  preview.rows[0].blockedReason = 'Personal sin nóminas no está aislado; requiere separación autorizada del módulo salarial.'
  await withSyntheticIO(current, async calls => {
    const mounted = mountWorkspace(current)
    await mounted.current().preparePreview()
    assert.equal(mounted.current().confirmOpen, true)
    await mounted.current().applyConfirmed()
    assert.match(mounted.current().error, /cambios bloqueados/)
    assert.deepEqual(calls.map(call => call.body?.action), ['preview'])
  }, preview)
})

test('un entorno no autorizado permite revisar sin aplicar, aun con propuesta disponible', async () => {
  const current = structuredClone(snapshot)
  current.applyingAllowed = false
  await withSyntheticIO(current, async calls => {
    const mounted = mountWorkspace(current)
    await mounted.current().preparePreview()
    assert.equal(mounted.current().confirmOpen, true)
    await mounted.current().applyConfirmed()
    assert.deepEqual(calls.map(call => call.body?.action), ['preview'])
  })
})
