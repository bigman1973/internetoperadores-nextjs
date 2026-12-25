import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import DiagnosticsWorkspace from '../components/admin/m17/DiagnosticsWorkspace'
import {
  createM17Editor, fetchM17Detail, fetchM17List, m17AccessClosed, m17EditorReducer,
  M17_DRAFT_LIMIT, M17RequestScope, M17UiError, saveM17Draft,
} from '../components/admin/m17/client'
import type { M17AuditEntry, M17DetailItem, M17EditorState } from '../components/admin/m17/client'
import {
  M17AuditTrail, M17DetailData, M17DraftEditor, M17JsonData, M17Processes, M17SubmissionList,
} from '../components/admin/m17/views'
import { M17_SECTIONS } from '../lib/m17/registry'

// Synthetic fixtures only: no database, grants, authenticated live session or external send.
const idA = '11111111-1111-4111-8111-111111111111'
const idB = '22222222-2222-4222-8222-222222222222'
const item: M17DetailItem = {
  id: idA, kind: 'ahorro', status: 'BORRADOR', score: 38, summary: 'Hipótesis de tiempo liberado, no caja garantizada.',
  name: 'Persona sintética', email: 'persona@example.invalid', company: 'Empresa de prueba', phone: null,
  createdAt: '2026-12-25T08:00:00.000Z', version: 4, draft: 'Borrador sintético pendiente de revisión humana.', reviewedAt: null, reviewedBy: null,
  answers: { sector: 'S1', processes: [{ taskId: 2, hoursPerMonth: 40, information: ['Excel'], automation: 'no-se', extraField: null }], advanced: { hourlyValue: null } },
  result: { kind: 'ahorro', scenarios: { pru: { curve: [{ month: 36, net: -30, cash: 0 }] } }, unknownField: { preserved: true } },
}
const audit: M17AuditEntry[] = [{ id: 'audit-1', actorId: 'actor-real-7', action: 'editar', createdAt: item.createdAt, version: 4 }]
const render = (element: React.ReactElement) => renderToStaticMarkup(element)
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
const signal = () => new AbortController().signal
async function withFetch(handler: typeof fetch, run: () => Promise<void>) {
  const previous = globalThis.fetch
  globalThis.fetch = handler
  try { await run() } finally { globalThis.fetch = previous }
}
function editorHtml(state: M17EditorState, canWrite = true, canReview = true) {
  return render(<M17DraftEditor editor={state} canWrite={canWrite} canReview={canReview} comparing={false}
    onEdit={() => {}} onConfirm={() => {}} onSave={() => {}} onCompare={() => {}} onRebase={() => {}} />)
}
function buttonTag(html: string, text: string): string {
  const tags = html.match(/<button\b[^>]*>[^<]*<\/button>/g) ?? []
  const tag = tags.find(value => value.includes(`>${text}</button>`))
  assert.ok(tag, `Button not found: ${text}`)
  return tag
}

test('SSR inicial: sólo estructura, carga, condiciones y avisos, nunca datos de demostración o acciones automáticas', () => {
  const html = render(<DiagnosticsWorkspace canWrite={false} canReview={false} />)
  for (const text of ['Diagnósticos', 'Cargando solicitudes', 'Sólo staging', '100 € + IVA', '60 días', '30 minutos', 'Sin cobro online', 'Nunca se envía automáticamente', 'Víctor y David', 'Selecciona una solicitud']) assert.ok(html.includes(text), text)
  assert.doesNotMatch(html, /persona@example|Empresa de prueba|Texto del borrador|Marcar como revisado|localStorage/)
})

test('SSR listado: muestra los tres tipos, estado, versión y paginación sin tabla ancha', () => {
  const html = render(<M17SubmissionList items={[item, { ...item, id: idB, kind: 'ciberseguridad' }, { ...item, id: 'c', kind: 'diagnostico' }]}
    selectedId={idA} loading={false} offset={20} hasMore onSelect={() => {}} onPage={() => {}} disabled={false} />)
  for (const text of ['Ahorro · IA y procesos', 'Ciberseguridad', 'Diagnóstico · madurez y sector', 'Versión 4', 'Página 2', 'aria-pressed="true"', 'Paginación de diagnósticos']) assert.ok(html.includes(text), text)
  assert.doesNotMatch(html, /<table/)
  assert.doesNotMatch(buttonTag(html, 'Anterior'), /disabled/)
  assert.doesNotMatch(buttonTag(html, 'Siguiente'), /disabled/)
})

test('SSR listado vacío y primera página cierran paginación sin inventar solicitudes', () => {
  const html = render(<M17SubmissionList items={[]} selectedId={null} loading={false} offset={0} hasMore={false}
    onSelect={() => {}} onPage={() => {}} disabled={false} />)
  assert.match(html, /No hay solicitudes/)
  assert.match(buttonTag(html, 'Anterior'), /disabled/)
  assert.match(buttonTag(html, 'Siguiente'), /disabled/)
  assert.doesNotMatch(html, /Empresa de prueba/)
})

test('SSR detalle escapa datos de contacto, JSON, borrador y auditoría; nunca interpreta HTML', () => {
  const attack = '<img src=x onerror="alert(1)"><script>alert(2)</script>'
  const malicious = { ...item, name: attack, company: attack, email: attack, draft: attack, answers: { processes: [{ unknown: attack }] }, result: { html: attack } }
  const html = render(<><M17DetailData item={malicious} /><M17AuditTrail audit={[{ ...audit[0], action: attack, actorId: attack }]} /><M17JsonData title="Dato" value={attack} /></>) + editorHtml(createM17Editor(malicious))
  assert.match(html, /&lt;img/)
  assert.match(html, /&lt;script/)
  assert.doesNotMatch(html, /<img|<script|dangerouslySetInnerHTML/)
})

test('SSR conserva answers/result íntegros, datos desconocidos, procesos y evolución a 36 meses', () => {
  const html = render(<M17DetailData item={item} />)
  for (const text of ['Respuestas completas · JSON', 'Resultado original completo · JSON', 'Procesos declarados · campos completos', 'extraField', 'null', 'unknownField', 'preserved', 'curve', '36', 'hoursPerMonth', 'no-se', 'seis áreas', 'no es una simple cancelación']) assert.ok(html.includes(text), text)
  assert.match(html, /No facilitado/)
  assert.doesNotMatch(html, /Última revisión registrada/)
})

test('SSR procesos del diagnóstico anidado y campos desconocidos se muestran sin inventar horas', () => {
  const nested = render(<M17Processes answers={{ savings: { processes: [{ taskId: 7, hoursPerMonth: null, unknown: { retained: 0 } }] }, maturity: Array(18).fill(null) }} />)
  assert.match(nested, /Procesos declarados/)
  assert.match(nested, /retained/)
  const unknown = render(<M17Processes answers={{ processes: { unexpectedFormat: 'conservar' } }} />)
  assert.match(unknown, /formato recibido, sin reinterpretar/)
  assert.match(unknown, /unexpectedFormat/)
  const empty = render(<M17Processes answers={{ sector: 'S1' }} />)
  assert.match(empty, /No hay procesos declarados/)
  assert.match(empty, /no se han inventado procesos ni horas/)
})

test('SSR historial funcional con fecha, actor, acción y versión reales; vacío sin eventos inventados', () => {
  const html = render(<M17AuditTrail audit={audit} />)
  for (const text of ['Historial de cambios', 'Fecha', 'Actor', 'Acción', 'Versión', 'actor-real-7', 'editar', '>4<', '2026']) assert.ok(html.includes(text), text)
  assert.doesNotMatch(html, /Víctor|David/)
  const empty = render(<M17AuditTrail audit={[]} />)
  assert.match(empty, /No hay entradas de auditoría disponibles/)
  assert.doesNotMatch(empty, /actor-real-7|editar/)
})

test('SSR permisos: consulta bloquea edición y no muestra revisión aunque canReview aislado sea true', () => {
  const html = editorHtml(createM17Editor(item), false, true)
  assert.match(html, /Vista de consulta/)
  assert.match(html, /<textarea[^>]*disabled/)
  assert.match(buttonTag(html, 'Guardar borrador'), /disabled/)
  assert.doesNotMatch(html, /Marcar como revisado/)
})

test('SSR edición y revisión independientes; revisar requiere confirmación humana no premarcada', () => {
  const state = createM17Editor(item)
  const writer = editorHtml(state, true, false)
  assert.doesNotMatch(buttonTag(writer, 'Guardar borrador'), /disabled/)
  assert.doesNotMatch(writer, /Marcar como revisado/)
  assert.match(writer, /No tienes permiso para marcar como revisado/)
  const reviewer = editorHtml(state)
  assert.match(reviewer, /type="checkbox"/)
  assert.doesNotMatch(reviewer, /checked=""/)
  assert.match(buttonTag(reviewer, 'Marcar como revisado'), /disabled/)
  assert.doesNotMatch(buttonTag(editorHtml({ ...state, reviewConfirmed: true }), 'Marcar como revisado'), /disabled/)
  assert.match(reviewer, /no IA generativa/)
  assert.match(reviewer, /David es la cara al cliente/)
  assert.match(reviewer, /este panel no lo invoca ni envía datos a terceros/)
})

test('SSR editor accesible, máximo 100.000, estado guardando y mínimos del servidor', () => {
  const state = createM17Editor(item)
  const html = editorHtml(state)
  assert.match(html, /<label for="m17-draft">/)
  assert.match(html, /aria-describedby="m17-draft-count m17-draft-help"/)
  assert.match(html, /maxLength="100000"/i)
  assert.match(html, /máximo 100\.000/)
  assert.match(html, /Sólo se guarda el borrador y su estado/)
  assert.match(buttonTag(editorHtml({ ...state, draft: 'x'.repeat(M17_DRAFT_LIMIT + 1) }), 'Guardar borrador'), /disabled/)
  assert.match(buttonTag(editorHtml({ ...state, draft: 'corto' }), 'Guardar borrador'), /disabled/)
  assert.match(buttonTag(editorHtml({ ...state, saving: true }), 'Guardando…'), /disabled/)
})

test('SSR borradores de más de 43K hasta 100.000 se conservan completos y permiten guardar y revisar', () => {
  assert.equal(M17_DRAFT_LIMIT, 100000)
  for (const length of [43001, 100000]) {
    const draft = 'Inicio\n' + 'x'.repeat(length - 11) + '\nFin'
    assert.equal(draft.length, length)
    const state = { ...createM17Editor({ ...item, draft }), reviewConfirmed: true }
    const html = editorHtml(state)
    assert.ok(html.includes(`>${draft}</textarea>`), 'El textarea conserva cada carácter')
    assert.ok(html.includes(`${length} / 100.000 caracteres`))
    assert.match(html, /aria-invalid="false"/)
    assert.doesNotMatch(buttonTag(html, 'Guardar borrador'), /disabled/)
    assert.doesNotMatch(buttonTag(html, 'Marcar como revisado'), /disabled/)
  }
  const oversized = 'x'.repeat(100001)
  const html = editorHtml({ ...createM17Editor({ ...item, draft: oversized }), reviewConfirmed: true })
  assert.ok(html.includes(`>${oversized}</textarea>`), 'El texto excedido se conserva sin recortar')
  assert.match(html, /aria-invalid="true"/)
  assert.match(buttonTag(html, 'Guardar borrador'), /disabled/)
  assert.match(buttonTag(html, 'Marcar como revisado'), /disabled/)
})

test('reductor: editar invalida confirmación; 409 no reemplaza texto ni versión ni reintenta', () => {
  const initial = { ...createM17Editor(item), reviewConfirmed: true }
  const edited = m17EditorReducer(initial, { type: 'edit', draft: 'Mi texto local con revisión pendiente.' })
  assert.equal(edited.reviewConfirmed, false)
  const saving = m17EditorReducer(edited, { type: 'save-start' })
  const conflict = m17EditorReducer(saving, { type: 'failure', error: new M17UiError(409, 'Conflicto de versión') })
  assert.equal(conflict.draft, edited.draft)
  assert.equal(conflict.version, 4)
  assert.equal(conflict.dirty, true)
  assert.equal(conflict.saving, false)
  assert.equal(conflict.conflict, true)
  const html = editorHtml(conflict)
  assert.match(html, /tu texto se conserva/)
  assert.match(buttonTag(html, 'Guardar borrador'), /disabled/)
  assert.match(html, /Cargar versión actual para comparar/)
})

test('reductor: comparar conserva borrador; sólo rebase explícito adopta versión, sin guardar ni confirmar', () => {
  const conflict = { ...createM17Editor(item), draft: 'Mi borrador local conserva cada carácter.', dirty: true, conflict: true }
  const latest = { ...item, version: 9, draft: 'Texto distinto guardado por otro actor.' }
  const compared = m17EditorReducer(conflict, { type: 'latest', item: latest })
  assert.equal(compared.version, 4)
  assert.equal(compared.draft, conflict.draft)
  const html = editorHtml(compared)
  assert.ok(html.includes(latest.draft))
  assert.ok(html.includes(conflict.draft))
  assert.match(html, /Continuar con mi texto sobre la versión 9/)
  const rebased = m17EditorReducer(compared, { type: 'rebase' })
  assert.equal(rebased.version, 9)
  assert.equal(rebased.draft, conflict.draft)
  assert.equal(rebased.conflict, false)
  assert.equal(rebased.dirty, true)
  assert.equal(rebased.reviewConfirmed, false)
})

test('reductor: respuesta real de guardado actualiza versión/estado; nunca inventa historial o envío', () => {
  const saved = m17EditorReducer({ ...createM17Editor(item), saving: true, dirty: true }, { type: 'save-ok', response: { ok: true, version: 5, status: 'REVISADO' } })
  assert.equal(saved.version, 5)
  assert.equal(saved.status, 'REVISADO')
  assert.equal(saved.draft, item.draft)
  assert.equal(saved.dirty, false)
  assert.equal(saved.reviewConfirmed, false)
  assert.match(saved.message!, /No se ha enviado nada/)
})

test('GET listado/detalle envían no-store, mismo origen, abort signal y paginación; detalle comprueba identidad', async () => {
  const calls: { url: string; init: RequestInit }[] = []
  const currentSignal = signal()
  await withFetch(async (url, init) => {
    calls.push({ url: String(url), init: init! })
    return String(url).includes('?id=') ? json({ item, audit, canWrite: true, canReview: false }) : json({ items: [item], hasMore: true, canWrite: false, canReview: true })
  }, async () => {
    const list = await fetchM17List(20, currentSignal)
    assert.equal(list.canWrite, false)
    assert.equal(list.canReview, true)
    const detail = await fetchM17Detail(idA, currentSignal)
    assert.equal(detail.item.id, idA)
  })
  assert.equal(calls[0].url, '/api/admin/crm/diagnosticos?offset=20&limit=20')
  assert.equal(calls[1].url, `/api/admin/crm/diagnosticos?id=${idA}`)
  for (const call of calls) {
    assert.equal(call.init.cache, 'no-store'); assert.equal(call.init.credentials, 'same-origin')
    assert.equal(call.init.signal, currentSignal); assert.equal(call.init.redirect, 'error')
  }
  await withFetch(async () => json({ item: { ...item, id: idB }, audit, canWrite: true, canReview: true }), async () => {
    await assert.rejects(fetchM17Detail(idA, signal()), error => error instanceof M17UiError && error.status === 502)
  })
})

test('HTTP no convierte permisos ausentes o strings en concesiones', async () => {
  await withFetch(async () => json({ item, audit, canWrite: 'true' }), async () => {
    const response = await fetchM17Detail(idA, signal())
    assert.equal(response.canWrite, false); assert.equal(response.canReview, false)
  })
})

test('PATCH manda id, versión exacta y borrador; acciones editar/revisar explícitas sin respuestas ni resultados', async () => {
  const bodies: Record<string, unknown>[] = []
  await withFetch(async (url, init) => {
    assert.equal(String(url), '/api/admin/crm/diagnosticos')
    assert.equal(init?.method, 'PATCH'); assert.equal(init?.cache, 'no-store')
    assert.ok(init?.signal instanceof AbortSignal)
    const body = JSON.parse(String(init?.body))
    bodies.push(body)
    return json({ ok: true, version: body.version + 1, status: body.status })
  }, async () => {
    const draft = await saveM17Draft({ id: idA, version: 4, draft: item.draft, status: 'BORRADOR' }, signal())
    assert.equal(draft.version, 5)
    await saveM17Draft({ id: idA, version: 5, draft: item.draft, status: 'REVISADO' }, signal())
  })
  assert.deepEqual(bodies[0], { id: idA, version: 4, draft: item.draft, status: 'BORRADOR', action: 'editar' })
  assert.deepEqual(bodies[1], { id: idA, version: 5, draft: item.draft, status: 'REVISADO', action: 'revisar' })
})

test('PATCH conserva borradores de 43.001 y 100.000 caracteres, incluidos escapes JSON, dentro de 700.000 bytes', async () => {
  const drafts = ['x'.repeat(43001), '\u0001'.repeat(100000)]
  const received: string[] = []
  await withFetch(async (_url, init) => {
    const payload = String(init?.body)
    const body = JSON.parse(payload)
    assert.ok(Buffer.byteLength(payload, 'utf8') <= 700000)
    received.push(body.draft)
    return json({ ok: true, version: body.version + 1, status: body.status })
  }, async () => {
    for (const draft of drafts) {
      const response = await saveM17Draft({ id: idA, version: 4, draft, status: 'BORRADOR' }, signal())
      assert.equal(response.version, 5)
    }
  })
  assert.deepEqual(received, drafts)
})

test('PATCH 409 no reintenta ni acepta una respuesta malformada como guardado correcto', async () => {
  let calls = 0
  await withFetch(async () => { calls += 1; return json({ error: 'Conflicto' }, 409) }, async () => {
    await assert.rejects(saveM17Draft({ id: idA, version: 4, draft: item.draft, status: 'BORRADOR' }, signal()), error => error instanceof M17UiError && error.status === 409 && /sigue intacto/.test(error.message))
  })
  assert.equal(calls, 1)
  for (const ack of [{ ok: true, version: 4, status: 'BORRADOR' }, { ok: true, version: 5, status: 'REVISADO' }, { version: 5, status: 'BORRADOR' }]) {
    await withFetch(async () => json(ack), async () => {
      await assert.rejects(saveM17Draft({ id: idA, version: 4, draft: item.draft, status: 'BORRADOR' }, signal()), error => error instanceof M17UiError && error.status === 502)
    })
  }
})

test('PATCH rechaza más de 100.000, menos de 20 o versión inválida antes de red', async () => {
  let calls = 0
  await withFetch(async () => { calls += 1; throw new Error('No debe enviar') }, async () => {
    for (const input of [{ draft: 'x'.repeat(M17_DRAFT_LIMIT + 1), version: 4 }, { draft: 'corto', version: 4 }, { draft: item.draft, version: 0 }]) {
      await assert.rejects(saveM17Draft({ ...input, id: idA, status: 'BORRADOR' }, signal()), M17UiError)
    }
  })
  assert.equal(calls, 0)
})

test('identidad de solicitud A-B-A rechaza respuestas antiguas aunque el transporte ignore abort', async () => {
  const scope = new M17RequestScope()
  const a1 = scope.begin()
  const b = scope.begin()
  const a2 = scope.begin()
  assert.equal(a1.signal.aborted, true)
  assert.equal(b.signal.aborted, true)
  assert.equal(a2.signal.aborted, false)
  assert.notEqual(a1.identity, a2.identity)
  const displayed: string[] = []
  // Simulate late response completion order: A2 then B then A1.
  for (const [ticket, response] of [[a2, 'A nueva'], [b, 'B antigua'], [a1, 'A antigua']] as const) {
    await Promise.resolve()
    if (ticket.isCurrent()) displayed.push(response)
  }
  assert.deepEqual(displayed, ['A nueva'])
  scope.cancel()
  assert.equal(a2.isCurrent(), false)
})

test('HTTP pérdida de sesión/permisos/gate se clasifica cerrada, sin exponer cuerpo PII del error', async () => {
  for (const status of [401, 403, 404]) {
    await withFetch(async () => json({ error: 'No debe mostrarse persona@example.invalid' }, status), async () => {
      await assert.rejects(fetchM17List(0, signal()), error => {
        assert.equal(m17AccessClosed(error), true)
        assert.doesNotMatch((error as Error).message, /persona@example/)
        return true
      })
    })
  }
  assert.equal(m17AccessClosed(new M17UiError(409, 'conflicto')), false)
})

function serverPage(options: { enabled: boolean; status?: number; canWrite?: boolean; canReview?: boolean; unexpected?: boolean }) {
  const events: string[] = []
  const exports: Record<string, unknown> = {}
  class FakeM17Error extends Error { constructor(public status: number) { super('closed') } }
  const code = ts.transpileModule(readFileSync(new URL('../app/admin/crm/diagnosticos/page.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const require = (path: string) => {
    if (path === 'react/jsx-runtime') return { jsx: (type: unknown, props: unknown) => ({ type, props }) }
    if (path === 'next/navigation') return {
      notFound: () => { events.push('404'); throw new Error('NOT_FOUND') },
      redirect: (url: string) => { events.push(`redirect:${url}`); throw new Error('REDIRECT') },
    }
    if (path === '@/lib/m17/environment') return { m17Enabled: () => { events.push('gate'); return options.enabled } }
    if (path === '@/lib/m17/http') return { M17Error: FakeM17Error }
    if (path === '@/lib/m17/access') return { requireM17Access: async (...args: unknown[]) => {
      events.push('live-access')
      assert.deepEqual(args, [false, false, '/admin/crm/diagnosticos'])
      if (options.unexpected) throw new Error('unexpected')
      if (options.status) throw new FakeM17Error(options.status)
      return { actorId: 'actor-real-7', canWrite: options.canWrite ?? false, canReview: options.canReview ?? false }
    } }
    if (path === '@/components/admin/m17/DiagnosticsWorkspace') return { default: 'DiagnosticsWorkspace' }
    if (path === '@/components/admin/m17/m17.css') return {}
    throw new Error(`Unexpected import ${path}`)
  }
  vm.runInNewContext(code, { exports, require })
  return { render: exports.default as () => Promise<{ props: { canWrite: boolean; canReview: boolean } }>, events }
}

test('página servidor cierra gate antes de sesión y usa superficie de página exacta con acceso vivo', async () => {
  const off = serverPage({ enabled: false })
  await assert.rejects(off.render(), /NOT_FOUND/)
  assert.deepEqual(off.events, ['gate', '404'])
  const open = serverPage({ enabled: true, canWrite: false, canReview: true })
  const result = await open.render()
  assert.deepEqual(open.events, ['gate', 'live-access'])
  assert.equal(result.props.canWrite, false)
  assert.equal(result.props.canReview, true)
  assert.equal('actorId' in result.props, false)
})

test('página servidor no concede acceso a David ni a otra persona ante 401, 403 o 404', async () => {
  for (const [status, event] of [[401, 'redirect:/login'], [403, 'redirect:/admin'], [404, '404']] as const) {
    const closed = serverPage({ enabled: true, status })
    await assert.rejects(closed.render())
    assert.deepEqual(closed.events, ['gate', 'live-access', event])
  }
  const unexpected = serverPage({ enabled: true, unexpected: true })
  await assert.rejects(unexpected.render(), /unexpected/)
})

test('registro sólo aditivo, staging/finance, acciones y revisión explícita; sin baseline ni grants', () => {
  assert.equal(M17_SECTIONS.length, 1)
  const section = M17_SECTIONS[0]
  assert.equal(section.key, 'm17-diagnosticos'); assert.equal(section.areaCode, 'admin.crm.diagnosticos')
  assert.equal(section.group, 'Comercial')
  assert.equal(section.baselineIdentity, undefined)
  assert.equal(section.historicalContainer, undefined)
  assert.deepEqual(section.surfaces[0].actions, ['V'])
  assert.deepEqual(section.surfaces[1].actions, ['V', 'E', 'C'])
  assert.deepEqual(section.surfaces[1].request, { commandBodyLimit: 700000, confirmCommands: ['revisar'], requiredActions: { GET: ['V'], PATCH: ['V', 'E'] } })
  for (const surface of section.surfaces) assert.deepEqual(surface.availability, { stagingOnly: true, needsFinance: true })
  assert.equal(section.surfaces[0].menu?.[0].icon, 'clipboardDocumentList')
})

test('fuente: sin PII persistente/HTML peligroso, invalidación inmediata de selección y CSS móvil sin tablas anchas', () => {
  const workspace = readFileSync(new URL('../components/admin/m17/DiagnosticsWorkspace.tsx', import.meta.url), 'utf8')
  const client = readFileSync(new URL('../components/admin/m17/client.ts', import.meta.url), 'utf8')
  const views = readFileSync(new URL('../components/admin/m17/views.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(workspace + client + views, /localStorage|sessionStorage|indexedDB|document\.cookie|dangerouslySetInnerHTML|innerHTML|navigator\.sendBeacon/)
  assert.match(workspace, /const currentGeneration = \+\+generation\.current/)
  assert.match(workspace, /detail\?\.item\.id === selectedId/)
  assert.match(workspace, /setItems\(\[\]\); setDetail\(null\); setEditor\(null\); setSelectedId\(null\)/)
  assert.match(workspace, /canWrite && listPermissions\.canWrite && detailPermissions\.canWrite/)
  const css = readFileSync(new URL('../components/admin/m17/m17.css', import.meta.url), 'utf8')
  assert.match(css, /white-space:pre-wrap/)
  assert.match(css, /overflow-wrap:anywhere/)
  assert.match(css, /minmax\(0,1fr\)/)
  assert.match(css, /@media \(max-width:639px\)/)
})


test('Chromium 390 px: A-B-A real, borrador/409/rebase, historial del servidor y revocación sin PII residual', { timeout: 60000 }, async context => {
  const { existsSync } = await import('node:fs')
  if (!existsSync('/usr/bin/chromium')) { context.skip('Chromium local no disponible; SSR/contrato siguen cubiertos'); return }
  const { createRequire } = await import('node:module')
  const require = createRequire(import.meta.url)
  const esbuild = createRequire(require.resolve('tsx/package.json'))('esbuild') as {
    build: (options: Record<string, unknown>) => Promise<{ outputFiles: { text: string }[] }>
  }
  const bundle = await esbuild.build({
    stdin: { contents: "import React from 'react'; import {createRoot} from 'react-dom/client'; import Workspace from './components/admin/m17/DiagnosticsWorkspace'; createRoot(document.getElementById('root')).render(<Workspace canWrite={true} canReview={true} />)", loader: 'tsx', resolveDir: process.cwd() },
    bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
  })
  const { chromium } = await import('@playwright/test')
  const browser = await chromium.launch({ executablePath: '/usr/bin/chromium', headless: true, args: ['--no-sandbox'] })
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    const browserErrors: string[] = []
    page.on('pageerror', error => browserErrors.push(error.message))
    await page.setContent('<!doctype html><html lang="es"><head><meta charset="utf-8"></head><body><div id="root"></div></body></html>')
    await page.addStyleTag({ content: readFileSync(new URL('../components/admin/m17/m17.css', import.meta.url), 'utf8') })
    // Mock transport intentionally ignores AbortSignal so request identity, not abort alone, must reject stale data.
    await page.addScriptTag({ content: `
      window.__m17 = {pending: [], patches: [], closed: false};
      const fixture = ${JSON.stringify(item)};
      window.fetch = async (url, options) => {
        const mock = window.__m17;
        const reply = (body, status = 200) => new Response(JSON.stringify(body), {status, headers: {'Content-Type':'application/json'}});
        if (mock.closed) return reply({error:'closed'}, 403);
        if (options.method === 'PATCH') {
          const body = JSON.parse(options.body); mock.patches.push(body);
          return mock.patches.length === 1 ? reply({error:'conflict'},409) : reply({ok:true,version:body.version+1,status:body.status});
        }
        if (String(url).includes('?id=')) return new Promise(resolve => mock.pending.push({url:String(url),resolve}));
        return reply({items:[fixture,{...fixture,id:${JSON.stringify(idB)},company:'Empresa B sintética'}],hasMore:false,canWrite:true,canReview:true});
      };
      window.__m17.complete = (index, data) => window.__m17.pending[index].resolve(new Response(JSON.stringify(data), {status:200,headers:{'Content-Type':'application/json'}}));
    ` })
    await page.addScriptTag({ content: bundle.outputFiles[0].text })
    await page.locator('button.m17-lead').first().waitFor()
    await page.locator('button.m17-lead').nth(0).click()
    await page.waitForFunction('window.__m17.pending.length === 1')
    await page.locator('button.m17-lead').nth(1).click()
    await page.waitForFunction('window.__m17.pending.length === 2')
    await page.locator('button.m17-lead').nth(0).click()
    await page.waitForFunction('window.__m17.pending.length === 3')
    const correct = { ...item, draft: 'Texto correcto A nueva, pendiente de revisión humana.' + 'x'.repeat(43001), result: { ...item.result as object, longUnknownKey: 'x'.repeat(1800) } }
    const detailResponse = (value: M17DetailItem, entries = audit) => ({ item: value, audit: entries, canWrite: true, canReview: true })
    await page.evaluate(`window.__m17.complete(2,${JSON.stringify(detailResponse(correct))})`)
    await page.locator('#m17-draft').waitFor()
    assert.equal(await page.locator('#m17-draft').inputValue(), correct.draft)
    await page.evaluate(`window.__m17.complete(1,${JSON.stringify(detailResponse({ ...item, id: idB, draft: 'DETALLE B antiguo no debe aparecer en A.' }))})`)
    await page.evaluate(`window.__m17.complete(0,${JSON.stringify(detailResponse({ ...item, draft: 'DETALLE A antiguo no debe reemplazar A nueva.' }))})`)
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    assert.equal(await page.locator('#m17-draft').inputValue(), correct.draft)
    const dimensions = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }))
    assert.ok(dimensions.scroll <= dimensions.client, `390 px overflow: ${JSON.stringify(dimensions)}`)
    const localDraft = 'Mi borrador local debe sobrevivir al conflicto y a la comparación.' + 'x'.repeat(43001)
    await page.locator('#m17-draft').fill(localDraft)
    await page.getByRole('button', { name: 'Guardar borrador', exact: true }).click()
    await page.getByRole('heading', { name: 'Conflicto de versión · tu texto se conserva' }).waitFor()
    assert.equal(await page.locator('#m17-draft').inputValue(), localDraft)
    assert.equal(await page.getByRole('button', { name: 'Guardar borrador', exact: true }).isDisabled(), true)
    await page.getByRole('button', { name: 'Cargar versión actual para comparar', exact: true }).click()
    await page.waitForFunction('window.__m17.pending.length === 4')
    const remote = { ...item, version: 9, draft: 'Borrador guardado por otra persona; comparar antes de sustituir.' }
    await page.evaluate(`window.__m17.complete(3,${JSON.stringify(detailResponse(remote))})`)
    await page.getByRole('button', { name: 'Continuar con mi texto sobre la versión 9', exact: true }).waitFor()
    assert.equal(await page.locator('#m17-draft').inputValue(), localDraft)
    await page.getByRole('button', { name: 'Continuar con mi texto sobre la versión 9', exact: true }).click()
    await page.getByRole('button', { name: 'Guardar borrador', exact: true }).click()
    await page.waitForFunction('window.__m17.pending.length === 5')
    const patches = await page.evaluate('window.__m17.patches') as { version: number; draft: string; action: string }[]
    assert.equal(patches.length, 2)
    assert.equal(patches[0].version, 4)
    assert.equal(patches[1].version, 9)
    assert.equal(patches[1].draft, localDraft)
    assert.equal(patches[1].action, 'editar')
    await page.evaluate(`window.__m17.complete(4,${JSON.stringify(detailResponse({ ...remote, version: 10, draft: localDraft }, [{ ...audit[0], actorId: 'actor-browser-real', version: 10 }]))})`)
    await page.getByText('actor-browser-real', { exact: true }).waitFor()
    assert.equal(await page.locator('#m17-draft').inputValue(), localDraft)
    await page.evaluate('window.__m17.closed = true')
    await page.getByRole('button', { name: 'Actualizar bandeja', exact: true }).click()
    await page.getByRole('heading', { name: 'Acceso cerrado', exact: true }).waitFor()
    assert.equal(await page.locator('#m17-draft').count(), 0)
    assert.equal(await page.locator('button.m17-lead').count(), 0)
    assert.doesNotMatch(await page.locator('body').innerText(), /persona@example.invalid|Empresa de prueba|Mi borrador local/)
    assert.deepEqual(browserErrors, [])
  } finally { await browser.close() }
})


test('ACK unchanged explícito conserva versión real y no afirma crear una revisión nueva', async () => {
  await withFetch(async () => json({ ok: true, version: 4, status: 'BORRADOR', unchanged: true }), async () => {
    const response = await saveM17Draft({ id: idA, version: 4, draft: item.draft, status: 'BORRADOR' }, signal())
    assert.equal(response.version, 4)
    assert.equal(response.unchanged, true)
    const state = m17EditorReducer(createM17Editor(item), { type: 'save-ok', response })
    assert.equal(state.version, 4)
    assert.match(state.message!, /No se ha creado una versión nueva/)
  })
})
