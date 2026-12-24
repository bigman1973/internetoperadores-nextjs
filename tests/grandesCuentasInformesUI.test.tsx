import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ReportsPanel, { fetchReportPdf, reportResponseError, validateReportMonths } from '../components/admin/grandes-cuentas-informes/ReportsPanel'
import HistoryPanel, { parseHistoryPage, validateHistoryUpload } from '../components/admin/grandes-cuentas-informes/HistoryPanel'
import LegacyMonthlyReports from '../app/admin/clientes/ggcc/draxton/informes/LegacyMonthlyReports'

// Synthetic SSR and mocked HTTP only: these checks do not claim browser, mobile or live API acceptance.
const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const item = { id: 'synthetic-report', titulo: 'Informe de prueba', fecha: '2026-12-01', tipo: 'servicios', version: 2, nombreArchivo: 'informe-prueba.pdf', size: 2048, createdAt: '2026-12-01T10:00:00Z' }
const values = { titulo: 'Informe de prueba', fecha: '2026-12-01', tipo: 'servicios' as const, version: '1' }
const file = { name: 'informe-prueba.pdf', type: 'application/pdf', size: 2048 }

test('El periodo admite de uno a 24 meses inclusivos, nunca invertidos', () => {
  assert.equal(validateReportMonths('2026-12', '2026-12'), null)
  assert.equal(validateReportMonths('2025-01', '2026-12'), null)
  assert.match(validateReportMonths('2024-12', '2026-12')!, /24 meses/)
  assert.match(validateReportMonths('2026-12', '2026-11')!, /anterior o igual/)
  for (const invalid of ['', '2026-00', '2026-13', '2026-1', '2026-01-01']) assert.ok(validateReportMonths(invalid, '2026-12'))
  assert.match(validateReportMonths('1999-12', '2000-01')!, /2000.*2099/)
  assert.match(validateReportMonths('2099-12', '2100-01')!, /2000.*2099/)
  assert.equal(validateReportMonths('2000-01', '2000-01'), null)
  assert.equal(validateReportMonths('2099-12', '2099-12'), null)
})

test('La subida exige PDF de hasta 8 MiB y metadatos válidos', () => {
  assert.equal(validateHistoryUpload(values, file), null)
  assert.equal(validateHistoryUpload(values, { ...file, size: 8 * 1024 * 1024 }), null)
  assert.equal(validateHistoryUpload(values, { ...file, size: 8 * 1024 * 1024 + 1 })?.field, 'file')
  assert.equal(validateHistoryUpload(values, null)?.field, 'file')
  assert.equal(validateHistoryUpload(values, { ...file, size: 0 })?.field, 'file')
  assert.equal(validateHistoryUpload(values, { ...file, name: 'informe.exe' })?.field, 'file')
  assert.equal(validateHistoryUpload(values, { ...file, type: 'text/html' })?.field, 'file')
  assert.equal(validateHistoryUpload(values, { ...file, type: '' }), null)
  assert.equal(validateHistoryUpload({ ...values, titulo: '   ' }, file)?.field, 'titulo')
  assert.equal(validateHistoryUpload({ ...values, titulo: 'a'.repeat(121) }, file)?.field, 'titulo')
  assert.equal(validateHistoryUpload({ ...values, fecha: '2026-02-30' }, file)?.field, 'fecha')
  assert.equal(validateHistoryUpload({ ...values, fecha: '1999-12-31' }, file)?.field, 'fecha')
  assert.equal(validateHistoryUpload({ ...values, fecha: '2100-01-01' }, file)?.field, 'fecha')
  assert.equal(validateHistoryUpload({ ...values, fecha: '2028-02-29' }, file), null)
  for (const version of ['0', '1000', '-1', '1.5', '1e2', '']) assert.equal(validateHistoryUpload({ ...values, version }, file)?.field, 'version')
})

test('El histórico valida la forma recibida y conserva exclusivamente los campos públicos', () => {
  assert.deepEqual(parseHistoryPage({ items: [], hasMore: false }), { items: [], hasMore: false })
  assert.deepEqual(parseHistoryPage({ items: [{ ...item, downloadUrl: 'https://example.invalid/private', itemId: 'not-public' }], hasMore: true }), { items: [item], hasMore: true })
  assert.throws(() => parseHistoryPage({ items: [], hasMore: 'false' }))
  assert.throws(() => parseHistoryPage({ items: [{ ...item, tipo: 'desconocido' }], hasMore: false }))
  assert.throws(() => parseHistoryPage({ items: [{ ...item, version: 0 }], hasMore: false }))
})

test('SSR: título, marca existente, botón exacto, etiquetas y estados de carga', () => {
  const reports = renderToStaticMarkup(<ReportsPanel account="draxton" accountName="Draxton" />)
  assert.match(reports, />Informes<\/h2>/)
  assert.match(reports, />Informe de horas y actuaciones<\/button>/)
  assert.equal((reports.match(/type="month"/g) || []).length, 2)
  assert.match(reports, />Desde<\/label>/)
  assert.match(reports, />Hasta<\/label>/)
  assert.match(reports, /sin datos internos/)
  assert.match(reports, /balances/)
  assert.match(reports, /alt="Internet Operadores"/)
  assert.match(reports, /aria-live="polite"/)
  const history = renderToStaticMarkup(<HistoryPanel account="draxton" accountName="Draxton" />)
  assert.match(history, /Histórico de informes/)
  assert.match(history, />Subir PDF<\/button>/)
  assert.match(history, /aria-expanded="false"/)
  assert.match(history, /Cargando histórico/)
  assert.doesNotMatch(history, /type="file"/)
  const legacy = renderToStaticMarkup(<LegacyMonthlyReports />)
  assert.match(legacy, /Generar Informe/)
  assert.match(legacy, /Año de los informes mensuales/)
  assert.match(legacy, /md:table/)
})

test('La página autoriza en servidor antes de montar ambos paneles y conserva legacy en details', () => {
  const page = source('app/admin/clientes/ggcc/draxton/informes/page.tsx')
  assert.doesNotMatch(page, /['"]use client['"]|useRole|useSession/)
  assert.ok(page.indexOf('await requireReportsPage()') < page.indexOf('<ReportsPanel'))
  assert.match(page, /<ReportsPanel account="draxton" accountName="Draxton"/)
  assert.match(page, /<HistoryPanel account="draxton" accountName="Draxton"/)
  assert.match(page, /<details[\s\S]*<LegacyMonthlyReports/)
  const history = source('components/admin/grandes-cuentas-informes/HistoryPanel.tsx')
  assert.match(history, /requestId\.current \|\|= crypto\.randomUUID\(\)/)
  assert.match(history, /body\.set\('requestId', requestId\.current\)/)
  assert.match(history, /limit=20&offset=/)
  assert.match(history, /modo=historico&cuenta=/)
  assert.match(history, /&informeId=/)
  assert.match(history, /&download=1/)
  assert.match(history, /Se guardará en OneDrive sin reemplazar versiones anteriores\./)
  assert.match(history, /Antes de subirlo, comprueba que el PDF no contiene datos internos\./)
  assert.match(history, /new File\(\[file!\], file!\.name, \{ type: 'application\/pdf'/)
  assert.doesNotMatch(history, /useRole|useSession|window\.alert|console\./)
  assert.doesNotMatch(source('components/admin/grandes-cuentas-informes/ReportsPanel.tsx'), /window\.confirm|window\.alert|console\./)
})

test('El PDF se obtiene por fetch protegido no-store y se comprueba antes de usarlo', async () => {
  const original = globalThis.fetch
  try {
    globalThis.fetch = async (input, init) => {
      assert.equal(input, '/api/admin/clientes/ggcc/draxton/informes/generar?formato=horas&desde=2026-01&hasta=2026-12')
      assert.equal(init?.cache, 'no-store')
      assert.equal(init?.credentials, 'same-origin')
      assert.ok(init?.signal)
      return new Response('%PDF-1.7\nsynthetic', { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': "attachment; filename*=UTF-8''informe%20prueba.pdf" } })
    }
    const result = await fetchReportPdf('/api/admin/clientes/ggcc/draxton/informes/generar?formato=horas&desde=2026-01&hasta=2026-12', new AbortController().signal)
    assert.equal(result.filename, 'informe prueba.pdf')
    assert.equal(await result.blob.slice(0, 5).text(), '%PDF-')
    globalThis.fetch = async () => new Response(JSON.stringify({ error: 'El archivo de OneDrive no está disponible con la configuración actual.' }), { status: 503, headers: { 'Content-Type': 'application/json' } })
    await assert.rejects(fetchReportPdf('/synthetic', new AbortController().signal), /El archivo de OneDrive no está disponible/)
    globalThis.fetch = async () => new Response('<html>login</html>', { headers: { 'Content-Type': 'text/html' } })
    await assert.rejects(fetchReportPdf('/synthetic', new AbortController().signal), /PDF válido/)
    globalThis.fetch = async () => new Response('not-a-pdf', { headers: { 'Content-Type': 'application/pdf' } })
    await assert.rejects(fetchReportPdf('/synthetic', new AbortController().signal), /PDF válido/)
  } finally { globalThis.fetch = original }
})

test('Los errores JSON son visibles, sin URLs de almacenamiento ni diagnósticos', async () => {
  const allowed = await reportResponseError(new Response(JSON.stringify({ error: 'No tienes permiso.' }), { status: 403 }), 'Error de prueba')
  assert.equal(allowed.message, 'No tienes permiso.')
  const privateError = await reportResponseError(new Response(JSON.stringify({ error: 'https://example.invalid/private?access_token=secret' }), { status: 500 }), 'No se pudo completar la operación.')
  assert.equal(privateError.message, 'No se pudo completar la operación.')
  const missing = await reportResponseError(new Response(JSON.stringify({ code: 'ONEDRIVE_NOT_CONFIGURED' }), { status: 503 }), 'Error de prueba')
  assert.match(missing.message, /El archivo de OneDrive no está disponible/)
})
