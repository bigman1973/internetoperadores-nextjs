import assert from 'node:assert/strict'
import { Prisma } from '@prisma/client'
import { m10Read, assertM10StageConfiguration } from '../lib/m10/runtime'
import { parseCatalogoFilters } from '../lib/m10/catalogo'
import { readCatalogo, readCatalogoDetail, readCatalogoExport } from '../lib/m10/catalogo-reader'
import { buildCatalogoExcel } from '../lib/m10/catalogo-excel'
import { prepareCierreSnapshot } from '../lib/m10/cierre-sources'
import { renderCierrePdf } from '../lib/m10/cierre-pdf'

async function main() {
  assertM10StageConfiguration()
  const filters = parseCatalogoFilters(new URLSearchParams('mes=2026-11'))
  console.log('M10 RO: catálogo')
  const catalog = await m10Read(tx => readCatalogo(tx, filters))
  assert.equal(catalog.resumen.total, 334)
  assert.equal(catalog.resumen.activas, 239)
  console.log(JSON.stringify({ catalogo: catalog.resumen, scenario2027: !!catalog.escenario }))
  const sample = [...catalog.items].sort((a,b) => b.clientes - a.clientes)[0]
  for (const detalle of ['clientes','historial','facturacion'] as const) {
    console.log(`M10 RO: detalle ${detalle}`)
    const result = await m10Read(tx => readCatalogoDetail(tx, { ...filters, tarifaId: sample.id, detalle }))
    assert.equal(result.tarifa.id, sample.id)
    console.log(JSON.stringify({ detalle, total: result.total, pages: result.pages }))
  }
  console.log('M10 RO: exportación completa')
  const exported = await m10Read(tx => readCatalogoExport(tx, filters))
  assert.equal(exported.items.length, exported.total)
  assert.equal(new Set(exported.items.map(t => t.id)).size, exported.total)
  const excel = buildCatalogoExcel(exported, filters)
  assert.ok(excel.byteLength > 1000)
  console.log(JSON.stringify({ excelRows: exported.items.length, excelBytes: excel.byteLength }))
  const periods = await m10Read(tx => tx.$queryRaw<Array<{month:string}>>(Prisma.sql`SELECT DISTINCT month FROM rentabilidad_snapshots WHERE kind='PROYECCION' ORDER BY month DESC LIMIT 1`))
  for (const period of [...new Set(['2026-11', ...periods.map(p => p.month)])]) {
    console.log(`M10 RO: fuentes cierre ${period}`)
    const snapshot = await m10Read(tx => prepareCierreSnapshot(tx, period, new Date('2026-12-25T00:00:00Z')))
    assert.equal(snapshot.period, period)
    assert.equal(snapshot.state, 'BORRADOR')
    assert.equal(snapshot.preparedMail.enabled, false)
    const pdf = await renderCierrePdf({ id:'00000000-0000-4000-8000-000000000010', period, version:1, snapshotHash:'0'.repeat(64), snapshot, createdAt:snapshot.generatedAt, reviewed:null })
    assert.ok(pdf.byteLength > 1000)
    console.log(JSON.stringify({ period, clients: snapshot.clients.length, blocks: snapshot.blocks.length, collections: snapshot.collections.length, providers: snapshot.providers.length, payroll: snapshot.payroll, trafficLight: snapshot.trafficLight, issueCodes: snapshot.issues.map(i=>i.code), pdfBytes:pdf.byteLength }))
  }
  console.log('M10 STAGING READ ONLY PASS')
}
main().catch(error => {
  console.error('M10 STAGING READ ONLY FAIL', { name:error?.name, code:error?.code, databaseCode:error?.meta?.code, detail: typeof error?.meta?.message === 'string' ? error.meta.message.replace(/\s+/g,' ').slice(0,180) : undefined })
  process.exitCode=1
}).finally(async()=>{ const {prisma}=await import('../lib/prisma'); await prisma.$disconnect() })
