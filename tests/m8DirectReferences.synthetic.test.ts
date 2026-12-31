import assert from 'node:assert/strict'
import test from 'node:test'
import {
  m8PartyKey,
  m8ReferenceKey,
  m8ReferencePrefilter,
  proposeM8Collections,
  type M8Invoice,
  type M8Movement,
  type M8Proposal,
} from '../lib/finanzas/easy-collections-matching'

// Todos los IDs, fechas, importes y escenarios son sintéticos. Los nombres
// indicados en el encargo se usan solamente como muestras léxicas de puntuación.
// Este archivo no importa adaptadores, repositorios ni funciones de confirmación.
const CLIENT = 'Cliente Sintético Alfa S.L.'
const AMOUNT = 12345

function invoice(overrides: Partial<M8Invoice> = {}): M8Invoice {
  return {
    id: 'synthetic-invoice-selected',
    numero: 'DRAX26/108',
    cliente: CLIENT,
    fecha: '2040-06-10',
    vencimiento: '2040-06-20',
    objetivoCentimos: AMOUNT,
    asignadoCentimos: 0,
    stale: false,
    ...overrides,
  }
}

function movement(overrides: Partial<M8Movement> = {}): M8Movement {
  return {
    id: 'synthetic-movement-one',
    fecha: '2040-06-20',
    concepto: 'Transferencia sintética DRAX26/108',
    tercero: CLIENT,
    importeCentimos: AMOUNT,
    utilizado: false,
    version: 1,
    ...overrides,
  }
}

function assertDraft(proposal: M8Proposal): void {
  assert.equal(proposal.requiereConfirmacionHumana, true)
  assert.equal(proposal.noEscrituras, true)
  assert.deepEqual(proposal.facturasAMarcarCobradas, [])
}

function propose(
  selected: M8Invoice = invoice(),
  bank: M8Movement = movement(),
  others: readonly M8Invoice[] = [],
  truncated = false,
): readonly M8Proposal[] {
  const result = proposeM8Collections({
    facturaId: selected.id,
    facturas: [selected, ...others],
    movimientos: [bank],
    lecturasTruncadas: truncated,
  })
  result.forEach(assertDraft)
  return result
}

function only(proposals: readonly M8Proposal[]): M8Proposal {
  assert.equal(proposals.length, 1, 'Debe conservarse una propuesta para revisión')
  return proposals[0]!
}

function assertHigh(proposal: M8Proposal): void {
  assertDraft(proposal)
  assert.equal(proposal.confianza, 'ALTA')
  assert.equal(proposal.metodo, 'REFERENCIA')
  assert.equal(proposal.residualCentimos, 0)
  assert.equal(proposal.cierreExacto, true, 'Cierre aritmético, nunca confirmación')
  assert.deepEqual(proposal.diferencias, [])
}

function assertNotHigh(proposals: readonly M8Proposal[]): void {
  for (const proposal of proposals) {
    assertDraft(proposal)
    assert.notEqual(proposal.confianza, 'ALTA')
  }
}

const spacedReferences = [
  'DRAX26 /108',
  'DRAX 26 / 108',
  'D R A X 2 6 / 1 0 8',
  'drax\u00a026\u202f/\u2009108',
  'DRAX\u200326\u3000/\t108',
  'DRAX\n26\r\n/\t108',
]

for (const reference of spacedReferences) {
  test(`espacios incluidos Unicode: ${JSON.stringify(reference)}`, () => {
    assert.equal(m8ReferenceKey(reference), 'DRAX26/108')
    assert.equal(m8ReferencePrefilter(reference), 'DRAX26108')
    const proposal = only(propose(invoice(), movement({ concepto: `Pago (${reference})` })))
    assertHigh(proposal)
    assert.deepEqual(proposal.facturaIds, ['synthetic-invoice-selected'])
    assert.ok(!proposal.razones.includes('DRAX_SIN_BARRA_IMPORTE_Y_CLIENTE_EXACTOS'))
  })
}

test('espacios de la factura también se normalizan, sin exigir formato canónico fuente', () => {
  assertHigh(only(propose(invoice({ numero: 'DRAX\u00a026 / 108' }), movement())))
})

test('prefiltro es solo un superset: FAC2642 no adquiere identidad FAC26/42', () => {
  assert.equal(m8ReferencePrefilter('FAC26 / 42'), 'FAC2642')
  assert.equal(m8ReferencePrefilter('FAC2642'), 'FAC2642')
  assert.equal(m8ReferenceKey('FAC26 / 42'), 'FAC26/42')
  assert.equal(m8ReferenceKey('FAC2642'), 'FAC2642')
  assert.notEqual(m8ReferenceKey('FAC2642'), m8ReferenceKey('FAC26/42'))
  assertNotHigh(propose(invoice({ numero: 'FAC26/42' }), movement({ concepto: 'Pago FAC2642' })))
  assert.deepEqual(propose(invoice({ numero: 'FAC26/42' }), movement({ concepto: 'Pago FAC2642', tercero: null })), [])
  assert.deepEqual(propose(invoice({ numero: 'FAC2642' }), movement({ concepto: 'Pago FAC26/42', tercero: null })), [])
  assertHigh(only(propose(invoice({ numero: 'FAC26/42' }), movement({ concepto: 'Pago FAC 26 / 42' }))))
})

test('DRAX26108 se admite con referencia, cliente e importe pendiente exactos', () => {
  assert.equal(m8ReferenceKey('DRAX26108'), 'DRAX26/108')
  const proposal = only(propose(invoice(), movement({ concepto: 'Pago DRAX26108' })))
  assertHigh(proposal)
  assert.ok(proposal.razones.includes('DRAX_SIN_BARRA_IMPORTE_Y_CLIENTE_EXACTOS'))
})

test('DRAX compacto compara el pendiente disponible, no el objetivo bruto', () => {
  const selected = invoice({ objetivoCentimos: 20000, asignadoCentimos: 7655 })
  assertHigh(only(propose(selected, movement({ concepto: 'Pago DRAX26108' }))))
  const wrong = only(propose(selected, movement({ concepto: 'Pago DRAX26108', importeCentimos: 20000 })))
  assertNotHigh([wrong])
  assert.equal(wrong.cierreExacto, false)
})

for (const delta of [-5, -2, -1, 1, 2, 5]) {
  test(`DRAX compacto no da ALTA ni cierre con diferencia de ${delta} céntimos`, () => {
    const proposal = only(propose(invoice(), movement({ concepto: 'Pago DRAX26108', importeCentimos: AMOUNT + delta })))
    assert.equal(proposal.confianza, 'BAJA')
    assert.equal(proposal.cierreExacto, false)
    assert.equal(proposal.residualCentimos, delta)
    assert.deepEqual(proposal.diferencias, [])
    assert.ok(proposal.razones.includes('DRAX_SIN_BARRA_REQUIERE_IMPORTE_Y_CLIENTE_EXACTOS'))
  })
}

for (const thirdParty of [null, '', 'Cliente Sintético Beta S.L.', 'Cliente Sintético Alfa S.A.']) {
  test(`DRAX compacto exige tercero explícito exacto: ${JSON.stringify(thirdParty)}`, () => {
    const proposal = only(propose(invoice(), movement({ concepto: `Pago DRAX26108 ${CLIENT}`, tercero: thirdParty })))
    assert.equal(proposal.confianza, 'BAJA')
    assert.equal(proposal.cierreExacto, false)
    assert.ok(proposal.razones.includes('DRAX_SIN_BARRA_REQUIERE_IMPORTE_Y_CLIENTE_EXACTOS'))
  })
}

test('DRAX compacto no usa deducciones explícitas para eludir importe exacto', () => {
  const proposal = only(propose(invoice(), movement({ concepto: 'Pago DRAX26108 COMISION -0,05', importeCentimos: AMOUNT - 5 })))
  assert.equal(proposal.residualCentimos, 0)
  assert.equal(proposal.confianza, 'BAJA')
  assert.equal(proposal.cierreExacto, false)
  assert.ok(proposal.razones.includes('DRAX_SIN_BARRA_REQUIERE_IMPORTE_Y_CLIENTE_EXACTOS'))
})

for (const token of [
  'XDRAX26/108', 'DRAX26/108X', '9DRAX26/108', 'DRAX26/1089',
  'ÁDRAX26/108', 'DRAX26/108ñ', '漢DRAX26/108', 'DRAX26/108漢',
  'XDRAX26108', 'DRAX26108X', '9DRAX26108', 'DRAX261089',
  'ÁDRAX26108', 'DRAX26108ñ', '漢DRAX26108', 'DRAX26108漢',
]) {
  test(`no encuentra referencia dentro de prefijo/sufijo alfanumérico: ${token}`, () => {
    assert.deepEqual(propose(invoice(), movement({ concepto: `Pago ${token}`, tercero: null })), [])
    const proposals = propose(invoice(), movement({ concepto: `Pago ${token}` }))
    assertNotHigh(proposals)
    for (const proposal of proposals) {
      assert.equal(proposal.metodo, 'CLIENTE')
      assert.ok(!proposal.razones.includes('NUMERO_FACTURA_LITERAL'))
    }
  })
}

for (const [canonical, altered] of [
  ['DRAX26/108', 'DRAX26-108'],
  ['DRAX26/108', 'DRAX26.108'],
  ['DRAX26/108', 'DRAX26_108'],
  ['DRAX26/108', 'DRAX26:108'],
  ['DRAX26/108', 'DRAX26\\108'],
  ['DRAX26/108', 'DRAX26//108'],
  ['DRAX26/108', 'DRAX26∕108'],
  ['AB-26/108', 'AB26/108'],
  ['AB.26/108', 'AB26/108'],
  ['AB_26/108', 'AB26/108'],
  ['AB+26/108', 'AB26/108'],
]) {
  test(`no borra otros signos: ${canonical} frente a ${altered}`, () => {
    assert.notEqual(m8ReferenceKey(canonical!), m8ReferenceKey(altered!))
    assert.deepEqual(propose(invoice({ numero: canonical! }), movement({ concepto: `Pago ${altered}`, tercero: null })), [])
    assert.deepEqual(propose(invoice({ numero: altered! }), movement({ concepto: `Pago ${canonical}`, tercero: null })), [])
    assertNotHigh(propose(invoice({ numero: canonical! }), movement({ concepto: `Pago ${altered}` })))
  })
}

for (const reference of ['AB-26/108', 'AB.26/108', 'AB_26/108', 'AB+26/108']) {
  test(`signos distintos de barra siguen siendo literales válidos: ${reference}`, () => {
    assertHigh(only(propose(invoice({ numero: reference }), movement({ concepto: `Pago (${reference})` }))))
  })
}

for (const field of ['concepto', 'referencia', 'infoAdicional'] as const) {
  test(`co-cita slash en ${field} no desaparece por cliente o importe de la seleccionada`, () => {
    const other = invoice({ id: 'synthetic-invoice-other', numero: 'FAC26/42', objetivoCentimos: 200 })
    const bank = movement({ concepto: 'Pago DRAX26 /108', [field]: field === 'concepto' ? 'Pago DRAX26 /108 y FAC26/42' : 'FAC26/42' })
    const proposal = only(propose(invoice(), bank, [other]))
    assert.equal(proposal.confianza, 'BAJA')
    assert.equal(proposal.cierreExacto, false)
    assert.deepEqual(proposal.facturaIds, [invoice().id, other.id])
    assert.equal(proposal.totalFacturasCentimos, AMOUNT + 200)
    assert.equal(proposal.residualCentimos, -200)
  })

  test(`co-cita compacta en ${field} también participa y bloquea ALTA`, () => {
    const other = invoice({ id: 'synthetic-invoice-other', numero: 'DRAX26/109', objetivoCentimos: 200 })
    const bank = movement({ concepto: 'Pago DRAX26 /108', [field]: field === 'concepto' ? 'Pago DRAX26 /108 y DRAX26109' : 'DRAX26109' })
    const proposal = only(propose(invoice(), bank, [other]))
    assert.equal(proposal.confianza, 'BAJA')
    assert.equal(proposal.cierreExacto, false)
    assert.deepEqual(proposal.facturaIds, [invoice().id, other.id])
    assert.equal(proposal.totalFacturasCentimos, AMOUNT + 200)
    assert.ok(proposal.razones.includes('DRAX_SIN_BARRA_REQUIERE_IMPORTE_Y_CLIENTE_EXACTOS'))
  })
}

test('ni siquiera una suma exacta legitima co-citas compactas múltiples', () => {
  const other = invoice({ id: 'synthetic-invoice-other', numero: 'DRAX26/109', objetivoCentimos: 200 })
  const proposal = only(propose(invoice(), movement({ concepto: 'Pago DRAX26108 DRAX26109', importeCentimos: AMOUNT + 200 }), [other]))
  assert.equal(proposal.residualCentimos, 0)
  assert.equal(proposal.confianza, 'BAJA')
  assert.equal(proposal.cierreExacto, false)
})

test('referencia exclusiva de otra factura no cae al nombre de la seleccionada', () => {
  const other = invoice({ id: 'synthetic-invoice-other', numero: 'DRAX26/109' })
  for (const reference of ['DRAX26/109', 'DRAX26109']) {
    assert.deepEqual(propose(invoice(), movement({ concepto: `Pago ${reference}` }), [other]), [])
  }
})

for (const duplicateNumber of ['DRAX26/108', 'DRAX26108', 'DRAX 26 / 108']) {
  for (const duplicateKind of ['otro cliente', 'stale', 'objetivo cero'] as const) {
    test(`duplicado ${duplicateNumber} de ${duplicateKind} no se descarta para inventar unicidad`, () => {
      // M8Invoice no tiene estado de anulación: se prueba la copia no elegible
      // con objetivo cero y la instantánea stale, sin asumir un adaptador SQL.
      const duplicate = invoice({
        id: 'synthetic-duplicate',
        numero: duplicateNumber,
        ...(duplicateKind === 'otro cliente' ? { cliente: 'Cliente Sintético Beta S.L.' } : {}),
        ...(duplicateKind === 'stale' ? { stale: true } : {}),
        ...(duplicateKind === 'objetivo cero' ? { objetivoCentimos: 0 } : {}),
      })
      for (const concept of ['Pago DRAX26/108', 'Pago DRAX26108']) {
        const proposal = only(propose(invoice(), movement({ concepto: concept }), [duplicate]))
        assert.equal(proposal.confianza, 'BAJA')
        assert.equal(proposal.cierreExacto, false)
        assert.ok(proposal.razones.includes('REFERENCIA_O_FACTURA_AMBIGUA'))
      }
    })
  }
}

for (const [left, right, expected] of [
  ['INFUN FOR S.R.L.', 'Infun For Srl', 'INFUNFORSRL'],
  ['Powertrain & Chassis', 'Powertrain Chassis', 'POWERTRAINCHASSIS'],
] as const) {
  test(`cliente exacto tras puntuación: ${left} / ${right}`, () => {
    assert.equal(m8PartyKey(left), expected)
    assert.equal(m8PartyKey(right), expected)
    for (const concept of ['Pago DRAX26/108', 'Pago DRAX26108']) {
      assertHigh(only(propose(invoice({ cliente: left }), movement({ concepto: concept, tercero: right }))))
      assertHigh(only(propose(invoice({ cliente: right }), movement({ concepto: concept, tercero: left }))))
    }
  })
}

for (const [left, right] of [
  ['INFUN FOR S.R.L.', 'Infun For S.L.'],
  ['INFUN FOR S.R.L.', 'Infun For'],
  ['INFUN FOR S.R.L.', 'Infun Ford Srl'],
  ['INFUN FOR S.R.L.', 'Infum For Srl'],
  ['INFUN FOR S.R.L.', 'Infun For Srl 2'],
  ['Powertrain & Chassis', 'Powertrain and Chassis'],
  ['Powertrain & Chassis', 'Powertrain Chasis'],
  ['Powertrain & Chassis', 'Powertrain Chassis Srl'],
  ['Cliente Alfa S.L.', 'Cliente Alfa S.A.'],
] as const) {
  test(`palabras/letras/forma jurídica distintas nunca ALTA: ${left} / ${right}`, () => {
    assert.notEqual(m8PartyKey(left), m8PartyKey(right))
    for (const concept of ['Pago DRAX26/108', 'Pago DRAX26108']) {
      const proposal = only(propose(invoice({ cliente: left }), movement({ concepto: concept, tercero: right })))
      assertNotHigh([proposal])
      if (concept.includes('DRAX26108')) assert.equal(proposal.cierreExacto, false)
    }
  })
}

for (const [left, right] of [
  ['Cliente-Alfa S.L.', 'Cliente Alfa S.L.'],
  ['Cliente/Alfa S.L.', 'Cliente Alfa S.L.'],
  ['Cliente+Alfa S.L.', 'Cliente Alfa S.L.'],
] as const) {
  test(`normalización de cliente no borra signos fuera de espacio, punto, coma y &: ${left}`, () => {
    assert.notEqual(m8PartyKey(left), m8PartyKey(right))
    assertNotHigh(propose(invoice({ cliente: left }), movement({ tercero: right })))
  })
}

for (const concept of ['Pago DRAX26 /108', 'Pago DRAX26108']) {
  test(`se mantiene rechazo de banco anterior, utilizado o fecha inválida: ${concept}`, () => {
    assert.deepEqual(propose(invoice(), movement({ concepto: concept, fecha: '2040-06-09' })), [])
    assert.deepEqual(propose(invoice(), movement({ concepto: concept, utilizado: true })), [])
    assert.deepEqual(propose(invoice(), movement({ concepto: concept, fecha: '2040-02-30' })), [])
    assert.deepEqual(propose(invoice(), movement({ concepto: concept, version: 0 })), [])
  })

  test(`se mantiene rechazo de stale y capacidad B4 inválida/agotada: ${concept}`, () => {
    for (const overrides of [
      { stale: true },
      { objetivoCentimos: null },
      { objetivoCentimos: 0 },
      { objetivoCentimos: -1 },
      { asignadoCentimos: -1 },
      { asignadoCentimos: AMOUNT },
      { asignadoCentimos: AMOUNT + 1 },
      { asignadoCentimos: 0.5 },
      { objetivoCentimos: 2147483648 },
      { fecha: '2040-02-30' },
    ] satisfies Partial<M8Invoice>[]) {
      assert.deepEqual(propose(invoice(overrides), movement({ concepto: concept })), [], JSON.stringify(overrides))
    }
  })

  test(`lectura truncada nunca se convierte en ALTA: ${concept}`, () => {
    const proposal = only(propose(invoice(), movement({ concepto: concept }), [], true))
    assert.equal(proposal.confianza, 'BAJA')
    assert.ok(proposal.razones.includes('LECTURA_TRUNCADA_NO_PRUEBA_UNICIDAD'))
  })
}

test('co-cita stale o con capacidad inválida no se elimina del grupo', () => {
  for (const overrides of [{ stale: true }, { asignadoCentimos: AMOUNT + 1 }, { fecha: '2040-06-21' }]) {
    const other = invoice({ id: 'synthetic-invoice-other', numero: 'FAC26/42', ...overrides })
    const proposal = only(propose(invoice(), movement({ concepto: 'Pago DRAX26/108 FAC26/42' }), [other]))
    assert.equal(proposal.confianza, 'BAJA')
    assert.equal(proposal.cierreExacto, false)
    assert.equal(proposal.totalFacturasCentimos, null)
    assert.ok(proposal.razones.includes('FECHA_O_CAPACIDAD_NO_VERIFICABLE'))
  }
})

test('dos movimientos exactos no eligen la factura por orden', () => {
  const selected = invoice()
  const proposals = proposeM8Collections({
    facturaId: selected.id,
    facturas: [selected],
    movimientos: [movement(), movement({ id: 'synthetic-movement-two', concepto: 'Pago DRAX26108' })],
  })
  assert.equal(proposals.length, 2)
  for (const proposal of proposals) {
    assertDraft(proposal)
    assert.equal(proposal.confianza, 'MEDIA')
    assert.ok(proposal.razones.includes('VARIOS_MOVIMIENTOS_RECLAMAN_LA_FACTURA'))
  }
})

test('movimiento duplicado por ID no produce propuesta', () => {
  const selected = invoice()
  assert.deepEqual(proposeM8Collections({ facturaId: selected.id, facturas: [selected], movimientos: [movement(), movement()] }), [])
})

test('/96 más cinco céntimos: solo BAJA residual 5, sin cierre ni deducciones inventadas', () => {
  const proposal = only(propose(invoice({ numero: 'DRAX26/96' }), movement({ concepto: 'Pago DRAX 26 / 96', importeCentimos: AMOUNT + 5 })))
  assert.equal(proposal.metodo, 'REFERENCIA')
  assert.equal(proposal.confianza, 'BAJA')
  assert.equal(proposal.residualCentimos, 5)
  assert.equal(proposal.totalFacturasCentimos, AMOUNT)
  assert.equal(proposal.cierreExacto, false)
  assert.deepEqual(proposal.diferencias, [])
  assert.ok(proposal.razones.includes('RESIDUAL_SIN_JUSTIFICAR'))
  assert.ok(!proposal.razones.includes('DEDUCCIONES_EXPLICITAS_CON_EVIDENCIA'))
  assertDraft(proposal)
})

test('entradas congeladas: cálculo puro, sin mutar importes, utilización ni facturas', () => {
  const selected = Object.freeze(invoice())
  const bank = Object.freeze(movement({ concepto: 'Pago DRAX26108' }))
  const input = Object.freeze({
    facturaId: selected.id,
    facturas: Object.freeze([selected]),
    movimientos: Object.freeze([bank]),
    grupos: Object.freeze([]),
  })
  const before = JSON.stringify(input)
  const first = proposeM8Collections(input)
  const second = proposeM8Collections(input)
  assertHigh(only(first))
  assert.deepEqual(first, second)
  assert.equal(JSON.stringify(input), before)
  assert.equal(bank.utilizado, false)
  assert.equal(selected.asignadoCentimos, 0)
  assert.equal(selected.stale, false)
})

type DocumentaryGroup = NonNullable<Parameters<typeof proposeM8Collections>[0]['grupos']>[number]

function documentaryGroup(
  tipo: DocumentaryGroup['tipo'],
  overrides: Partial<DocumentaryGroup> = {},
): DocumentaryGroup {
  return {
    tipo,
    movimientoId: 'synthetic-movement-one',
    validado: true,
    evidenciaId: 'synthetic-c11-group-evidence',
    facturas: [{ facturaId: 'synthetic-invoice-selected', importeCentimos: 10000 }],
    diferencias: [{ motivo: 'COMISION', importeCentimos: -100, evidenciaId: 'synthetic-c11-commission-evidence' }],
    ...overrides,
  }
}

function proposeDocumentary(
  group: DocumentaryGroup,
  selected = invoice({ objetivoCentimos: 10000 }),
  bank = movement({ concepto: 'Pago sintético DRAX26108', importeCentimos: 9900 }),
  others: readonly M8Invoice[] = [],
  truncated = false,
  additionalGroups: readonly DocumentaryGroup[] = [],
): readonly M8Proposal[] {
  const proposals = proposeM8Collections({
    facturaId: selected.id,
    facturas: [selected, ...others],
    movimientos: [bank],
    grupos: [group, ...additionalGroups],
    lecturasTruncadas: truncated,
  })
  proposals.forEach(assertDraft)
  return proposals
}

for (const tipo of ['CONFIRMING_DRAXTON', 'REMESA'] as const) {
  test(`${tipo}: C11 validado con comisión documentada cierra DRAX compacto sin exigir neto igual al bruto`, () => {
    const group = documentaryGroup(tipo)
    const proposal = only(proposeDocumentary(group))
    assertDraft(proposal)
    assert.equal(proposal.metodo, tipo)
    assert.equal(proposal.confianza, 'ALTA')
    assert.deepEqual(proposal.facturaIds, ['synthetic-invoice-selected'])
    assert.equal(proposal.importeBancoCentimos, 9900)
    assert.equal(proposal.totalFacturasCentimos, 10000)
    assert.equal(proposal.residualCentimos, 0)
    assert.equal(proposal.cierreExacto, true, 'Cierre documental aritmético, nunca confirmación')
    assert.deepEqual(proposal.diferencias, group.diferencias)
    assert.ok(proposal.razones.includes('GRUPO_CON_EVIDENCIA_EXISTENTE'))
    assert.ok(proposal.razones.includes('DEDUCCIONES_EXPLICITAS_CON_EVIDENCIA'))
    assert.ok(!proposal.razones.includes('DRAX_SIN_BARRA_REQUIERE_IMPORTE_Y_CLIENTE_EXACTOS'))
  })

  for (const [label, overrides] of [
    ['grupo no validado', { validado: false }],
    ['grupo sin evidencia', { evidenciaId: '' }],
    ['grupo con evidencia en blanco', { evidenciaId: '   ' }],
    ['comisión sin evidencia', { diferencias: [{ motivo: 'COMISION', importeCentimos: -100, evidenciaId: '' }] }],
    ['comisión con evidencia en blanco', { diferencias: [{ motivo: 'COMISION', importeCentimos: -100, evidenciaId: '   ' }] }],
    ['sin deducción documentada', { diferencias: [] }],
    ['deducción positiva', { diferencias: [{ motivo: 'COMISION', importeCentimos: 100, evidenciaId: 'synthetic-invalid-positive-commission' }] }],
    ['deducción fraccionaria', { diferencias: [{ motivo: 'COMISION', importeCentimos: -100.5, evidenciaId: 'synthetic-invalid-fractional-commission' }] }],
    ['importe documental distinto al pendiente', { facturas: [{ facturaId: 'synthetic-invoice-selected', importeCentimos: 9999 }] }],
    ['factura duplicada dentro del documento', { facturas: [
      { facturaId: 'synthetic-invoice-selected', importeCentimos: 5000 },
      { facturaId: 'synthetic-invoice-selected', importeCentimos: 5000 },
    ] }],
  ] satisfies readonly (readonly [string, Partial<DocumentaryGroup>])[]) {
    test(`${tipo}: ${label} sigue sin ALTA para DRAX compacto`, () => {
      const proposal = only(proposeDocumentary(documentaryGroup(tipo, overrides)))
      assertNotHigh([proposal])
      assert.equal(proposal.cierreExacto, false)
    })
  }

  test(`${tipo}: lectura truncada no legitima el grupo documentado`, () => {
    const proposals = proposeDocumentary(documentaryGroup(tipo), undefined, undefined, [], true)
    assertNotHigh(proposals)
    assert.ok(proposals.length > 0)
    assert.ok(proposals.every(proposal => proposal.razones.includes('LECTURA_TRUNCADA_NO_PRUEBA_UNICIDAD')))
  })

  test(`${tipo}: dos grupos para el mismo movimiento no inventan unicidad documental`, () => {
    const group = documentaryGroup(tipo)
    const proposals = proposeDocumentary(group, undefined, undefined, [], false, [
      documentaryGroup(tipo, { evidenciaId: 'synthetic-second-c11-group-evidence' }),
    ])
    assertNotHigh(proposals)
    assert.ok(proposals.every(proposal => !proposal.cierreExacto))
  })

  test(`${tipo}: duplicado de referencia en el universo sigue bloqueando ALTA`, () => {
    const duplicate = invoice({ id: 'synthetic-documentary-duplicate', objetivoCentimos: 10000, stale: true })
    const proposals = proposeDocumentary(documentaryGroup(tipo), undefined, undefined, [duplicate])
    assertNotHigh(proposals)
    assert.ok(proposals.every(proposal => !proposal.cierreExacto))
  })

  for (const [label, overrides] of [
    ['stale', { stale: true }],
    ['capacidad inválida', { asignadoCentimos: 10001 }],
    ['fecha de emisión inválida', { fecha: '2040-02-30' }],
  ] satisfies readonly (readonly [string, Partial<M8Invoice>])[]) {
    test(`${tipo}: factura seleccionada ${label} nunca obtiene ALTA por evidencia documental`, () => {
      assert.deepEqual(proposeDocumentary(documentaryGroup(tipo), invoice({ objetivoCentimos: 10000, ...overrides })), [])
    })
  }

  test(`${tipo}: movimiento utilizado o anterior a emisión no se rescata por el grupo`, () => {
    for (const overrides of [{ utilizado: true }, { fecha: '2040-06-09' }]) {
      assert.deepEqual(proposeDocumentary(documentaryGroup(tipo), undefined,
        movement({ concepto: 'Pago sintético DRAX26108', importeCentimos: 9900, ...overrides })), [])
    }
  })
}
