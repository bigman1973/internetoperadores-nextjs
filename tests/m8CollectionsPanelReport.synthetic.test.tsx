import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
import type { PanelReportData } from '../components/admin/m11/PanelReports'
import type { Preview } from '../components/finanzas/easy/PendingCollectionProposals'
import type { M8Proposal } from '../lib/finanzas/easy-collections-matching'
import { buildM8CollectionsPanelReport, M8_COLLECTIONS_NOTICE, M8_COLLECTIONS_REVIEW, M8_COLLECTIONS_RESIDUAL } from '../components/finanzas/easy/m8-collections-panel-report'
import { buildSafeReport, ReportError } from '../lib/m11/report-model'

const id = '11111111-1111-4111-8111-111111111111'
const otherId = '22222222-2222-4222-8222-222222222222'
function fixture(proposalPatch: Partial<M8Proposal> = {}, patch: Partial<Preview> = {}): Preview {
  return {
    factura: { id, numero: 'FAC-26/42', cliente: 'Cliente Sintético SL', fecha: '2026-10-01', vencimiento: '2026-11-15', objetivoCentimos: 10000, asignadoCentimos: 0, stale: false },
    propuestas: [{ movimientoId: 'movimiento-no-visible', fechaBanco: '2026-11-15', concepto: 'Transferencia FAC-26/42', importeBancoCentimos: 10000, version: 7,
      facturaIds: [id], totalFacturasCentimos: 10000, diferencias: [], residualCentimos: 0, confianza: 'ALTA', metodo: 'REFERENCIA',
      razones: ['DETALLE_CERRADO_NO_EXPORTAR'], vencimientoCoincide: true, cierreExacto: true,
      requiereConfirmacionHumana: true, noEscrituras: true, facturasAMarcarCobradas: [], ...proposalPatch }],
    lecturasTruncadas: false, advertencias: [], confirmacionHref: '/admin/finanzas/conciliar?vista=cobros&q=FAC-26%2F42', ...patch,
  }
}
function payload(data = fixture()) {
  const report = buildM8CollectionsPanelReport(data)
  assert.ok(report)
  return report
}
const componentFile = new URL('../components/finanzas/easy/PendingCollectionProposals.tsx', import.meta.url)
const localRequire = createRequire(componentFile)
const compiled = ts.transpileModule(readFileSync(componentFile, 'utf8'), { fileName: componentFile.pathname, reportDiagnostics: true,
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } })
assert.deepEqual(compiled.diagnostics, [])

type Deps = readonly unknown[]
const sameDeps = (left: Deps | undefined, right: Deps) => Boolean(left && left.length === right.length && left.every((value, index) => Object.is(value, right[index])))
type Request = { url: string; init: RequestInit; resolve: (response: { ok: boolean; json: () => Promise<unknown> }) => void; reject: (error: Error) => void }
function harness() {
  const states: unknown[] = []
  const memos = new Map<number, { deps: Deps; value: unknown }>()
  const effects = new Map<number, { deps: Deps; cleanup?: () => void }>()
  const pendingEffects = new Map<number, { deps: Deps; effect: () => void | (() => void) }>()
  const requests: Request[] = []
  let cursor = 0
  let reports: (PanelReportData | null)[] = []
  const react = { ...React,
    useState: (initial: unknown) => {
      const index = cursor++
      if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial
      return [states[index], (value: unknown) => { states[index] = typeof value === 'function' ? value(states[index]) : value }]
    },
    useMemo: (factory: () => unknown, deps: Deps) => {
      const index = cursor++, previous = memos.get(index)
      if (!sameDeps(previous?.deps, deps)) memos.set(index, { deps, value: factory() })
      return memos.get(index)!.value
    },
    useEffect: (effect: () => void | (() => void), deps: Deps) => {
      const index = cursor++
      if (!sameDeps(effects.get(index)?.deps, deps)) pendingEffects.set(index, { deps, effect })
    },
  }
  const componentModule = { exports: {} }
  runInNewContext(compiled.outputText, { module: componentModule, exports: componentModule.exports, AbortController,
    fetch: (url: string, init: RequestInit) => new Promise((resolve, reject) => requests.push({ url, init, resolve, reject })),
    require: (name: string) => {
      if (name === 'react') return react
      if (name === '@/components/admin/m11/PanelReports') return { usePanelReport: (data: PanelReportData | null) => reports.push(data) }
      return localRequire(name)
    },
  }, { filename: componentFile.pathname })
  const components = componentModule.exports as typeof import('../components/finanzas/easy/PendingCollectionProposals')
  return {
    components, requests,
    render(facturaId = id) {
      cursor = 0; reports = []
      const tree = components.default({ facturaId, onClose: () => undefined })
      assert.equal(reports.length, 1, 'Registro único en el contenedor, incluso en carga/error')
      return { tree, report: reports[0] }
    },
    flushEffects() {
      for (const [index, entry] of pendingEffects) {
        effects.get(index)?.cleanup?.()
        const cleanup = entry.effect()
        effects.set(index, { deps: entry.deps, cleanup: cleanup || undefined })
      }
      pendingEffects.clear()
    },
    unmount() { for (const entry of effects.values()) entry.cleanup?.() },
    replaceSnapshot(snapshot: unknown) { states[0] = snapshot },
    async respond(index: number, data: Preview = fixture(), ok = true) {
      requests[index].resolve({ ok, json: async () => ({ ...data, noEscrituras: true, requiereConfirmacionHumana: true }) })
      await new Promise(resolve => setImmediate(resolve))
    },
    async deny(index: number, status = 'Permiso denegado') {
      requests[index].resolve({ ok: false, json: async () => ({ error: status }) })
      await new Promise(resolve => setImmediate(resolve))
    },
    async reject(index: number) {
      requests[index].reject(new Error('Error de red sintético'))
      await new Promise(resolve => setImmediate(resolve))
    },
  }
}
function retry(tree: React.ReactElement) {
  const buttons: React.ReactElement[] = []
  const visit = (node: React.ReactNode) => React.Children.forEach(node, child => {
    if (!React.isValidElement<{ children?: React.ReactNode; onClick?: () => void }>(child)) return
    if (child.type === 'button' && child.props.children === 'Volver a buscar') buttons.push(child)
    visit(child.props.children)
  })
  visit(tree)
  assert.equal(buttons.length, 1)
  ;(buttons[0].props as { onClick: () => void }).onClick()
}

test('payload Treasury interno es serializable y sólo proyecta campos visibles, sin razones/IDs/evidencia ni datos privados', () => {
  const data = fixture({ importeBancoCentimos: 9990, diferencias: [{ motivo: 'COMISION', importeCentimos: -10, evidenciaId: 'EVIDENCIA_PRIVADA_NO_EXPORTAR' }] })
  Object.assign(data, { secret: 'SECRETO_NO_EXPORTAR' })
  const report = payload(data)
  assert.equal(report.kind, 'treasury')
  assert.equal(report.allowClientVersion, false)
  assert.ok(report.sections.every(section => section.sensitivity === 'internal'))
  assert.ok(report.tables.every(table => table.columns.every(column => column.sensitivity === 'internal')))
  const json = JSON.stringify(report)
  assert.equal(JSON.stringify(JSON.parse(json)), json)
  for (const hidden of ['DETALLE_CERRADO_NO_EXPORTAR', 'EVIDENCIA_PRIVADA_NO_EXPORTAR', 'SECRETO_NO_EXPORTAR', 'movimiento-no-visible', id, 'confirmacionHref', 'facturasAMarcarCobradas', 'version']) assert.ok(!json.includes(hidden), hidden)
  const { M8CollectionsPreview } = harness().components
  const html = renderToStaticMarkup(<M8CollectionsPreview data={data} />)
  for (const table of report.tables) for (const row of table.rows) for (const cell of Object.values(row)) {
    assert.ok(cell === null || typeof cell === 'string' || typeof cell === 'number')
    if (cell !== null) {
      const escaped = renderToStaticMarkup(<span>{cell}</span>).replace(/^<span>|<\/span>$/g, '')
      assert.ok(html.includes(escaped), `Celda no visible: ${cell}`)
    }
  }
  assert.ok(json.includes(M8_COLLECTIONS_NOTICE))
})

test('carga ausente, truncados, warnings de cobertura y objetivo stale/desconocido bloquean sin convertir desconocidos en cero', () => {
  assert.equal(buildM8CollectionsPanelReport(null), null)
  const data = fixture()
  for (const incomplete of [
    { ...data, lecturasTruncadas: true },
    { ...data, advertencias: ['Cobertura incompleta'] },
    { ...data, factura: { ...data.factura, stale: true } },
    { ...data, factura: { ...data.factura, objetivoCentimos: null } },
    { ...data, factura: { ...data.factura, objetivoCentimos: NaN } },
    { ...data, factura: { ...data.factura, asignadoCentimos: Infinity } },
    { ...data, factura: { ...data.factura, asignadoCentimos: -1 } },
    { ...data, factura: { ...data.factura, asignadoCentimos: 10001 } },
  ]) assert.equal(buildM8CollectionsPanelReport(incomplete), null)
  for (const missing of [
    { totalFacturasCentimos: null }, { residualCentimos: null }, { totalFacturasCentimos: NaN },
    { residualCentimos: Infinity }, { importeBancoCentimos: NaN }, { importeBancoCentimos: 0 },
    { diferencias: [{ motivo: 'COMISION' as const, importeCentimos: NaN, evidenciaId: 'no-visible' }] },
  ]) assert.equal(buildM8CollectionsPanelReport(fixture({ confianza: 'MEDIA', ...missing })), null)
})

test('MEDIA con residual conocido se exporta para revisión, sin bloque; ALTA mantiene la revalidación existente', () => {
  const medium = payload(fixture({ confianza: 'MEDIA', importeBancoCentimos: 9999, residualCentimos: -1, cierreExacto: false }))
  const row = medium.tables[1].rows[0]
  assert.equal(row.confianza, 'Confianza media')
  assert.equal(row.revision, M8_COLLECTIONS_REVIEW)
  assert.equal(row.limiteResidual, M8_COLLECTIONS_RESIDUAL)
  assert.notEqual(row.residual, 'No verificable')
  const high = payload()
  assert.equal(high.tables[1].rows[0].revision, null)
  assert.ok(high.sections[0].text[0].includes('Sólo las propuestas altas revalidadas por el servidor'))
})

test('vencimiento ausente es opcional y vacío completo exporta sin candidato, nunca como cobrado ni como fallo', () => {
  const base = fixture()
  const report = payload({ ...base, factura: { ...base.factura, vencimiento: null }, propuestas: [] })
  assert.equal(report.tables[0].rows[0].vencimiento, 'No informado')
  assert.equal(report.tables[1].rows.length, 0)
  assert.ok(report.sections.some(section => section.title === 'Sin candidato' && section.text[0].includes('No hay un movimiento disponible')))
  assert.ok(!JSON.stringify(report).includes('cobrada'))
  assert.equal(buildM8CollectionsPanelReport({ ...base, propuestas: [], advertencias: ['Lectura parcial'] }), null)
  assert.equal(buildM8CollectionsPanelReport({ ...base, propuestas: [], lecturasTruncadas: true }), null)
})

test('consumidor de buildSafeReport exige lectura y exportación y rechaza versión cliente', () => {
  const input = { ...payload(), generatedAt: '2026-12-25T08:00:00Z', printedBy: 'Usuario sintético', audience: 'internal' as const }
  const permissions = { canRead: true, canExport: true, canReadPayroll: false }
  const safe = buildSafeReport(input, permissions)
  assert.equal(safe.kind, 'treasury')
  assert.equal(safe.confidential, true)
  assert.equal(safe.allowClientVersion, false)
  for (const denied of [{ ...permissions, canRead: false }, { ...permissions, canExport: false }, { ...permissions, canRead: false, canExport: false }]) {
    assert.throws(() => buildSafeReport(input, denied), (error: unknown) => error instanceof ReportError && error.code === 'PERMISSION_DENIED')
  }
  assert.throws(() => buildSafeReport({ ...input, audience: 'client' }, permissions), (error: unknown) => error instanceof ReportError && error.code === 'CLIENT_VERSION_DENIED')
})

test('hook carga null, memoiza payload y bloquea cambio de factura ANTES del efecto/reset y hasta lectura nueva', async () => {
  const h = harness()
  assert.equal(h.render().report, null)
  assert.equal(h.requests.length, 0)
  h.flushEffects()
  assert.equal(h.requests.length, 1)
  assert.equal(h.requests[0].init.method, 'GET')
  assert.equal(h.requests[0].init.cache, 'no-store')
  assert.equal(h.requests[0].url, `/api/admin/finanzas/conciliacion-propuestas?facturaEmitidaId=${id}`)
  assert.equal(h.render().report, null)
  await h.respond(0)
  const ready = h.render()
  assert.ok(ready.report)
  assert.strictEqual(h.render().report, ready.report, 'Payload memoizado sin cambios de datos')
  const changed = h.render(otherId)
  assert.equal(changed.report, null, 'Nunca registrar la selección anterior en el frame previo al efecto')
  assert.ok(!renderToStaticMarkup(changed.tree).includes('Factura FAC-26/42'))
  assert.equal(h.requests.length, 1)
  h.flushEffects()
  assert.equal(h.requests[0].init.signal?.aborted, true)
  assert.equal(h.render(otherId).report, null)
  const next = fixture({}, { factura: { ...fixture().factura, id: otherId, numero: 'FAC-NUEVA' } })
  await h.respond(1, { ...next, propuestas: next.propuestas.map(proposal => ({ ...proposal, facturaIds: [otherId] })) })
  const loaded = h.render(otherId).report
  assert.ok(loaded)
  assert.equal(loaded.tables[0].rows[0].numero, 'FAC-NUEVA')
  assert.equal(h.requests.length, 2, 'Sólo las lecturas existentes, sin IO del informe')
  h.unmount()
})

test('hook reintento revision invalida inmediatamente aun con misma factura; respuestas abortadas no reactivan datos', async () => {
  const h = harness()
  h.render(); h.flushEffects(); await h.respond(0)
  const ready = h.render()
  assert.ok(ready.report)
  retry(ready.tree)
  assert.equal(h.render().report, null, 'La revisión nueva bloquea antes del efecto; id igual no basta')
  assert.equal(h.requests.length, 1)
  h.flushEffects()
  assert.equal(h.render().report, null)
  retry(h.render().tree)
  assert.equal(h.render().report, null)
  h.flushEffects()
  assert.equal(h.requests[1].init.signal?.aborted, true)
  await h.respond(1)
  assert.equal(h.render().report, null, 'Respuesta de revisión abortada no puede publicar snapshot')
  await h.respond(2)
  assert.ok(h.render().report)
  h.unmount()
})

test('hook rechaza snapshot con factura interna distinta aunque coincidan la clave y revisión', () => {
  const h = harness()
  h.replaceSnapshot({ facturaId: id, revision: 0, data: fixture({}, { factura: { ...fixture().factura, id: otherId } }) })
  assert.equal(h.render().report, null)
})

test('hook error/permission denied y retry permanecen null; error nuevo nunca conserva informe anterior', async () => {
  for (const fail of ['permission', 'network', 'invalid'] as const) {
    const h = harness()
    h.render(); h.flushEffects(); await h.respond(0)
    const ready = h.render()
    assert.ok(ready.report)
    retry(ready.tree)
    assert.equal(h.render().report, null)
    h.flushEffects()
    if (fail === 'permission') await h.deny(1)
    else if (fail === 'network') await h.reject(1)
    else await h.respond(1, fixture({}, { factura: { ...fixture().factura, id: otherId } }))
    const failed = h.render()
    assert.equal(failed.report, null)
    assert.ok(renderToStaticMarkup(failed.tree).includes('role="alert"'))
    retry(failed.tree)
    assert.equal(h.render().report, null)
    h.flushEffects()
    assert.equal(h.render().report, null)
    await h.respond(2)
    assert.ok(h.render().report)
    h.unmount()
  }
})

test('hook mantiene null para lecturas incompletas y permite vacío completo con vencimiento opcional', async () => {
  const base = fixture()
  for (const data of [
    fixture({ confianza: 'MEDIA', cierreExacto: false }, { lecturasTruncadas: true }),
    fixture({}, { advertencias: ['Cobertura incompleta'] }),
    fixture({}, { factura: { ...base.factura, stale: true } }),
    fixture({}, { factura: { ...base.factura, objetivoCentimos: null } }),
    fixture({ confianza: 'BAJA', totalFacturasCentimos: null, residualCentimos: null, cierreExacto: false }),
  ]) {
    const h = harness()
    h.render(); h.flushEffects(); await h.respond(0, data)
    assert.equal(h.render().report, null)
    h.unmount()
  }
  const h = harness()
  h.render(); h.flushEffects(); await h.respond(0, { ...base, factura: { ...base.factura, vencimiento: null }, propuestas: [] })
  const empty = h.render().report
  assert.ok(empty)
  assert.equal(empty.tables[0].rows[0].vencimiento, 'No informado')
  assert.equal(empty.tables[1].rows.length, 0)
  h.unmount()
})
