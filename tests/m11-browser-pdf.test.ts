import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import test from 'node:test'
import { PDFDocument } from 'pdf-lib'

/**
 * Real browser renderer, not HTML print and not pdf-parse (which accepts off-page text).
 * Install only outside the repository:
 * npm install --prefix /tmp/m11-browser-qa --ignore-scripts esbuild puppeteer-core
 * M11_BROWSER_QA_PATH=/tmp/m11-browser-qa pnpm exec tsx --test tests/m11-browser-pdf.test.ts
 * Needs Chromium and pdftotext. Without the explicit path this browser suite SKIPs.
 */
const qaPath = process.env.M11_BROWSER_QA_PATH
if (qaPath && !isAbsolute(qaPath)) throw new Error('M11_BROWSER_QA_PATH debe ser una ruta absoluta al directorio QA externo.')
const repo = resolve(new URL('..', import.meta.url).pathname)

function assertVisibleFooters(buffer: Buffer, filename: string, confidential: boolean, minimumPages: number) {
  return PDFDocument.load(buffer).then(parsed => {
    const count = parsed.getPageCount()
    assert.ok(count >= minimumPages, `PDF multipágina: ${count}`)
    const text = execFileSync('pdftotext', ['-layout', filename, '-'], { encoding: 'utf8' })
    const pages = text.split('\f').filter(page => page.trim())
    assert.equal(pages.length, count)
    const bbox = execFileSync('pdftotext', ['-bbox', filename, '-'], { encoding: 'utf8' })
    const boxes = [...bbox.matchAll(/<page\b[^>]*>([\s\S]*?)<\/page>/g)].map(match => match[1])
    assert.equal(boxes.length, count)
    for (const [index, page] of pages.entries()) {
      assert.match(page, new RegExp(`Página ${index + 1} de ${count}`))
      if (confidential) assert.match(page, /Confidencial · uso interno/)
      else assert.doesNotMatch(page, /Confidencial/)
      const words = [...boxes[index].matchAll(/<word xMin="([\d.-]+)" yMin="([\d.-]+)" xMax="([\d.-]+)" yMax="([\d.-]+)">([^<]*)<\/word>/g)]
      const footerWords = words.filter(word => word[5] === 'Página' || word[5] === (confidential ? 'Confidencial' : 'Internet'))
      // Coordinates prove that the footer is painted inside A4, not just present in a stream.
      assert.equal(footerWords.length, 2)
      for (const word of footerWords) {
        assert.ok(Number(word[1]) >= 30 && Number(word[3]) <= 565)
        assert.ok(Number(word[2]) >= 760 && Number(word[4]) <= parsed.getPage(index).getHeight() - 20)
      }
      assert.ok(Math.abs(Number(footerWords[0][2]) - Number(footerWords[1][2])) < 3)
      const dimensions = parsed.getPage(index)
      assert.ok(Math.abs(dimensions.getWidth() - 595.28) < 1)
      assert.ok(Math.abs(dimensions.getHeight() - 841.89) < 1)
    }
    return { text, count }
  })
}

test('PDF real de Chromium: pie visible y paginación en informes internos, cliente y grupos', { skip: !qaPath }, async t => {
  const qaRequire = createRequire(join(qaPath!, 'package.json'))
  const esbuild = qaRequire('esbuild')
  const puppeteer = qaRequire('puppeteer-core')
  const workspace = await mkdtemp(join(tmpdir(), 'm11-browser-pdf-'))
  t.after(() => rm(workspace, { recursive: true, force: true }))
  const source = join(workspace, 'fixture.tsx')
  const bundle = join(workspace, 'fixture.js')
  const logo = `data:image/png;base64,${(await readFile(join(repo, 'public/images/logo-internetoperadores.png'))).toString('base64')}`
  await writeFile(source, `
    import React from 'react'
    import { pdf } from '@react-pdf/renderer'
    import { ReportPdfDocument } from ${JSON.stringify(join(repo, 'lib/m11/report-pdf'))}
    import { buildSafeReport } from ${JSON.stringify(join(repo, 'lib/m11/report-model'))}
    window.m11RenderPdf = async mode => {
      const base = { title:'Informe sintético', generatedAt:'2026-12-25T00:30:20Z', printedBy:'Usuario sintético local', filters:['Mes: 2026-12'], audience:'internal', allowClientVersion:false, sections:[], tables:[] }
      if(mode==='long') base.tables = [{title:'Detalle de actividad', columns:[{key:'cliente',label:'Cliente',sensitivity:'internal'},{key:'importe',label:'Importe',sensitivity:'internal'}], rows:Array.from({length:100},(_,i)=>({cliente:'Registro '+(i+1),importe:i+1}))}]
      if(mode==='group') {
        base.title='Grupo Picber · QA · 2026-12'
        base.sections=[{title:'Alcance interno',text:['Informe de grupo para uso interno. Importes en EUR.'],sensitivity:'internal'}]
        base.tables=[{title:'Resumen por empresa y total',columns:Array.from({length:9},(_,i)=>({key:'c'+i,label:['Empresa','Facturas del mes','Facturado neto sin IVA','Facturado total con IVA','Cobrado con IVA','Deuda acumulada con IVA','Contratos activos','Margen sin IVA','Estado del margen'][i],sensitivity:'internal'})),rows:Array.from({length:3},(_,i)=>Object.fromEntries(Array.from({length:9},(_,c)=>['c'+c,c===0?'Empresa sintética '+i:c===8?'Provisional':i+c])))},...['Empresas del grupo','Avisos','Contratos y servicios'].map(title=>({title,columns:[{key:'empresa',label:'Empresa',sensitivity:'internal'},{key:'detalle',label:'Detalle',sensitivity:'internal'}],rows:[{empresa:'Empresa sintética',detalle:'Solo datos de prueba'}]}))]
      }
      if(mode==='client') {
        base.audience='client';base.allowClientVersion=true
        base.sections=[{title:'Servicio',text:['Servicio comercial activo'],sensitivity:'public'},{title:'Notas internas',text:['NOTA_PRIVADA_SENTINEL'],sensitivity:'internal'}]
        base.tables=[{title:'Contratos',columns:[{key:'cliente',label:'Cliente',sensitivity:'public'},{key:'precio',label:'Precio',sensitivity:'public'},{key:'margen',label:'Margen',sensitivity:'internal'},{key:'sueldo',label:'Sueldo',sensitivity:'payroll'}],rows:[{cliente:'Cliente sintético',precio:150,margen:54321,sueldo:65432}]}]
      }
      const report=buildSafeReport(base,{canRead:true,canExport:true,canReadPayroll:false})
      const blob=await pdf(ReportPdfDocument({document:report,logoUrl:${JSON.stringify(logo)}})).toBlob()
      return await new Promise(resolve=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.readAsDataURL(blob)})
    }
  `)
  await esbuild.build({ entryPoints: [source], outfile: bundle, bundle: true, format: 'iife', platform: 'browser', jsx: 'automatic', nodePaths: [join(repo, 'node_modules')], define: { 'process.env.NODE_ENV': '"production"' } })
  const browser = await puppeteer.launch({ executablePath: process.env.M11_CHROMIUM_PATH || '/usr/bin/chromium', headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  const errors: string[] = []
  page.on('pageerror', (error: Error) => errors.push(error.message))
  await page.addScriptTag({ path: bundle })
  for (const [mode, confidential, minimum] of [['long', true, 3], ['group', true, 5], ['client', false, 2]] as const) {
    await t.test(mode, async () => {
      // The same pdf().toBlob() browser path used by the toolbar; no synthetic HTML print.
      const base64 = await page.evaluate((value: string) => (window as unknown as { m11RenderPdf: (mode: string) => Promise<string> }).m11RenderPdf(value), mode)
      const buffer = Buffer.from(base64, 'base64')
      const filename = join(workspace, `${mode}.pdf`)
      await writeFile(filename, buffer)
      const { text, count } = await assertVisibleFooters(buffer, filename, confidential, minimum)
      if (mode === 'long') {
        assert.match(text, /Registro 100/)
        assert.equal((text.match(/Registro \d+/g) || []).length, 100)
      }
      if (mode === 'group') {
        assert.equal(count, 5)
        for (const section of ['Alcance interno', 'Resumen por empresa y total', 'Empresas del grupo', 'Avisos', 'Contratos y servicios']) assert.ok(text.includes(section))
      }
      if (mode === 'client') {
        assert.match(text, /Cliente sintético/)
        assert.doesNotMatch(text, /Confidencial|NOTA_PRIVADA_SENTINEL|Margen|Sueldo|54321|65432/)
      }
      assert.deepEqual(errors, [])
    })
  }
})
