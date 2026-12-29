/* Regresión confirming DRAX: todos los importes, identidades y documentos son sintéticos.
 * Sin Prisma, DB, SQL, red, parser, importador ni confirmación de cobros.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildConfirmingLiquidationCandidates,
  type BuildConfirmingLiquidationCandidatesInput,
  type ConfirmingLiquidationCandidate,
} from '../lib/finanzas/confirming-liquidation-candidate-core'
import {
  hashConfirmingLiquidationEvidence,
  type ConfirmingLiquidationEvidence,
} from '../lib/finanzas/confirming-liquidation-core'
import {
  proposeM8Collections,
  type M8DocumentedGroup,
  type M8Invoice,
  type M8Movement,
} from '../lib/finanzas/easy-collections-matching'
import { calculateBankInvoicing } from '../lib/finanzas/bank-invoicing-core'

const IDS = ['invoice-drax-synthetic-a', 'invoice-drax-synthetic-b']
const NOMINALS = [6_000, 4_000]
const INTERESTS = [60, 40]
const COMMISSIONS = [12, 8]
const total = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0)

function evidence(changes: Partial<ConfirmingLiquidationEvidence> = {}): ConfirmingLiquidationEvidence {
  const draft: Omit<ConfirmingLiquidationEvidence, 'sourceHash'> = {
    id: 'liquidation-drax-synthetic', confirmingId: 'document-drax-synthetic', banco: 'BBVA',
    tipoDocumento: 'LIQUIDACION', estadoDocumental: 'CUADRA', fechaLiquidacion: '2026-11-15',
    cuentaDepositariaId: 'account-depositary-synthetic',
    documentos: [{
      id: 'pdf-drax-synthetic', rol: 'LIQUIDACION_PDF', facturaRecibidaId: 'document-drax-synthetic',
      hashBinario: 'a'.repeat(64), procedencia: 'ARCHIVO_DESCARGADO_CONTROLADO',
      archivoControladoId: 'controlled-drax-synthetic', oneDriveDriveId: 'drive-synthetic',
      oneDriveItemId: 'item-synthetic', nombreOriginal: 'liquidacion-sintetica.pdf',
    }],
    nominalCentimos: total(NOMINALS), interesesCentimos: total(INTERESTS),
    comisionCentimos: total(COMMISSIONS), ivaComisionCentimos: 4,
    deduccionTotalCentimos: total(INTERESTS) + total(COMMISSIONS) + 4,
    netoBancarioCentimos: total(NOMINALS) - total(INTERESTS) - total(COMMISSIONS) - 4,
    lineas: IDS.map((id, index) => ({
      id: `line-synthetic-${index}`, confirmingLineaId: null, facturaEmitidaId: id,
      numeroFactura: `DRAX26/SYN-${index}`, nominalCentimos: NOMINALS[index], fechaEmision: '2026-10-01',
      fechaEmisionProcedencia: 'FACTURA_EMITIDA_REGISTRADA', fechaLineaDocumental: '2026-10-02',
      fechaVencimiento: '2026-11-15', interesesExplicitosCentimos: INTERESTS[index],
      comisionExplicitaCentimos: COMMISSIONS[index],
    })),
    ...changes,
  }
  return { ...draft, sourceHash: hashConfirmingLiquidationEvidence(draft) }
}

function input(source = evidence()): BuildConfirmingLiquidationCandidatesInput {
  return {
    liquidaciones: [source],
    facturasEmitidas: source.lineas.map(line => ({ id: line.facturaEmitidaId, numFactura: line.numeroFactura,
      fecha: line.fechaEmision, totalCentimos: line.nominalCentimos })),
    documentosB4: source.lineas.map(line => ({ id: `wrapper-${line.facturaEmitidaId}`,
      facturaEmitidaId: line.facturaEmitidaId, activo: true, objetivoCentimos: line.nominalCentimos, asignadoCentimos: 0 })),
    movimientos: [{ id: 'credit-drax-synthetic', fecha: '2026-11-16', cuentaId: source.cuentaDepositariaId,
      importeCentimos: source.netoBancarioCentimos!, estadoB4: 'SIN_DOCUMENTO' }],
  }
}

/** Misma forma que consume M8: identidad/nominal documental y diferencias B4 explícitas. */
function group(candidate: ConfirmingLiquidationCandidate, source: ConfirmingLiquidationEvidence): M8DocumentedGroup {
  return {
    movimientoId: candidate.movimientoId, tipo: 'CONFIRMING_DRAXTON', evidenciaId: `C11:${candidate.sourceHash}`,
    validado: candidate.estado === 'LISTO_PARA_CONFIRMACION_B4',
    facturas: source.lineas.map(line => ({ facturaId: line.facturaEmitidaId, importeCentimos: line.nominalCentimos! })),
    diferencias: candidate.lineasB4.flatMap((line, index) => line.tipo === 'DIFERENCIA'
      ? [{ motivo: line.motivoDiferencia, importeCentimos: line.importeCentimos, evidenciaId: `C11:${candidate.sourceHash}:${index}` }]
      : []),
  }
}

function invoices(source = evidence()): M8Invoice[] {
  return source.lineas.map((line, index) => ({ id: line.facturaEmitidaId, numero: line.numeroFactura,
    cliente: `Draxton Sociedad Sintética ${index} SL`, fecha: line.fechaEmision, vencimiento: line.fechaVencimiento,
    objetivoCentimos: line.nominalCentimos, asignadoCentimos: 0, stale: false }))
}

function movement(source = evidence(), changes: Partial<M8Movement> = {}): M8Movement {
  return { id: 'credit-drax-synthetic', fecha: '2026-11-16', concepto: 'TRANSFERENCIA RECIBIDA',
    tercero: null, referencia: null, infoAdicional: null, importeCentimos: source.netoBancarioCentimos!,
    utilizado: false, version: 1, ...changes }
}

function proposals(source: ConfirmingLiquidationEvidence, candidates: readonly ConfirmingLiquidationCandidate[],
  banks: readonly M8Movement[] = [movement(source)], facts = invoices(source), truncated = false) {
  return proposeM8Collections({ facturaId: IDS[0], facturas: facts, movimientos: banks,
    grupos: candidates.map(candidate => group(candidate, source)), lecturasTruncadas: truncated })
}

test('DRAX agrupado C11→M8 admite abono genérico sin referencias ni tercero sólo con liquidación exacta', () => {
  const source = evidence(), data = input(source), before = JSON.stringify(data)
  const candidates = buildConfirmingLiquidationCandidates(data).candidates
  const candidate = candidates[0]
  assert.equal(candidate.estado, 'LISTO_PARA_CONFIRMACION_B4')
  assert.equal(candidate.lineasB4.filter(line => line.tipo === 'DOCUMENTO').length, IDS.length)
  const result = proposals(source, candidates)[0]
  assert.equal(result.metodo, 'CONFIRMING_DRAXTON')
  assert.equal(result.confianza, 'ALTA')
  assert.equal(result.totalFacturasCentimos, total(NOMINALS))
  assert.equal(result.residualCentimos, 0)
  assert.equal(result.cierreExacto, true)
  assert.deepEqual(result.facturaIds, IDS)
  assert.deepEqual(result.diferencias.map(line => [line.motivo, line.importeCentimos]), [
    ['INTERESES', -total(INTERESTS)], ['COMISION', -total(COMMISSIONS)], ['IVA_COMISION', -4],
  ])
  assert.equal(result.requiereConfirmacionHumana, true)
  assert.equal(result.noEscrituras, true)
  assert.deepEqual(result.facturasAMarcarCobradas, [])
  assert.equal(JSON.stringify(data), before)
})

test('DRAX genérico sin liquidación no se reconoce por suma, banco ni importe solo', () => {
  const source = evidence()
  assert.deepEqual(proposals(source, []), [])
  const [result] = proposals(source, [], [movement(source, { concepto: 'CONFIRMING DRAX26/SYN-0 DRAX26/SYN-1' })])
  assert.equal(result.confianza, 'BAJA')
  assert.equal(result.cierreExacto, false)
  assert.deepEqual(result.diferencias, [])
  assert.ok(result.razones.includes('REMESA_CONFIRMING_REQUIERE_FUENTE_DOCUMENTAL_EXISTENTE'))
})

test('DRAX con comisión documental ausente queda pendiente; el residuo no rellena comisión', () => {
  const source = evidence({ comisionCentimos: null })
  const candidates = buildConfirmingLiquidationCandidates(input(source)).candidates
  assert.ok(candidates[0].bloqueos.includes('LIQUIDACION_COMISION_AUSENTE'))
  assert.deepEqual(candidates[0].lineasB4, [])
  const [result] = proposals(source, candidates)
  assert.equal(result.confianza, 'BAJA')
  assert.equal(result.cierreExacto, false)
  assert.deepEqual(result.diferencias, [])
})

test('DRAX no acepta aviso de cesión como liquidación ni comisión sin su fuente PDF', () => {
  for (const source of [evidence({ tipoDocumento: 'AVISO_CESION' }), evidence({ documentos: [] })]) {
    const candidates = buildConfirmingLiquidationCandidates(input(source)).candidates
    assert.equal(candidates[0].estado, 'REQUIERE_REVISION_DOCUMENTAL')
    assert.deepEqual(candidates[0].lineasB4, [])
    assert.equal(proposals(source, candidates)[0].confianza, 'BAJA')
  }
})

test('DRAX diferencia de un céntimo no crea ajuste, comisión ni cierre exacto', () => {
  const source = evidence(), data = input(source)
  const bank = movement(source, { importeCentimos: source.netoBancarioCentimos! + 1 })
  const candidates = buildConfirmingLiquidationCandidates({ ...data,
    movimientos: [{ ...data.movimientos[0], importeCentimos: bank.importeCentimos }] }).candidates
  assert.ok(candidates[0].bloqueos.includes('LIQUIDACION_MOVIMIENTO_NETO_NO_COINCIDE'))
  assert.deepEqual(candidates[0].lineasB4, [])
  const [result] = proposals(source, candidates, [bank])
  assert.equal(result.confianza, 'BAJA')
  assert.equal(result.cierreExacto, false)
  assert.deepEqual(result.diferencias, [])
})

test('DRAX dos liquidaciones exactas mantienen ambigüedad fail-closed en C11 y M8', () => {
  const source = evidence(), second = evidence({ id: 'second-liquidation-synthetic' })
  const candidates = buildConfirmingLiquidationCandidates({ ...input(source), liquidaciones: [source, second] }).candidates
  assert.equal(candidates.length, 2)
  assert.ok(candidates.every(candidate => candidate.estado === 'REQUIERE_REVISION_AMBIGUEDAD' && !candidate.lineasB4.length))
  const [result] = proposals(source, candidates)
  assert.equal(result.confianza, 'BAJA')
  assert.equal(result.cierreExacto, false)
})

test('DRAX dos ingresos exactos no se eligen por orden, fecha o número de factura', () => {
  const source = evidence(), data = input(source)
  const candidates = buildConfirmingLiquidationCandidates({ ...data,
    movimientos: [data.movimientos[0], { ...data.movimientos[0], id: 'second-credit-synthetic' }] }).candidates
  assert.ok(candidates.every(candidate => candidate.estado === 'REQUIERE_REVISION_AMBIGUEDAD'))
  const results = proposals(source, candidates, [movement(source), movement(source, { id: 'second-credit-synthetic' })])
  assert.equal(results.length, 2)
  assert.ok(results.every(result => result.confianza === 'BAJA' && !result.cierreExacto))
})

test('DRAX cuenta diferente, FI ausente y capacidad consumida nunca generan líneas confirmables', () => {
  const source = evidence(), data = input(source)
  for (const changed of [
    { ...data, movimientos: [{ ...data.movimientos[0], cuentaId: 'different-depositary-synthetic' }] },
    { ...data, facturasEmitidas: data.facturasEmitidas.slice(1) },
    { ...data, documentosB4: data.documentosB4.map((wrapper, index) => ({ ...wrapper, asignadoCentimos: index === 0 ? 1 : 0 })) },
    { ...data, movimientos: [{ ...data.movimientos[0], estadoB4: 'JUSTIFICADO' as const }] },
  ]) {
    const candidates = buildConfirmingLiquidationCandidates(changed).candidates
    assert.equal(candidates[0].estado, 'REQUIERE_REVISION_DOCUMENTAL')
    assert.deepEqual(candidates[0].lineasB4, [])
    assert.equal(proposals(source, candidates)[0].confianza, 'BAJA')
  }
})

test('DRAX M8 preserva emisión de todas las FI; vencimiento no salva factura posterior al banco', () => {
  const source = evidence(), candidates = buildConfirmingLiquidationCandidates(input(source)).candidates
  const facts = invoices(source).map((invoice, index) => index === 1 ? { ...invoice, fecha: '2026-11-17' } : invoice)
  const [result] = proposals(source, candidates, [movement(source)], facts)
  assert.equal(result.confianza, 'BAJA')
  assert.equal(result.cierreExacto, false)
  assert.ok(result.razones.includes('FECHA_O_CAPACIDAD_NO_VERIFICABLE'))
  assert.equal(facts[1].fecha, '2026-11-17')
})

test('DRAX lectura truncada no acredita confianza alta aunque cierre matemáticamente', () => {
  const source = evidence(), candidates = buildConfirmingLiquidationCandidates(input(source)).candidates
  const [result] = proposals(source, candidates, [movement(source)], invoices(source), true)
  assert.equal(result.confianza, 'BAJA')
  assert.ok(result.razones.includes('LECTURA_TRUNCADA_NO_PRUEBA_UNICIDAD'))
})

test('DRAX propuesta C11/M8 no hace que B7 muestre las facturas como cobradas', () => {
  const source = evidence(), candidates = buildConfirmingLiquidationCandidates(input(source)).candidates
  assert.equal(proposals(source, candidates)[0].confianza, 'ALTA')
  const rows = calculateBankInvoicing({ invoices: invoices(source).map((invoice, index) => ({
    id: invoice.id, sourceTotalText: `${NOMINALS[index] / 100}.00`, b2Economic: true,
    numFactura: invoice.numero, cliente: invoice.cliente, fechaISO: invoice.fecha,
  })) }).invoices
  assert.deepEqual(rows.map(row => row.paymentState), ['PENDIENTE_COBRO', 'PENDIENTE_COBRO'])
  assert.deepEqual(rows.map(row => row.paidDocumentaryCents), [0, 0])
  assert.deepEqual(rows.map(row => row.remainingCents), NOMINALS)
})
