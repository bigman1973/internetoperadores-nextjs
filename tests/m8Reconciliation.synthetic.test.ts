import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import {
  m8DifferencesProved, m8ExplicitBankDifferences, proposeM8Collections,
  type M8DocumentedGroup, type M8Invoice, type M8Movement,
} from '../lib/finanzas/easy-collections-matching'
import {
  assertEasyCollectionBlockSelection, easyCollectionSelection, parseEasyCollectionsCommand,
} from '../lib/finanzas/easy-collections-core'

const id = '11111111-1111-4111-8111-111111111111'
const other = '22222222-2222-4222-8222-222222222222'
const invoice: M8Invoice = { id, numero: 'FAC-26/42', cliente: 'Cliente Exacto SL', fecha: '2026-10-01', vencimiento: '2026-11-15', objetivoCentimos: 10000, asignadoCentimos: 0, stale: false }
const movement: M8Movement = { id: 'mov-m8', fecha: '2026-11-15', concepto: 'Transferencia FAC-26/42', tercero: 'Cliente Exacto SL', importeCentimos: 10000, utilizado: false, version: 7 }
const propose = (bank: Partial<M8Movement> = {}, invoices: readonly M8Invoice[] = [invoice], groups: readonly M8DocumentedGroup[] = [], truncated = false) => proposeM8Collections({ facturaId: id, facturas: invoices, movimientos: [{ ...movement, ...bank }], grupos: groups, lecturasTruncadas: truncated })

test('M8 exacto en céntimos y pago posterior: alta sigue siendo sólo propuesta', () => {
  const input = { facturaId: id, facturas: [invoice], movimientos: [movement] }
  const before = JSON.stringify(input)
  const result = proposeM8Collections(input)[0]
  assert.equal(result.confianza, 'ALTA')
  assert.equal(result.residualCentimos, 0)
  assert.equal(result.cierreExacto, true)
  assert.equal(result.version, 7)
  assert.equal(result.vencimientoCoincide, true)
  assert.equal(result.requiereConfirmacionHumana, true)
  assert.equal(result.noEscrituras, true)
  assert.deepEqual(result.facturasAMarcarCobradas, [])
  assert.equal(JSON.stringify(input), before)
})
test('el vencimiento es sólo pista y nunca permite banco anterior a emisión', () => {
  assert.deepEqual(propose({ fecha: '2026-09-30' }), [])
  assert.equal(propose({ fecha: '2026-10-02' })[0].confianza, 'ALTA')
  assert.equal(propose({ fecha: '2026-10-02' })[0].vencimientoCoincide, false)
  assert.deepEqual(propose({ fecha: '2026-02-30' }), [])
})
test('nombre completo con importe exacto sin número conserva confianza media', () => {
  const result = propose({ concepto: 'Transferencia recibida de Cliente Exacto SL' })[0]
  assert.equal(result.confianza, 'MEDIA')
  assert.equal(result.metodo, 'CLIENTE')
  assert.equal(result.cierreExacto, true)
  assert.deepEqual(propose({ concepto: 'Transferencia recibida', tercero: null }), [])
})
test('el literal no se confunde con prefijo ni elimina signos; sólo importe no es pista', () => {
  assert.deepEqual(propose({ concepto: 'XFAC-26/42Z', tercero: null }), [])
  assert.deepEqual(propose({ concepto: 'FAC2642', tercero: null }), [])
  assert.equal(propose({ tercero: null })[0].confianza, 'MEDIA')
  const numeric = { ...invoice, numero: '12345' }
  assert.deepEqual(propose({ concepto: '12345', tercero: null }, [numeric]), [])
})
test('tolerancia de ±1 y ±2 céntimos sólo informativa: no comisión ni cierre', () => {
  for (const delta of [-2, -1, 1, 2]) {
    const result = propose({ importeCentimos: 10000 + delta })[0]
    assert.equal(result.confianza, 'MEDIA')
    assert.equal(result.residualCentimos, delta)
    assert.equal(result.cierreExacto, false)
    assert.deepEqual(result.diferencias, [])
    assert.ok(result.razones.includes('TOLERANCIA_SOLO_INFORMATIVA'))
  }
  assert.equal(propose({ importeCentimos: 10003 })[0].confianza, 'BAJA')
})
test('comisión conocida literal con signo permite alta sólo si cierra', () => {
  const result = propose({ concepto: 'FAC-26/42 COMISIÓN -1,00', importeCentimos: 9900 })[0]
  assert.equal(result.confianza, 'ALTA')
  assert.equal(result.residualCentimos, 0)
  assert.equal(result.diferencias[0].importeCentimos, -100)
  assert.match(result.diferencias[0].evidenciaId, /BANCO:mov-m8:COMISION:COMISIÓN -1,00/)
  assert.equal(propose({ concepto: 'FAC-26/42 comisión', importeCentimos: 9900 })[0].confianza, 'BAJA')
})
test('parser de deducciones no inventa signo, residuo, decimales ni desambigua etiquetas', () => {
  for (const text of ['COMISION 1,00', 'COMISION -1,001', 'COMISION -1.234,00', 'COMISION -1 COMISION -1', 'INTERESES sin importe', 'COMISION -0,00']) assert.deepEqual(m8ExplicitBankDifferences('m', text), [], text)
  const proof = m8ExplicitBankDifferences('m', 'INTERESES -1,20; COMISION -0.25; IVA COMISION -0,05')
  assert.deepEqual(proof.map(value => [value.motivo, value.importeCentimos]), [['IVA_COMISION', -5], ['COMISION', -25], ['INTERESES', -120]])
  assert.equal(m8DifferencesProved([{ motivoDiferencia: 'COMISION', importeCentimos: -100 }], []), false)
  assert.equal(m8DifferencesProved([{ motivoDiferencia: 'COMISION', importeCentimos: -100 }], m8ExplicitBankDifferences('m', 'COMISION -1')), true)
  assert.equal(m8DifferencesProved([{ motivoDiferencia: 'COMISION', importeCentimos: -99 }], m8ExplicitBankDifferences('m', 'COMISION -1')), false)
})
test('no propone movimientos reutilizados, importes fraccionarios, versiones inválidas', () => {
  assert.deepEqual(propose({ utilizado: true }), [])
  assert.deepEqual(propose({ importeCentimos: 10000.1 }), [])
  assert.deepEqual(propose({ version: 0 }), [])
  assert.deepEqual(propose({ importeCentimos: -10000 }), [])
})
test('capacidad B4 parcial se usa sin importe cobrado legado y no se sobreasigna', () => {
  const partial = { ...invoice, asignadoCentimos: 4000 }
  assert.equal(propose({ importeCentimos: 6000 }, [partial])[0].confianza, 'ALTA')
  assert.equal(propose({ importeCentimos: 10000 }, [partial])[0].confianza, 'BAJA')
  assert.deepEqual(propose({}, [{ ...invoice, asignadoCentimos: 10000 }]), [])
  assert.deepEqual(propose({}, [{ ...invoice, stale: true }]), [])
})
test('dos facturas con el mismo literal no se desempatan por el importe', () => {
  const duplicate = { ...invoice, id: other, objetivoCentimos: 5000 }
  const result = propose({}, [invoice, duplicate])[0]
  assert.equal(result.confianza, 'BAJA')
  assert.equal(result.cierreExacto, false)
  assert.ok(result.razones.includes('REFERENCIA_O_FACTURA_AMBIGUA'))
})
test('grupo de transferencias con ambos números cierra exactamente sin subset sum inventado', () => {
  const first = { ...invoice, objetivoCentimos: 6000 }
  const second = { ...invoice, id: other, numero: 'FAC-26/43', objetivoCentimos: 4000 }
  const result = propose({ concepto: 'FAC-26/42 y FAC-26/43' }, [first, second])[0]
  assert.equal(result.confianza, 'ALTA')
  assert.deepEqual(result.facturaIds, [id, other])
  assert.equal(result.totalFacturasCentimos, 10000)
  assert.equal(propose({ concepto: 'Transferencia Cliente Exacto SL' }, [first, second])[0].confianza, 'BAJA')
})
test('remesa agrupada usa sólo composición existente validada con capacidad y fechas', () => {
  const first = { ...invoice, objetivoCentimos: 6000 }
  const second = { ...invoice, id: other, numero: 'FAC-26/43', objetivoCentimos: 4000 }
  const group: M8DocumentedGroup = { movimientoId: 'mov-m8', tipo: 'REMESA', evidenciaId: 'REMESA:fuente-sellada', validado: true, facturas: [{ facturaId: id, importeCentimos: 6000 }, { facturaId: other, importeCentimos: 4000 }], diferencias: [] }
  const result = propose({ concepto: 'ABONO SEPA', tercero: null }, [first, second], [group])[0]
  assert.equal(result.confianza, 'ALTA')
  assert.equal(result.metodo, 'REMESA')
  assert.equal(propose({ concepto: 'ABONO SEPA FAC-26/42' }, [first, second])[0].confianza, 'BAJA')
  assert.equal(propose({ concepto: 'ABONO SEPA', tercero: null }, [first, { ...second, fecha: '2026-12-01' }], [group])[0].confianza, 'BAJA')
  assert.equal(propose({ concepto: 'ABONO SEPA', tercero: null }, [first, second], [{ ...group, validado: false }])[0].confianza, 'BAJA')
})
test('un grupo documental ajeno no falla ni habilita alta por una referencia alternativa', () => {
  const group: M8DocumentedGroup = { movimientoId: 'mov-m8', tipo: 'REMESA', evidenciaId: 'REMESA:otro-grupo', validado: true,
    facturas: [{ facturaId: other, importeCentimos: 10000 }], diferencias: [] }
  const result = propose({}, [invoice, { ...invoice, id: other, numero: 'FAC-26/43' }], [group])[0]
  assert.equal(result.confianza, 'BAJA')
  assert.equal(result.cierreExacto, false)
})
test('confirming Draxton sólo alta con fuente validada y deducciones explícitas exactas', () => {
  const group: M8DocumentedGroup = { movimientoId: 'mov-m8', tipo: 'CONFIRMING_DRAXTON', evidenciaId: 'C11:sourceHash', validado: true, facturas: [{ facturaId: id, importeCentimos: 10000 }], diferencias: [{ motivo: 'COMISION', importeCentimos: -100, evidenciaId: 'C11:comision-literal' }] }
  const result = propose({ concepto: 'Confirming Draxton', tercero: null, importeCentimos: 9900 }, [invoice], [group])[0]
  assert.equal(result.confianza, 'ALTA')
  assert.equal(result.metodo, 'CONFIRMING_DRAXTON')
  assert.equal(propose({ concepto: 'Confirming FAC-26/42', importeCentimos: 9900 })[0].confianza, 'BAJA')
  assert.equal(propose({ concepto: 'Confirming Draxton', tercero: null, importeCentimos: 9900 }, [invoice], [{ ...group, diferencias: [] }])[0].confianza, 'BAJA')
})
test('varios cobros exactos reclamando la misma FI no dan alta ni asignación automática', () => {
  const results = proposeM8Collections({ facturaId: id, facturas: [invoice], movimientos: [movement, { ...movement, id: 'otro-cobro' }] })
  assert.equal(results.length, 2)
  assert.ok(results.every(value => value.confianza === 'MEDIA' && value.razones.includes('VARIOS_MOVIMIENTOS_RECLAMAN_LA_FACTURA')))
})
test('consulta truncada nunca da confianza alta aunque el primer importe cierre', () => {
  const result = propose({}, [invoice], [], true)[0]
  assert.equal(result.confianza, 'BAJA')
  assert.ok(result.razones.includes('LECTURA_TRUNCADA_NO_PRUEBA_UNICIDAD'))
})
const exactFacts = { importeMovimientoCentimos: 10000, metodo: 'REF_FACTURA' as const, nivel: 'EXACTA' as const, estadoPropuesto: 'JUSTIFICADO' as const, movimientoParId: null, parValido: false }
test('servidor bloquea diferencia sin prueba incluso una sola propuesta EXACTA', () => {
  assert.equal(easyCollectionSelection({ ...exactFacts, evidenciaCompleta: false }).seleccionable, false)
  assert.throws(() => assertEasyCollectionBlockSelection([{ ...exactFacts, evidenciaCompleta: false }]), /evidencia explícita/)
  assert.doesNotThrow(() => assertEasyCollectionBlockSelection([exactFacts, { ...exactFacts, evidenciaCompleta: true }]))
  assert.throws(() => assertEasyCollectionBlockSelection([exactFacts, { ...exactFacts, nivel: 'REVISAR' }]), /una en una/)
})
test('confirmación exige clic explícito y cuerpo cerrado: sin afirmar que un GET aplica', () => {
  const command = { action: 'confirmar_bloque', confirmacion: false, idempotencyKey: id, previewToken: 'a.b', items: [{ propuestaId: id, movimientoId: 'mov-m8', fingerprint: 'a'.repeat(64) }] }
  assert.throws(() => parseEasyCollectionsCommand(command), /Confirma/)
  assert.throws(() => parseEasyCollectionsCommand({ ...command, confirmacion: true, confianza: 'ALTA' }), /campos no admitidos/)
})
test('integración fuente: GET autenticado y read-only, UI sólo lee y navega; servidor revalida', () => {
  const route = readFileSync('app/api/admin/finanzas/conciliacion-propuestas/route.ts', 'utf8')
  const db = readFileSync('lib/finanzas/reconciliation-proposals-db.ts', 'utf8').split('/** M8:')[1]
  const ui = readFileSync('components/finanzas/easy/PendingCollectionProposals.tsx', 'utf8')
  const page = readFileSync('app/admin/finanzas/cobros-pendientes/page.tsx', 'utf8')
  const server = readFileSync('lib/finanzas/easy-collections-db.ts', 'utf8')
  assert.match(route, /requireB4FinanceAccess\('lectura'/)
  assert.match(route, /readPropuestasFacturaM8\(facturaEmitidaId\)/)
  assert.match(db, /SET TRANSACTION READ ONLY/)
  assert.match(db, /proposeM8Collections\(/)
  assert.match(db, /readConciliarConfirmingCandidates/)
  assert.match(db, /remittanceSealForProposal/)
  assert.doesNotMatch(db, /\.create\(|\.update\(|INSERT INTO|UPDATE |DELETE FROM|confirmarB4Tx/)
  assert.match(db, /m\.duplicado_de_id IS NULL/)
  assert.match(db, /NOT EXISTS \(SELECT 1 FROM vinculos_movimiento_documento/)
  assert.match(ui, /method: 'GET'/)
  assert.doesNotMatch(ui, /method: 'POST'|confirmacion: true|confirmar_bloque/)
  assert.match(page, /Buscar propuestas para la factura/)
  assert.match(server, /m8DifferencesProved\(differences, m8ExplicitBankDifferences/)
  assert.match(server, /assertEasyCollectionBlockSelection\(result.map\(selectionFacts\)\)/)
  assert.match(server, /version: item.version/)
  assert.match(server, /verifyEasyCollectionsPreview\(command.previewToken, actorId, command.items\)/)
})
