import assert from 'node:assert/strict'
import test from 'node:test'
import { assessConfirmingLiquidationEvidence, hashConfirmingLiquidationEvidence } from '../lib/finanzas/confirming-liquidation-core'
import { loadArchivedConfirmingLiquidation, type ArchivedConfirmingInventoryRecord, type ArchivedLiquidationManifest } from '../lib/finanzas/confirming-liquidation-loader'

const hash = 'a'.repeat(64)
function fixture() {
  const inventory: ArchivedConfirmingInventoryRecord[] = [{
    key: 'original-pdf', nombre: 'documento bancario.pdf', extension: 'pdf', sha256: hash, status: 'PARSED',
    parsed: { banco: 'CaixaBank', tipoDocumento: 'LIQUIDACION', sourceHash: hash, fechaLiquidacion: '04/11/2026',
      detalleFacturasPdfCompleto: true, totalRemesa: 100, totalIntereses: 1, totalComisiones: 0.2, totalIvaComision: 0.04,
      totalDeducir: 1.24, netoBancario: 98.76, cuadre: { estado: 'CUADRA' },
      lineas: [{ numFactura: 'SYN/001', importe: 100 }] },
  }]
  const manifest: ArchivedLiquidationManifest = { liquidacionKey: 'synthetic-pdf', confirmingId: 'synthetic-document', banco: 'CAIXABANK', cuentaDepositariaId: 'synthetic-account',
    documentoPrincipal: { inventarioKey: 'original-pdf', facturaRecibidaId: 'synthetic-document', archivoControladoId: 'controlled-original', oneDriveDriveId: 'drive', oneDriveItemId: 'item' },
    detalleFacturasXls: null, bindings: [{ facturaEmitidaId: 'synthetic-invoice', numeroFactura: 'SYN/001', confirmingLineaId: null, fechaEmisionRegistrada: '2026-10-01' }] }
  return { inventory, manifest }
}
test('Caixa autocontenido conserva una sola fuente PDF y acredita todo el nominal', () => {
  const result = loadArchivedConfirmingLiquidation(fixture())
  assert.equal(result.assessment.cuadroExacto, true)
  assert.equal(result.evidence.detalleFacturasEnPdf, true)
  assert.equal(result.evidence.documentos.length, 1)
  assert.equal(result.evidence.documentos[0].nombreOriginal, 'documento bancario.pdf')
  assert.equal(result.evidence.lineas[0].nominalCentimos, 10_000)
})
test('Resumen sin detalle completo sigue necesitando XLS; no basta un nombre o una suma', () => {
  const input = fixture()
  const parsed = { ...input.inventory[0].parsed, detalleFacturasPdfCompleto: undefined }
  assert.throws(() => loadArchivedConfirmingLiquidation({ ...input, inventory: [{ ...input.inventory[0], parsed }] }), /Caixa requiere detalle completo/)
})
test('No se aceptan PDF y XLS duplicando la procedencia del mismo detalle', () => {
  const input = fixture()
  assert.throws(() => loadArchivedConfirmingLiquidation({ ...input, manifest: { ...input.manifest, detalleFacturasXls: { ...input.manifest.documentoPrincipal, inventarioKey: 'otro' } } }), /no de ambos/)
})
test('Sin IVA explícito o con un céntimo de diferencia no se carga la liquidación', () => {
  for (const patch of [{ totalIvaComision: undefined }, { lineas: [{ numFactura: 'SYN/001', importe: 99.99 }] }]) {
    const input = fixture()
    assert.throws(() => loadArchivedConfirmingLiquidation({ ...input, inventory: [{ ...input.inventory[0], parsed: { ...input.inventory[0].parsed, ...patch } }] }))
  }
})
test('La procedencia PDF participa en la evidencia y no se puede cambiar por una declaración BBVA', () => {
  const evidence = loadArchivedConfirmingLiquidation(fixture()).evidence
  const noPdf = { ...evidence, detalleFacturasEnPdf: undefined }
  assert.notEqual(hashConfirmingLiquidationEvidence(noPdf), evidence.sourceHash)
  assert.equal(assessConfirmingLiquidationEvidence(noPdf).cuadroExacto, false)
  const wrongBank = { ...evidence, banco: 'BBVA' as const }
  const patched = { ...wrongBank, sourceHash: hashConfirmingLiquidationEvidence(wrongBank) }
  assert(assessConfirmingLiquidationEvidence(patched).bloqueos.includes('LIQUIDACION_FUENTE_DUPLICADA'))
})
