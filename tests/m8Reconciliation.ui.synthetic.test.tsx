import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import React from 'react'
import ts from 'typescript'
import { renderToStaticMarkup } from 'react-dom/server'
import { proposeM8Collections, type M8Invoice } from '../lib/finanzas/easy-collections-matching'

// Ejecutar el componente real sin importar CSS/entorno Next de M11 en Node.
// Sólo se sustituye el registro M11; React, parser y proyección son reales.
const componentFile = new URL('../components/finanzas/easy/PendingCollectionProposals.tsx', import.meta.url)
const localRequire = createRequire(componentFile)
const compiled = ts.transpileModule(readFileSync(componentFile, 'utf8'), { fileName: componentFile.pathname,
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } })
const componentModule = { exports: {} }
runInNewContext(compiled.outputText, { module: componentModule, exports: componentModule.exports,
  require: (name: string) => name === '@/components/admin/m11/PanelReports' ? { usePanelReport: () => undefined } : localRequire(name),
}, { filename: componentFile.pathname })
const { M8CollectionsPreview, parseM8CollectionsPreview } = componentModule.exports as typeof import('../components/finanzas/easy/PendingCollectionProposals')

const id = '11111111-1111-4111-8111-111111111111'
const invoice: M8Invoice = { id, numero: 'FAC-26/42', cliente: 'Cliente Sintético SL', fecha: '2026-10-01', vencimiento: '2026-11-15', objetivoCentimos: 10000, asignadoCentimos: 0, stale: false }
function fixture(delta = 0) {
  return { factura: invoice, propuestas: proposeM8Collections({ facturaId: id, facturas: [invoice], movimientos: [{ id: 'mov-ui-01', fecha: '2026-11-15', concepto: 'Transferencia FAC-26/42', tercero: invoice.cliente, importeCentimos: 10000 + delta, utilizado: false, version: 7 }] }), lecturasTruncadas: false, advertencias: [], noEscrituras: true, requiereConfirmacionHumana: true, confirmacionHref: '/admin/finanzas/conciliar?vista=cobros&q=FAC-26%2F42' }
}
test('UI M8 muestra banco, factura, emisión, vencimiento, confianza y acceso a Conciliar sin confirmar', () => {
  const data = parseM8CollectionsPreview(fixture(), id)
  const html = renderToStaticMarkup(<M8CollectionsPreview data={data} />)
  for (const label of ['Factura FAC-26/42', 'Emisión:', 'Vencimiento:', 'Importe banco', 'Facturas propuestas', 'Residual sin justificar', 'Confianza alta', 'Nada se confirma automáticamente', 'Revisar este cobro en Conciliar']) assert.ok(html.includes(label), label)
  assert.ok(html.includes('/admin/finanzas/conciliar?q=mov-ui-01'))
  assert.ok(!html.includes('<button'))
  assert.ok(!html.includes('confirmar_bloque'))
})
test('UI M8 tolerancia pequeña explica residual y no habilita bloque ni marca pagado', () => {
  const data = parseM8CollectionsPreview(fixture(-1), id)
  const html = renderToStaticMarkup(<M8CollectionsPreview data={data} />)
  assert.ok(html.includes('Confianza media'))
  assert.ok(html.includes('residual no se absorbe'))
  assert.ok(html.includes('No disponible para confirmación en bloque'))
  assert.ok(html.includes('ni marcan facturas pagadas'))
})
test('UI rechaza alta falsificada, otra factura, movimiento reutilizado en página y comandos ocultos', () => {
  const normal = fixture()
  assert.throws(() => parseM8CollectionsPreview(normal, '22222222-2222-4222-8222-222222222222'), /factura/)
  assert.throws(() => parseM8CollectionsPreview({ ...normal, noEscrituras: false }, id), /sólo lectura/)
  assert.throws(() => parseM8CollectionsPreview({ ...normal, lecturasTruncadas: true }, id), /truncada/)
  const residual = fixture(-1)
  assert.throws(() => parseM8CollectionsPreview({ ...residual, propuestas: [{ ...residual.propuestas[0], confianza: 'ALTA' }] }, id), /exactamente/)
  assert.throws(() => parseM8CollectionsPreview({ ...normal, propuestas: [normal.propuestas[0], normal.propuestas[0]] }, id), /verificables/)
  assert.throws(() => parseM8CollectionsPreview({ ...normal, propuestas: [{ ...normal.propuestas[0], facturasAMarcarCobradas: [id] }] }, id), /verificables/)
  assert.throws(() => parseM8CollectionsPreview({ ...normal, propuestas: [{ ...normal.propuestas[0], fechaBanco: '2026-09-30' }] }, id), /fecha/)
})
test('UI conserva vacío y evidencia sin interpretar HTML de extracto', () => {
  const empty = parseM8CollectionsPreview({ ...fixture(), propuestas: [] }, id)
  assert.ok(renderToStaticMarkup(<M8CollectionsPreview data={empty} />).includes('No hay un movimiento disponible'))
  const raw = fixture()
  const data = parseM8CollectionsPreview({ ...raw, propuestas: [{ ...raw.propuestas[0], concepto: '<script>cobro</script>' }] }, id)
  const html = renderToStaticMarkup(<M8CollectionsPreview data={data} />)
  assert.ok(html.includes('&lt;script&gt;'))
  assert.ok(!html.includes('<script>cobro'))
})
