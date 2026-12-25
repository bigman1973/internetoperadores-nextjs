import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer, type Server } from 'node:http'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { chromium, type Browser, type Page } from '@playwright/test'
import { CALIBRATION_SOURCES, calculateSavings, createSavingsInput, savingsQuickSummary, type SectorId } from '../lib/m17/model'

// Este test no inicia Next ni modifica variables o configuración: prueba componentes
// en un harness local. API siempre simulada, sin DB, correo, cobro ni terceros.
const require = createRequire(import.meta.url)
const esbuild = createRequire(require.resolve('tsx'))('esbuild')
const postcss = require('postcss')
const tailwindcss = require('tailwindcss')
const ROOT = resolve(dirname(new URL(import.meta.url).pathname), '..')
const ARTIFACTS = join(tmpdir(), `m17-qa-390-${new Date().toISOString().replace(/[:.]/g, '-')}`)
let directory: string
let server: Server
let browser: Browser
let origin: string
const failures: string[] = []

async function setup() {
  await mkdir(ARTIFACTS, { recursive: true })
  directory = await mkdtemp(join(tmpdir(), 'm17-public-browser-'))
  await esbuild.build({
    entryPoints: [join(ROOT, 'tests/m17-public.browser-entry.tsx')], bundle: true, splitting: true, format: 'esm', platform: 'browser',
    outdir: directory, entryNames: 'app', chunkNames: 'chunk-[hash]', minify: true, sourcemap: false,
    tsconfig: join(ROOT, 'tsconfig.json'), define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' },
    plugins: [{ name: 'test-next-link', setup(build: any) {
      build.onResolve({ filter: /^next\/link$/ }, () => ({ path: 'next-link', namespace: 'm17-test' }))
      build.onLoad({ filter: /.*/, namespace: 'm17-test' }, () => ({ contents: `import React from 'react';export default function Link({href,children,prefetch,replace,scroll,shallow,locale,...props}){return React.createElement('a',{...props,href:typeof href==='string'?href:href.pathname},children)}`, loader: 'js', resolveDir: ROOT }))
    } }],
  })
  const css = await postcss([tailwindcss({ content: [join(ROOT, 'components/Header.tsx'), join(ROOT, 'components/EmpresaFooter.jsx')], corePlugins: { preflight: true }, theme: {} })]).process('@tailwind base;@tailwind components;@tailwind utilities;', { from: undefined })
  await writeFile(join(directory, 'base.css'), css.css)
  server = createServer(async (request, response) => {
    try {
      const path = new URL(request.url ?? '/', 'http://localhost').pathname
      if (path === '/logo_transparent.png') { response.setHeader('Content-Type', 'image/png'); response.end(await readFile(join(ROOT, 'public/logo_transparent.png'))); return }
      if (/^\/(?:app|chunk-[A-Z0-9]+)\.(?:js|css)$/.test(path) || path === '/base.css') {
        response.setHeader('Content-Type', path.endsWith('.css') ? 'text/css' : 'text/javascript')
        response.end(await readFile(join(directory, path.slice(1)))); return
      }
      if (path.startsWith('/api/')) { response.writeHead(501); response.end('API desactivada en harness'); return }
      response.setHeader('Content-Type', 'text/html; charset=utf-8')
      response.end('<!doctype html><html lang="es"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>M17 harness</title><link rel="stylesheet" href="/base.css"><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>')
    } catch { response.writeHead(404); response.end('No disponible') }
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address(); assert.ok(address && typeof address !== 'string')
  origin = `http://127.0.0.1:${address.port}`
  browser = await chromium.launch({ executablePath: process.env.M17_TEST_CHROMIUM || '/usr/bin/chromium', headless: true, args: ['--no-sandbox'] })
}
async function pageAt(path: string, width = 390) {
  const context = await browser.newContext({ viewport: { width, height: 844 }, locale: 'es-ES', acceptDownloads: true })
  await context.route('**/*', async route => {
    if (new URL(route.request().url()).origin !== origin) { failures.push(`Tercero bloqueado: ${route.request().url()}`); return route.abort() }
    return route.continue()
  })
  const page = await context.newPage()
  page.on('pageerror', error => failures.push(error.message))
  await page.goto(origin + path)
  await page.locator('h1').waitFor()
  return page
}
async function noOverflow(page: Page, label: string) {
  const sizes = await page.evaluate(() => ({ width: window.innerWidth, scroll: document.documentElement.scrollWidth }))
  assert.ok(sizes.scroll <= sizes.width, `${label}: ${JSON.stringify(sizes)}`)
}
async function publicCopy(page: Page) {
  assert.doesNotMatch(await page.locator('main').innerText(), /\b(?:Víctor|Victor|Claude)\b|Reglas claras|Preferencia declarada/i)
  const notice = page.locator('aside[aria-label="Cómo funciona y límites"]')
  if (await notice.count()) {
    assert.equal(await notice.locator('p').count(), 2)
    assert.equal(await notice.locator('p').nth(0).innerText(), 'Estimación, no garantía.')
    assert.equal(await notice.locator('p').nth(1).innerText(), 'No metas datos personales ni contraseñas.')
  }
}
async function screenshot(page: Page, name: string) {
  await page.screenshot({ path: join(ARTIFACTS, `${name}.png`) })
}
async function calculationDetails(page: Page, label: string) {
  const details = page.locator('details#m17-calculation-details')
  const toggle = details.locator(':scope > summary')
  const breakdown = details.locator('.m17-calculation-breakdown')
  const links = details.locator('.m17-sources a')
  assert.equal(await details.count(), 1)
  assert.equal(await details.getAttribute('open'), null, `${label}: cerrado por defecto`)
  assert.equal(await details.evaluate(element => (element as HTMLDetailsElement).open), false)
  assert.equal(await toggle.getByRole('heading', { name: 'Cómo calculamos', exact: true }).isVisible(), true)
  assert.equal(await breakdown.isVisible(), false)
  assert.equal(await links.count(), 3, 'Las fuentes están en el DOM, no visibles mientras está plegado')
  assert.equal(await details.locator('.m17-sources a:visible').count(), 0)
  await noOverflow(page, `${label} detalle cerrado`)
  const methodLink = page.locator('section[aria-labelledby="m17-quick-summary-title"]').getByRole('link', { name: 'Ver cómo lo calculamos', exact: true })
  assert.equal(await methodLink.getAttribute('href'), '#m17-calculation-details')
  await methodLink.click()
  assert.equal(await details.evaluate(element => (element as HTMLDetailsElement).open), true)
  assert.equal(await toggle.evaluate(element => element === document.activeElement), true, 'El enlace abre el detalle y enfoca su summary')
  assert.equal(await breakdown.isVisible(), true)
  const detailText = await breakdown.innerText()
  assert.match(detailText, /Son una parte de las horas anteriores, no se suman a ellas/)
  assert.match(detailText, /No es dinero en el banco/)
  assert.match(detailText, /Sin gasto evitable declarado, el ahorro de caja sigue siendo cero/)
  assert.equal(await details.locator('.m17-sources a:visible').count(), 3)
  for (const [index, source] of CALIBRATION_SOURCES.entries()) {
    const link = links.nth(index)
    assert.equal(await link.innerText(), source.title)
    assert.equal(await link.getAttribute('href'), String(source.source))
    assert.match(String(source.source), /^https:\/\//)
    assert.equal(await link.getAttribute('target'), '_blank')
    assert.equal(await link.getAttribute('rel'), 'noopener noreferrer')
    assert.ok((await details.locator('.m17-sources li').nth(index).innerText()).includes(`Referencia: ${source.asOf}. ${source.note}`))
  }
  await noOverflow(page, `${label} detalle abierto`)
  await toggle.click()
  assert.equal(await details.evaluate(element => (element as HTMLDetailsElement).open), false)
  assert.equal(await breakdown.isVisible(), false)
  assert.equal(await details.locator('.m17-sources a:visible').count(), 0)
  await noOverflow(page, `${label} detalle vuelto a cerrar`)
}
async function downloadPdf(page: Page, name: string) {
  const pending = page.waitForEvent('download', { timeout: 45000 })
  await page.getByRole('button', { name: 'Descargar PDF gratis' }).click()
  const download = await pending
  assert.match(download.suggestedFilename(), /\.pdf$/)
  assert.equal(await download.failure(), null)
  const file = join(ARTIFACTS, `${name}.pdf`)
  await download.saveAs(file)
  const bytes = await readFile(file)
  assert.equal(bytes.subarray(0, 5).toString(), '%PDF-')
  assert.ok(bytes.length > 1000)
  const text = execFileSync('pdftotext', [file, '-'], { encoding: 'utf8', maxBuffer: 5 * 1024 * 1024 }).replace(/\s+/g, ' ')
  assert.doesNotMatch(text, /\b(?:Víctor|Victor|Claude)\b|Preferencia declarada/i)
  assert.match(text, /Internet Operadores/)
  assert.match(text, /Estimación, no garantía/)
  assert.match(text, /Un consultor de Internet Operadores revisa tu caso antes de la sesión/)
  const detailStart = text.indexOf('Detalle de tareas')
  if (detailStart >= 0) assert.doesNotMatch(text.slice(detailStart), /\d+,\d{3,}/, 'Las tablas PDF deben usar dos decimales de presentación, sin solapes por precisión interna')
  const bbox = execFileSync('pdftotext', ['-bbox', file, '-'], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
  const pages = [...bbox.matchAll(/<page width="([\d.]+)" height="([\d.]+)">([\s\S]*?)<\/page>/g)]
  assert.ok(pages.length > 0)
  let words = 0
  for (const [, width, height, content] of pages) {
    for (const word of content.matchAll(/<word xMin="([\d.-]+)" yMin="([\d.-]+)" xMax="([\d.-]+)" yMax="([\d.-]+)"/g)) {
      words++
      assert.ok(Number(word[1]) >= -1 && Number(word[2]) >= -1 && Number(word[3]) <= Number(width) + 1 && Number(word[4]) <= Number(height) + 1, `${name}: texto fuera de página PDF`)
    }
  }
  assert.ok(words > 20)
  execFileSync('pdftoppm', ['-f', '1', '-singlefile', '-scale-to-x', '390', '-scale-to-y', '-1', '-png', file, join(ARTIFACTS, `${name}-page1-390`)], { stdio: 'pipe' })
  return text
}
async function next(page: Page) { await page.getByRole('button', { name: 'Siguiente', exact: true }).click() }

// Un único padre evita servidores abiertos si una comprobación falla.
test('M17 navegador sintético: formularios, PDF, idempotencia y 390 px, sin backend real', { timeout: 180000 }, async t => {
  try {
    await setup()
    await t.test('landing a 390 px y escritorio: sin overflow y enlaces propios', async () => {
      for (const width of [390, 1280]) {
        const page = await pageAt('/herramientas-gratis', width)
        await noOverflow(page, `landing ${width}`)
        assert.equal(await page.locator('main a[href="/herramientas-gratis/ahorro-ia"]').count(), 1)
        await page.close()
      }
    })
    await t.test('QA referencia a 390 px: resumen antes de tabla, aviso único y PDF sin recortes', async () => {
      const page = await pageAt('/herramientas-gratis/ahorro-ia')
      await publicCopy(page)
      await screenshot(page, 'ahorro-formulario-390')
      await page.locator('#m17-employees').fill('10')
      await page.getByLabel('No lo sé', { exact: true }).check()
      await next(page)
      assert.match(await page.locator('main').innerText(), /ESTIMADO/)
      await next(page)
      await page.getByRole('button', { name: 'Ver mi estimación gratis' }).click()
      await page.getByRole('heading', { name: 'Tu estimación está lista' }).waitFor()
      const order = await page.evaluate(() => Boolean(document.getElementById('m17-quick-summary-title')!.compareDocumentPosition(document.getElementById('m17-process-results-title')!) & Node.DOCUMENT_POSITION_FOLLOWING))
      assert.equal(order, true)
      assert.equal(await page.locator('.m17-summary-warning').count(), 1)
      assert.equal(await page.locator('.m17-summary-warning').innerText(), 'Estimación con datos típicos del sector; no es una garantía. Ver cómo lo calculamos')
      assert.equal(await page.getByText('Ejemplo con datos típicos de tu sector; añade tus procesos para afinar', { exact: true }).count(), 0)
      assert.equal(await page.locator('section[aria-labelledby="m17-quick-summary-title"] .m17-stat-block').count(), 4)
      assert.equal(await page.locator('section[aria-labelledby="m17-quick-summary-title"] ol li').count(), 3)
      assert.equal(await page.getByText('Ubicación de los datos pendiente de confirmar', { exact: true }).count(), 0)
      for (const row of await page.locator('.m17-process-table tbody tr').all()) {
        assert.equal(await row.getByText('Sin IA:', { exact: true }).count(), 1)
        assert.equal(await row.getByText('Con IA:', { exact: true }).count(), 1)
      }
      assert.ok(await page.getByText('Incluido en el plan de inversión', { exact: true }).count() > 0)
      assert.ok(await page.getByText('Fuera del plan de inversión; incluido en la oportunidad de tiempo', { exact: true }).count() > 0)
      await publicCopy(page)
      await noOverflow(page, 'resumen típico 390')
      await page.locator('section[aria-labelledby="m17-quick-summary-title"]').screenshot({ path: join(ARTIFACTS, 'ahorro-tarjeta-completa-390.png') })
      await page.locator('.m17-process-table tbody tr').first().screenshot({ path: join(ARTIFACTS, 'ahorro-proceso-390.png') })
      await page.locator('#m17-quick-summary-title').scrollIntoViewIfNeeded()
      await screenshot(page, 'ahorro-resumen-390')
      const pdf = await downloadPdf(page, 'ahorro-referencia-390')
      assert.ok(pdf.indexOf('Primer paso') >= 0 && pdf.indexOf('Detalle de tareas') > pdf.indexOf('Primer paso'), 'PDF: resumen y primer paso antes de tabla')
      await page.close()
    })
    await t.test('recalibración: asesoría 10, comercio 5 y logística 30 a 390/1280 px, sin confundir oportunidad y plan', async () => {
      const decimal = (value: number) => new Intl.NumberFormat('es-ES', { maximumFractionDigits: value > 0 && value < 1 ? 1 : 0 }).format(value)
      const euro = (value: number) => new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0, useGrouping: true }).format(value)
      const compact = (text: string) => text.replace(/\s+/g, '')
      for (const [sector, employees] of [['S2', 10], ['S4', 5], ['S6', 30]] as [SectorId, number][]) for (const width of [390, 1280]) {
        const input = { ...createSavingsInput(sector), employees }
        const result = calculateSavings(input)
        const expected = savingsQuickSummary(result)
        for (const [id, key] of [['pru', 'conservative'], ['pro', 'likely']] as const) {
          const annualF = result.scenarios[id].tasks.filter(task => task.automation !== 'sin-ia' && task.hoursMonthly > 0).reduce((sum, task) => sum + task.hoursFreedMonthly * task.hourlyCost * 12, 0)
          assert.ok(Math.abs(expected.annualRegimeTimeValue[key] - annualF) < 1e-9)
          assert.ok(expected.annualRegimeTimeValue[key] > expected.annualTimeValue[key])
          assert.equal(result.scenarios[id].cashYear1, 0)
        }
        const page = await pageAt('/herramientas-gratis/ahorro-ia', width)
        await page.locator('#m17-sector').selectOption(sector)
        await page.locator('#m17-employees').fill(String(employees))
        await next(page); await next(page)
        await page.getByRole('button', { name: 'Ver mi estimación gratis' }).click()
        await page.getByRole('heading', { name: 'Tu estimación está lista' }).waitFor()
        const summary = page.locator('section[aria-labelledby="m17-quick-summary-title"]')
        const blocks = summary.locator('.m17-stat-block')
        assert.equal(await blocks.count(), 4)
        assert.equal(await blocks.nth(0).locator('.m17-stat').innerText(), `${decimal(Math.round(expected.repetitiveHoursMonthly / 10) * 10)} h al mes`)
        for (const [index, range, unit] of [[1, expected.hoursMonthly, 'h al mes'], [3, expected.hoursYear1, 'h']] as const) {
          assert.equal(compact(await blocks.nth(index).locator('.m17-stat').innerText()), compact(`${decimal(range.conservative)} y ${decimal(range.likely)} ${unit}`))
        }
        assert.equal(compact(await blocks.nth(2).locator('.m17-stat').innerText()), compact(`${euro(expected.annualRegimeTimeValue.conservative)} y ${euro(expected.annualRegimeTimeValue.likely)} al año`))
        assert.notEqual(compact(await blocks.nth(2).locator('.m17-stat').innerText()), compact(`${euro(expected.annualTimeValue.conservative)} y ${euro(expected.annualTimeValue.likely)} al año`))
        if (sector === 'S2') assert.equal(compact(await blocks.nth(2).locator('.m17-stat').innerText()), '3.376€y14.119€alaño')
        assert.deepEqual(await blocks.locator('.m17-stat-label').allTextContents(), ['Dedicáis unas', 'Podríais ahorrar entre', 'Eso equivale a entre', 'El primer año, con el arranque, ahorraríais entre'])
        assert.deepEqual(await blocks.locator('.m17-stat-note').allTextContents(), ['a tareas repetitivas.', 'cuando esté en marcha.', 'en horas ahorrables al coste de cada perfil.', 'de tiempo.'])
        assert.deepEqual(await blocks.locator('small.m17-stat-unit').allTextContents(), ['h al mes', 'h al mes', 'al año', 'h'])
        assert.equal(await summary.locator('.m17-summary-warning').count(), 1)
        assert.equal(await summary.locator('.m17-summary-warning').innerText(), 'Estimación con datos típicos del sector; no es una garantía. Ver cómo lo calculamos')
        assert.equal(await summary.locator('ol li').count(), 3)
        assert.deepEqual(await summary.locator('ol li').allTextContents(), expected.startingProcesses.map(process => process.name))
        assert.doesNotMatch(await summary.innerText(), /Son una parte|Mes 6|Mes 12|Probable: desde|Prudente: desde|Media mensual|Potencial técnico|Valor del tiempo · primer año/)
        assert.equal(await page.getByRole('heading', { name: 'Cómo calculamos', exact: true }).count(), 1)
        await calculationDetails(page, `${sector}/${employees}/${width}`)
        await publicCopy(page); await noOverflow(page, `${sector}/${employees}/${width}`)
        await summary.screenshot({ path: join(ARTIFACTS, `calibracion-${sector}-${employees}-${width}.png`) })
        await page.close()
      }
    })
    await t.test('ahorro: procesos dinámicos, inventario, resultado, PDF sin email y reintentos estables', async () => {
      const page = await pageAt('/herramientas-gratis/ahorro-ia')
      let apiCalls = 0
      const payloads: any[] = []
      let pdfChunksBeforeClick = 0
      page.on('request', request => { if (/chunk-/.test(request.url())) pdfChunksBeforeClick++ })
      await noOverflow(page, 'ahorro paso 1')
      await page.locator('#m17-employees').fill('2')
      await page.getByLabel('No lo sé', { exact: true }).check()
      await next(page)
      assert.equal(await page.locator('h2:focus').count(), 1)
      await page.getByRole('button', { name: 'Añadir proceso manual' }).click()
      await page.locator('#m17-hours-0').fill('400')
      await next(page)
      assert.match(await page.getByRole('alert').innerText(), /Superan la capacidad/)
      await page.locator('#m17-hours-0').fill('20')
      await page.getByLabel('Excel', { exact: true }).check()
      await page.getByLabel('Correo', { exact: true }).check()
      await noOverflow(page, 'proceso 390')
      await next(page)
      await page.getByRole('button', { name: 'Añadir programa', exact: true }).click()
      await page.locator('#m17-program-name-0').fill('Programa de prueba')
      await page.locator('#m17-users-0').fill('4')
      await page.locator('#m17-fee-0').fill('20')
      await noOverflow(page, 'inventario 390')
      await page.getByRole('button', { name: 'Ver mi estimación gratis' }).click()
      await page.getByRole('heading', { name: 'Tu estimación está lista' }).waitFor()
      assert.equal(await page.locator('h2:focus').count(), 1)
      assert.equal(pdfChunksBeforeClick, 0, 'M11 no debe cargarse al calcular')
      await noOverflow(page, 'resultado 390')
      assert.equal(await page.locator('#m17-consent').isChecked(), false)
      assert.equal(await page.getByRole('button', { name: 'Solicitar revisión con David' }).isDisabled(), true)
      assert.equal(await page.locator('#m17-website').isVisible(), false)
      assert.equal(await page.locator('#m17-website').getAttribute('tabindex'), '-1')
      await publicCopy(page)
      assert.equal(await page.locator('.m17-summary-warning').innerText(), 'Estimación con las horas que habéis indicado; no es una garantía. Ver cómo lo calculamos')
      await calculationDetails(page, 'horas propias 390')
      await downloadPdf(page, 'ahorro-propio-390')
      assert.equal(await page.locator('#m17-contact-email').inputValue(), '')
      await page.route('**/api/public/diagnosticos', async route => {
        apiCalls++; payloads.push(route.request().postDataJSON())
        await route.fulfill({ status: apiCalls === 1 ? 500 : 200, contentType: 'application/json', body: JSON.stringify(apiCalls === 1 ? { error: 'Fallo sintético: reintenta' } : { ok: true, repeated: true }) })
      })
      await page.locator('#m17-contact-name').fill('Persona sintética')
      await page.locator('#m17-contact-email').fill('sintetico@example.invalid')
      await page.locator('#m17-contact-company').fill('Empresa sintética')
      assert.equal(apiCalls, 0)
      await page.locator('#m17-consent').check()
      await page.getByRole('button', { name: 'Solicitar revisión con David' }).click()
      await page.getByRole('alert').filter({ hasText: 'Fallo sintético' }).waitFor()
      await page.getByRole('button', { name: 'Solicitar revisión con David' }).click()
      await page.getByRole('status').waitFor()
      assert.equal(payloads.length, 2)
      assert.equal(payloads[0].requestId, payloads[1].requestId)
      assert.equal(payloads[0].consent, true)
      assert.equal(payloads[0].website, '')
      assert.equal(payloads[0].answers.programs[0].monthlyFee, 20)
      assert.equal(payloads[0].answers.processes[0].hoursPerMonth, 20)
      assert.ok(!('score' in payloads[0]) && !('result' in payloads[0]))
      await page.getByRole('button', { name: 'Editar respuestas' }).click()
      assert.equal(await page.getByRole('status').filter({ hasText: 'Solicitud registrada' }).count(), 0)
      assert.equal(await page.getByRole('button', { name: 'Descargar PDF gratis' }).count(), 0)
      await page.close()
    })
    await t.test('ciber: 15 respuestas explícitas, avance, resultado y 3 recomendaciones', async () => {
      const page = await pageAt('/herramientas-gratis/ciberseguridad')
      await publicCopy(page)
      await screenshot(page, 'ciber-formulario-390')
      assert.equal(await page.locator('input[type=radio]:checked').count(), 0)
      for (let step = 0; step < 3; step++) {
        await noOverflow(page, `ciber paso ${step + 1}`)
        const fields = page.locator('fieldset.m17-question')
        assert.equal(await fields.count(), 5)
        for (let i = 0; i < 5; i++) await fields.nth(i).getByLabel('No lo sé', { exact: true }).check()
        if (step < 2) await next(page)
        else await page.getByRole('button', { name: 'Ver mis 3 recomendaciones' }).click()
      }
      await page.getByRole('heading', { name: 'Tu resultado está listo' }).waitFor()
      assert.equal(await page.locator('.m17-recommendations li').count(), 3)
      assert.match(await page.locator('main').innerText(), /Riesgo Crítico/)
      await noOverflow(page, 'ciber resultado 390')
      await publicCopy(page)
      await page.locator('#m17-cyber-result-title').scrollIntoViewIfNeeded()
      await screenshot(page, 'ciber-resultado-390')
      const pdf = await downloadPdf(page, 'ciber-390')
      assert.match(pdf, /Tres recomendaciones priorizadas/)
      assert.equal(await page.locator('#m17-contact-email').inputValue(), '')
      await page.close()
    })
    await t.test('diagnóstico: seis áreas, preguntas del sector, borrador y envío kind diagnostico', async () => {
      const page = await pageAt('/herramientas-gratis/diagnostico')
      await next(page); await next(page); await next(page)
      assert.equal(await page.locator('select[id^="m17-maturity"]').count(), 18)
      await noOverflow(page, 'madurez 390')
      await next(page)
      await page.locator('#m17-goal').fill('Reducir la dedicación a procesos repetitivos, sin datos personales')
      assert.ok(await page.locator('textarea[id^="m17-sector-"]').count() >= 4)
      await next(page)
      await page.getByLabel('Información pública', { exact: true }).check()
      const fields = page.locator('fieldset.m17-question')
      assert.equal(await fields.count(), 8)
      for (let i = 0; i < 8; i++) await fields.nth(i).locator('input[type=radio]').last().check()
      await noOverflow(page, 'datos y control 390')
      await page.getByRole('button', { name: 'Generar mi borrador sin enviar' }).click()
      await page.getByRole('heading', { name: 'Borrador preparado, sin enviar' }).waitFor()
      await noOverflow(page, 'diagnóstico resultado 390')
      await calculationDetails(page, 'diagnóstico 390')
      let payload: any
      await page.route('**/api/public/diagnosticos', async route => { payload = route.request().postDataJSON(); await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, repeated: false }) }) })
      await page.locator('#m17-contact-name').fill('Prueba sintética')
      await page.locator('#m17-contact-email').fill('sintetico@example.invalid')
      await page.locator('#m17-contact-company').fill('Empresa sintética')
      await page.locator('#m17-consent').check()
      await page.getByRole('button', { name: 'Solicitar diagnóstico con David', exact: true }).click()
      await page.getByRole('status').waitFor()
      assert.equal(payload.kind, 'diagnostico')
      assert.equal(payload.answers.maturity.length, 18)
      await page.close()
    })
    assert.deepEqual(failures, [], 'No debe haber errores de navegador ni peticiones a terceros')
    console.log(`M17 artefactos locales sintéticos a 390 px: ${ARTIFACTS}`)
  } finally {
    await browser?.close()
    if (server) await new Promise<void>(resolve => server.close(() => resolve()))
    if (directory) await rm(directory, { recursive: true, force: true })
  }
})
