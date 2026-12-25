import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ReportsPanel, { fetchReportPdf, reportResponseError, validateReportMonths } from '../components/admin/grandes-cuentas-informes/ReportsPanel'
import LegacyMonthlyReports from '../components/admin/grandes-cuentas-informes/LegacyMonthlyReports'

// Synthetic SSR and mocked HTTP only; these checks are not acceptance in a live browser or production.
const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

test('UI PDF: meses2000–2099, anual2026 y24meses inclusivos válidos, orden y25meses rechazados', () => {
  assert.equal(validateReportMonths('2026-01', '2026-12'), null)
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

test('SSR PDF: botón exacto, marca, selector accesible y ningún panel, formulario o acción histórica', () => {
  const markup = renderToStaticMarkup(<ReportsPanel account="draxton" accountName="Draxton" />)
  assert.match(markup, />Informe de horas y actuaciones<\/button>/)
  assert.equal((markup.match(/type="month"/g) || []).length, 2)
  assert.match(markup, />Desde<\/label>/); assert.match(markup, />Hasta<\/label>/)
  assert.match(markup, /sin datos internos/); assert.match(markup, /balances/)
  assert.match(markup, /alt="Internet Operadores"/); assert.match(markup, /aria-live="polite"/)
  assert.doesNotMatch(markup, /Histórico de informes|Subir PDF|type="file"|Conectar|Crear carpeta|Guardar en OneDrive/)
})

test('Página nueva condiciona sólo el PDF a guardas de servidor y conserva el legacy sin importar histórico', () => {
  const page = source('app/admin/clientes/ggcc/draxton/informes/page.tsx')
  assert.doesNotMatch(page, /['"]use client['"]|useRole|useSession|HistoryPanel|archive|onedrive/i)
  assert.match(page, /const showHoursReport = await canViewHoursReport\(\)/)
  assert.match(page, /showHoursReport && <ReportsPanel account="draxton" accountName="Draxton"/)
  assert.match(page, /<LegacyMonthlyReports \/>/)
  assert.doesNotMatch(page, /redirect\(|requireReportsPage/)
  const markup = renderToStaticMarkup(<LegacyMonthlyReports />)
  assert.match(markup, /Informes Mensuales para Cliente/)
  assert.match(markup, /Generar Informe/)
  assert.match(markup, /Informes Generados/)
  assert.doesNotMatch(markup, /Histórico de informes|Subir PDF/)
})

test('UI PDF obtiene el anual con fetch no-store, same-origin y firmaPDF comprobada antes de descargar', async () => {
  const original = globalThis.fetch
  try {
    globalThis.fetch = async (input, init) => {
      assert.equal(input, '/api/admin/clientes/ggcc/draxton/informes/generar?formato=horas&desde=2026-01&hasta=2026-12')
      assert.equal(init?.cache, 'no-store'); assert.equal(init?.credentials, 'same-origin'); assert.ok(init?.signal)
      assert.equal((init?.headers as Record<string, string>).Accept, 'application/pdf')
      return new Response('%PDF-1.7\nsynthetic-ui-only', { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': "attachment; filename*=UTF-8''informe%20prueba.pdf" } })
    }
    const result = await fetchReportPdf('/api/admin/clientes/ggcc/draxton/informes/generar?formato=horas&desde=2026-01&hasta=2026-12', new AbortController().signal)
    assert.equal(result.filename, 'informe prueba.pdf'); assert.equal(await result.blob.slice(0, 5).text(), '%PDF-')
    globalThis.fetch = async () => new Response('<html>login</html>', { headers: { 'Content-Type': 'text/html' } })
    await assert.rejects(fetchReportPdf('/synthetic', new AbortController().signal), /PDF válido/)
    globalThis.fetch = async () => new Response('not-a-pdf', { headers: { 'Content-Type': 'application/pdf' } })
    await assert.rejects(fetchReportPdf('/synthetic', new AbortController().signal), /PDF válido/)
    globalThis.fetch = async () => new Response('', { headers: { 'Content-Type': 'application/pdf' } })
    await assert.rejects(fetchReportPdf('/synthetic', new AbortController().signal), /PDF válido/)
  } finally { globalThis.fetch = original }
})

test('UI PDF muestra errores funcionales sin URL, tokens ni diagnósticos privados', async () => {
  const allowed = await reportResponseError(new Response(JSON.stringify({ error: 'La fuente de actuaciones no está disponible.' }), { status: 409 }), 'Error de prueba')
  assert.equal(allowed.message, 'La fuente de actuaciones no está disponible.')
  const privateError = await reportResponseError(new Response(JSON.stringify({ error: 'https://example.invalid/private?access_token=secret' }), { status: 500 }), 'No se pudo completar la operación.')
  assert.equal(privateError.message, 'No se pudo completar la operación.')
  const revoked = await reportResponseError(new Response('{}', { status: 403 }), 'Error de prueba')
  assert.match(revoked.message, /No tienes permiso/)
})

test('UI PDF conserva cancelación, bloqueo de doble solicitud y descarga honesta sin upload', () => {
  const panel = source('components/admin/grandes-cuentas-informes/ReportsPanel.tsx')
  assert.match(panel, /if \(controller.current\) return/)
  assert.match(panel, /controller.current\?\.abort\(\)/)
  assert.match(panel, /El PDF está preparado y se ha iniciado la descarga\./)
  assert.doesNotMatch(panel, /HistoryPanel|FormData|method:\s*['"]POST['"]|modo=historico|window\.print|window\.alert|console\./)
})
