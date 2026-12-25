import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import GroupsWorkspace, {
  M13DeleteDialog, M13GroupDetail, M13GroupEditor, M13ProposalCard, M13ReportData,
  M13SummaryCards, availableM13Companies, buildM13PanelReport, fetchM13Detail,
  fetchM13Workspace, formatM13Money, sendM13Command, validateM13Group,
} from '../components/admin/m13/GroupsWorkspace'
import type { Company, Group, GroupCommand, GroupDetail, Proposal, Summary, Workspace } from '../lib/m13/types'

// Synthetic fixtures are test-only. These SSR and mocked HTTP checks do not claim live API or browser/mobile acceptance.
const group: Group = { id: '11111111-1111-4111-8111-111111111111', name: 'Grupo Norte', notes: 'Revisión mensual', version: 4, companyIds: [1, 2] }
const other: Group = { id: '22222222-2222-4222-8222-222222222222', name: 'Grupo Sur', notes: '', version: 1, companyIds: [3] }
const company = (id: number, name = `Empresa ${id}`, groupId: string | null = null): Company => ({ id, name, nif: null, email: null, code: null, ispId: null, contractClientId: null, groupId })
const companies = [company(1, 'Empresa Uno', group.id), company(2, 'Empresa Dos', group.id), company(3, 'Empresa Ocupada', other.id), company(4, 'Empresa Libre'), company(5, 'Empresa Libre Dos'), company(6, 'Empresa Ocupada externa', '33333333-3333-4333-8333-333333333333')]
const proposal: Proposal = { key: 'p-1', companyIds: [1, 4], suggestedName: 'Grupo ampliado', reasons: ['Transferencia de servicio entre empresas'], confidence: 'high', existingGroupId: group.id }
const workspace: Workspace = { groups: [group, other], companies, proposals: [proposal], canManage: true, canConfirm: true, canExport: true, schemaReady: true, warnings: [] }
const summary: Summary = { companyId: 1, name: 'Empresa Uno', invoiceCount: 2, billedNetCents: 10000, billedGrossCents: 12100, collectedCents: 6100, debtCents: 35000, activeContracts: 1, marginCents: null, marginPending: true }
const detail: GroupDetail = {
  group, companies: companies.slice(0, 2), summaries: [summary], total: { ...summary, companyId: null, name: 'Total' },
  alerts: [{ id: 'a-1', type: 'TRANSFER', title: 'Posible traslado de servicio', detail: 'Revisar continuidad del contrato', fromCompanyId: 1, toCompanyId: 2, serviceKey: 'S-1', severity: 'warning', evidence: ['Contrato relacionado en la empresa destino'] }],
  services: [{ id: 's-1', companyId: 1, key: 'S-1', label: 'Conectividad', start: '2026-01-01', end: null, active: true, quantity: '2', priceCents: 5000 }],
  warnings: ['Margen pendiente de datos'], month: '2026-12', previousMonth: '2026-11', sourceAt: null,
}
const render = (element: React.ReactElement) => renderToStaticMarkup(element)
const noop = async () => true
const source = readFileSync(new URL('../components/admin/m13/GroupsWorkspace.tsx', import.meta.url), 'utf8')
const css = readFileSync(new URL('../components/admin/m13/m13.css', import.meta.url), 'utf8')

async function withFetch(run: (set: (handler: typeof fetch) => void) => Promise<void>) {
  const original = globalThis.fetch
  try { await run(handler => { globalThis.fetch = handler }) } finally { globalThis.fetch = original }
}
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })

test('SSR inicial: carga visible, mes etiquetado y sin datos de demostración ni edición prematura', () => {
  const html = render(<GroupsWorkspace initialMonth="2026-12" />)
  assert.match(html, /Grupos de empresas/)
  assert.match(html, /Cargando grupos/)
  assert.match(html, /type="month"/)
  assert.match(html, /Mes del informe/)
  assert.match(html, /aria-live="polite"/)
  assert.doesNotMatch(html, /Empresa Uno|Grupo Norte|Crear grupo|Confirmar propuesta|Informe interno disponible/)
})

test('SSR: sin grupos y sin propuestas muestra estados vacíos y solicitud de selección', () => {
  const html = render(<GroupsWorkspace initialWorkspace={{ ...workspace, groups: [], proposals: [] }} initialMonth="2026-12" />)
  assert.match(html, /Todavía no hay grupos de empresas/)
  assert.match(html, /No hay propuestas pendientes/)
  assert.match(html, /Selecciona un grupo/)
  assert.match(html, /Buscar grupos o empresas/)
  assert.doesNotMatch(html, /Informe interno disponible/)
})

test('SSR: schemaReady false muestra aviso y advertencias pero ninguna edición o exportación', () => {
  const html = render(<GroupsWorkspace initialWorkspace={{ ...workspace, schemaReady: false, warnings: ['Esquema pendiente'] }} initialDetail={detail} />)
  assert.match(html, /El esquema de grupos no está preparado/)
  assert.match(html, /edición está desactivada/)
  assert.match(html, /Esquema pendiente/)
  assert.doesNotMatch(html, />Crear grupo<|>Editar grupo<|>Eliminar grupo<|>Confirmar propuesta<|>Descartar propuesta<|Informe interno disponible/)
})

test('SSR: gestión Superadmin y confirmación Víctor se controlan por permisos independientes', () => {
  const readOnly = render(<GroupsWorkspace initialWorkspace={{ ...workspace, canManage: false, canConfirm: false, canExport: false }} initialDetail={detail} />)
  assert.match(readOnly, /Vista de consulta/)
  assert.match(readOnly, /Solo Víctor/)
  assert.match(readOnly, /No tienes permiso para exportar/)
  assert.doesNotMatch(readOnly, />Crear grupo<|>Editar grupo<|>Eliminar grupo<|>Confirmar propuesta<|>Descartar propuesta</)
  const manager = render(<GroupsWorkspace initialWorkspace={{ ...workspace, canConfirm: false }} initialDetail={detail} />)
  assert.match(manager, />Crear grupo</)
  assert.match(manager, />Editar grupo</)
  assert.match(manager, />Eliminar grupo</)
  assert.doesNotMatch(manager, />Confirmar propuesta<|>Descartar propuesta</)
  const confirmer = render(<GroupsWorkspace initialWorkspace={{ ...workspace, canManage: false }} initialDetail={detail} />)
  assert.match(confirmer, />Confirmar propuesta</)
  assert.match(confirmer, />Descartar propuesta</)
  assert.doesNotMatch(confirmer, />Crear grupo<|>Editar grupo<|>Eliminar grupo</)
})

test('SSR: el detalle y las tarjetas distinguen sin IVA, con IVA, deuda acumulada y margen provisional', () => {
  const html = render(<M13GroupDetail detail={detail} />)
  for (const text of ['Facturado neto · sin IVA', 'Facturado total · con IVA', 'Cobrado de facturas del mes · con IVA', 'Deuda acumulada · con IVA', 'Margen · sin IVA', 'Sin datos', 'Provisional', 'Resumen por empresa', 'Avisos', 'Contratos y servicios', 'Conectividad', 'Ver evidencias', 'Origen: Empresa Uno', 'Destino: Empresa Dos', 'Mes anterior de referencia: 2026-11']) assert.ok(html.includes(text), text)
  assert.match(html, /Cobrado: total menos saldo pendiente de esas facturas; no son los movimientos bancarios del mes/)
  assert.match(html, /Deuda: saldo actual de facturas emitidas hasta este mes, con IVA/)
  assert.match(html, /Sin fecha de foto de rentabilidad/)
  assert.doesNotMatch(html, /fecha de actualización de origen/)
  const withoutMargin = render(<M13SummaryCards summary={{ ...summary, marginPending: false }} />)
  assert.match(withoutMargin, /Sin datos/)
  assert.match(withoutMargin, /Provisional/)
})

test('SSR: no inventa avisos, contratos ni resumen en un detalle vacío', () => {
  const html = render(<M13GroupDetail detail={{ ...detail, summaries: [], alerts: [], services: [], warnings: [] }} />)
  assert.match(html, /Sin datos de resumen por empresa/)
  assert.match(html, /No hay avisos para este mes/)
  assert.match(html, /Sin contratos o servicios disponibles/)
  assert.doesNotMatch(html, /Conectividad|Posible traslado/)
})

test('El formato monetario conserva null y distingue cero, céntimos y valores negativos', () => {
  assert.equal(formatM13Money(null), 'Sin datos')
  assert.match(formatM13Money(0), /0,00/)
  assert.match(formatM13Money(12100), /121,00/)
  assert.match(formatM13Money(-125), /-1,25/)
})

test('La selección excluye empresas de otros grupos, incluidos vínculos externos al listado', () => {
  assert.deepEqual(availableM13Companies(workspace).map(item => item.id), [4, 5])
  assert.deepEqual(availableM13Companies(workspace, group.id).map(item => item.id), [1, 2, 4, 5])
  assert.deepEqual(availableM13Companies(workspace, other.id).map(item => item.id), [3, 4, 5])
})

test('La validación exige nombre, 2–50 empresas únicas y disponibles', () => {
  const available = Array.from({ length: 51 }, (_, index) => company(index + 1))
  assert.match(validateM13Group(' ', [1, 2], available)!, /nombre/)
  assert.match(validateM13Group('Grupo', [], available)!, /al menos 2/)
  assert.match(validateM13Group('Grupo', [1], available)!, /al menos 2/)
  assert.equal(validateM13Group(' Grupo ', [1, 2], available), null)
  assert.equal(validateM13Group('Grupo', available.slice(0, 50).map(item => item.id), available), null)
  assert.match(validateM13Group('Grupo', available.map(item => item.id), available)!, /máximo de 50/)
  assert.match(validateM13Group('Grupo', [1, 1], available)!, /repetidas/)
  assert.match(validateM13Group('Grupo', [4, 3], availableM13Companies(workspace))!, /otro grupo/)
})

test('SSR editor: conserva nombre, notas y selección accesible; oculta las empresas ocupadas', () => {
  const html = render(<M13GroupEditor workspace={workspace} group={group} onSave={noop} onCancel={() => {}} />)
  assert.match(html, /value="Grupo Norte"/)
  assert.match(html, /Revisión mensual/)
  assert.match(html, /2\/50 seleccionadas/)
  assert.match(html, /Buscar empresas por nombre, NIF o código/)
  assert.equal((html.match(/type="checkbox"/g) ?? []).length, 4)
  assert.equal((html.match(/checked=""/g) ?? []).length, 2)
  assert.match(html, /aria-label="Quitar Empresa Uno"/)
  assert.match(html, /Selecciona entre 2 y 50 empresas/)
  assert.doesNotMatch(html, /Empresa Ocupada/)
  const busy = render(<M13GroupEditor workspace={workspace} group={group} busy onSave={noop} onCancel={() => {}} />)
  assert.match(busy, /fieldset disabled=""/)
  assert.match(busy, /Guardando…/)
})

test('SSR propuestas: ampliar grupo existente conserva miembros y admite nombre editable', () => {
  const html = render(<M13ProposalCard workspace={workspace} proposal={proposal} onCommand={noop} />)
  assert.match(html, /Ampliar el grupo/)
  assert.match(html, /conservando sus empresas actuales/)
  assert.match(html, /3 empresas/)
  assert.match(html, /Empresas: Empresa Uno, Empresa Dos, Empresa Libre/)
  assert.match(html, /Nombre al confirmar/)
  assert.match(html, /value="Grupo Norte"/)
  assert.match(html, /Notas de la propuesta/)
  assert.match(html, />Confirmar propuesta</)
  assert.match(html, />Descartar propuesta</)
  const newGroup = render(<M13ProposalCard workspace={workspace} proposal={{ ...proposal, companyIds: [4, 5], existingGroupId: null }} onCommand={noop} />)
  assert.match(newGroup, /Propuesta de nuevo grupo/)
  assert.match(newGroup, /value="Grupo ampliado"/)
})

test('SSR: la eliminación pide confirmación explícita dentro de la pantalla', () => {
  const html = render(<M13DeleteDialog group={group} onDelete={() => {}} onCancel={() => {}} />)
  assert.match(html, /role="dialog"/)
  assert.match(html, /aria-labelledby=/)
  assert.match(html, /aria-describedby=/)
  assert.match(html, /¿Eliminar el grupo/)
  assert.match(html, /No se eliminarán empresas, facturas ni contratos/)
  assert.match(html, /Esta acción no se puede deshacer/)
  assert.match(html, />Cancelar eliminación</)
  assert.match(html, />Sí, eliminar grupo</)
  assert.doesNotMatch(source, /window\.confirm|window\.alert|browser.*confirm/)
})

test('El informe M13 es interno, compatible con M11, conserva null y no calcula deuda del mes', () => {
  const report = buildM13PanelReport(detail)
  assert.equal(report.kind, 'client-profitability')
  assert.equal(report.allowClientVersion, false)
  assert.equal(report.title, 'Grupo Grupo Norte · 2026-12')
  assert.ok(report.filters.includes('Mes: 2026-12'))
  assert.ok(report.sections.every(section => section.sensitivity === 'internal'))
  assert.ok(report.tables.every(table => table.columns.every(column => column.sensitivity === 'internal')))
  const row = report.tables[0].rows[0]
  assert.equal(row.net, 100)
  assert.equal(row.gross, 121)
  assert.equal(row.collected, 61)
  assert.equal(row.debt, 350)
  assert.equal(row.margin, null)
  assert.equal(row.marginStatus, 'Provisional')
  assert.equal(report.tables[0].rows.at(-1)?.company, 'Total del grupo')
  assert.ok(report.sections.some(section => section.text.includes('Sin datos')))
  assert.ok(report.sections.some(section => section.text.includes('Cobrado es total menos saldo pendiente de las facturas emitidas en el mes; no son movimientos bancarios recibidos en el mes')))
  assert.ok(report.sections.some(section => section.text.includes('Deuda es el saldo actual de las facturas emitidas hasta el mes elegido, no una foto histórica')))
  assert.ok(report.sections.some(section => section.title === 'Foto de rentabilidad' && section.text === 'Sin fecha de foto de rentabilidad disponible.'))
  assert.ok(report.tables[0].columns.some(column => column.label === 'Cobrado de facturas del mes · con IVA (EUR)'))
  assert.ok(report.tables[0].columns.some(column => column.label === 'Deuda acumulada · con IVA (EUR)'))
  assert.equal(report.tables[2].rows[0].evidence, 'Contrato relacionado en la empresa destino')
  assert.equal(report.tables[3].rows[0].end, null)
})

test('SSR: delega informe solo con detalle presente y canExport, sin dependencia de M11', () => {
  function Bridge({ report }: { report: M13ReportData }) { return <div data-report-kind={report.kind}>{report.title}</div> }
  const html = render(<GroupsWorkspace initialWorkspace={workspace} initialDetail={detail} ReportBridge={Bridge} />)
  assert.match(html, /data-report-kind="client-profitability"/)
  const noDetail = render(<GroupsWorkspace initialWorkspace={workspace} initialMonth="2026-12" ReportBridge={Bridge} />)
  assert.doesNotMatch(noDetail, /data-report-kind/)
  const noPermission = render(<GroupsWorkspace initialWorkspace={{ ...workspace, canExport: false }} initialDetail={detail} ReportBridge={Bridge} />)
  assert.doesNotMatch(noPermission, /data-report-kind/)
  const fallback = render(<M13ReportData detail={detail} />)
  assert.match(fallback, /barra M11/)
  assert.match(fallback, /no se ofrece versión cliente/)
  assert.doesNotMatch(source, /import[^\n]*m11|pdf-lib|react-pdf|createObjectURL|slides/i)
})

test('HTTP GET: carga Workspace y detalle por UUID y mes, sin cache y con misma sesión', async () => {
  await withFetch(async set => {
    let calls = 0
    const signal = new AbortController().signal
    set(async (input, init) => {
      assert.equal(init?.cache, 'no-store')
      assert.equal(init?.credentials, 'same-origin')
      assert.equal(init?.signal, signal)
      assert.equal((init?.headers as Record<string, string>).Accept, 'application/json')
      if (calls++ === 0) { assert.equal(input, '/api/admin/finanzas/grupos'); return json(workspace) }
      assert.equal(input, `/api/admin/finanzas/grupos?id=${group.id}&month=2026-12`)
      return json(detail)
    })
    assert.deepEqual(await fetchM13Workspace(signal), workspace)
    assert.deepEqual(await fetchM13Detail(group.id, '2026-12', signal), detail)
    assert.equal(calls, 2)
  })
})

test('HTTP POST: utiliza exactamente GroupCommand y exige confirmación ok:true', async () => {
  await withFetch(async set => {
    const commands: GroupCommand[] = [
      { action: 'create', name: 'Nuevo', notes: 'Notas', companyIds: [4, 5] },
      { action: 'update', id: group.id, version: 4, name: 'Editado', notes: '', companyIds: [1, 2, 4] },
      { action: 'delete', id: group.id, version: 4 },
      { action: 'confirm', proposalKey: proposal.key, name: 'Ampliación', notes: 'Revisado' },
      { action: 'dismiss', proposalKey: proposal.key },
    ]
    for (const command of commands) {
      set(async (input, init) => {
        assert.equal(input, '/api/admin/finanzas/grupos')
        assert.equal(init?.method, 'POST')
        assert.equal((init?.headers as Record<string, string>)['Content-Type'], 'application/json')
        assert.deepEqual(JSON.parse(String(init?.body)), command)
        return json({ ok: true })
      })
      await sendM13Command(command)
    }
    set(async () => json({ ok: false, error: 'Versión desactualizada. Recarga el grupo.' }))
    await assert.rejects(sendM13Command(commands[1]), /Versión desactualizada/)
    set(async () => json({}))
    await assert.rejects(sendM13Command(commands[0]), /no ha confirmado/)
  })
})

test('HTTP: muestra errores del backend, sesión, permisos, respuesta inválida y fallos de red', async () => {
  await withFetch(async set => {
    for (const payload of [{ error: 'El grupo ya existe.' }, { message: 'Esquema no disponible.' }, { error: { message: 'Conflicto de versión.' } }]) {
      set(async () => json(payload, 409))
      await assert.rejects(fetchM13Workspace(), new RegExp(typeof payload.error === 'string' ? payload.error : payload.message ?? payload.error!.message))
    }
    set(async () => new Response('', { status: 401 }))
    await assert.rejects(fetchM13Workspace(), /sesión ha caducado/)
    set(async () => new Response('', { status: 403 }))
    await assert.rejects(fetchM13Workspace(), /No tienes permiso/)
    set(async () => new Response('<html>Login</html>'))
    await assert.rejects(fetchM13Workspace(), /datos válidos/)
    set(async () => json({ ...workspace, canManage: 'true' }))
    await assert.rejects(fetchM13Workspace(), /respuesta del espacio/)
    set(async () => json({ ...detail, month: '2026-11' }))
    await assert.rejects(fetchM13Detail(group.id, '2026-12'), /respuesta del detalle/)
    set(async () => { throw new Error('Conexión interrumpida') })
    await assert.rejects(fetchM13Workspace(), /Conexión interrumpida/)
  })
})

test('El mes inválido se rechaza antes de llamar al API', async () => {
  await withFetch(async set => {
    set(async () => { assert.fail('No debe consultar el API con un mes inválido') })
    for (const month of ['', '2026-00', '2026-13', '2026-1', '2026-12-01']) await assert.rejects(fetchM13Detail(group.id, month), /mes válido/)
  })
})

test('Las lecturas canceladas propagan AbortError', async () => {
  await withFetch(async set => {
    const controller = new AbortController()
    controller.abort()
    set(async (_input, init) => { assert.equal(init?.signal?.aborted, true); throw new DOMException('Cancelada', 'AbortError') })
    await assert.rejects(fetchM13Workspace(controller.signal), { name: 'AbortError' })
  })
})

test('SSR: datos backend se escapan como texto, no se inyecta HTML', () => {
  const html = render(<M13GroupDetail detail={{ ...detail, warnings: ['<script>alert(1)</script>'], alerts: [{ ...detail.alerts[0], detail: '<img src=x onerror=alert(1)>' }] }} />)
  assert.match(html, /&lt;script&gt;/)
  assert.match(html, /&lt;img/)
  assert.doesNotMatch(html, /<script>|<img src=x/)
  assert.doesNotMatch(source, /dangerouslySetInnerHTML/)
})

test('Control de concurrencia y recarga tras mutación tienen guardia síncrona y lecturas abortables', () => {
  assert.match(source, /if \(lock\.current \|\| workspaceLoading \|\| !workspace\?\.schemaReady\) return false/)
  const start = source.indexOf('async function mutate(')
  const mutation = source.slice(start, source.indexOf('function retry()', start))
  assert.ok(mutation.indexOf('lock.current = true') < mutation.indexOf('await sendM13Command'))
  assert.ok(mutation.indexOf('await sendM13Command') < mutation.indexOf('await fetchM13Workspace'))
  assert.ok(mutation.indexOf('await fetchM13Workspace') < mutation.indexOf('await fetchM13Detail'))
  assert.match(mutation, /finally \{\s*lock\.current = false/)
  assert.match(mutation, /No repitas la operación/)
  assert.match(mutation, /workspaceRequest\.current\?\.abort\(\)/)
  assert.match(mutation, /detailRequest\.current\?\.abort\(\)/)
  assert.match(source, /controller\.signal\.aborted/)
})

test('CSS permanece aislado y mantiene layout compacto y controles táctiles en móvil de 390 px', () => {
  assert.match(css, /@media \(max-width: 639px\)/)
  assert.match(css, /grid-template-columns: minmax\(0, 1fr\)/)
  assert.match(css, /min-height: 44px/)
  assert.match(css, /focus-visible/)
  assert.match(css, /overflow-wrap: anywhere/)
  assert.match(css, /max-width: 100%/)
  assert.doesNotMatch(css, /(?:^|\n)(?:body|html|button|input|textarea)\s*\{/)
  assert.match(source, /lg:grid-cols-\[280px_minmax\(0,1fr\)\]/)
  assert.doesNotMatch(source, /min-w-\[(?:[4-9]\d\d|\d{4})px\]/)
})
