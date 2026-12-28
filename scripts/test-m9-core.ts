import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { createM9View, invoiceIdentity, prepareM9Export, supplierRule } from '../lib/finanzas/m9-core'
import { A3_HEADERS, formatA3Amount } from '../lib/finanzas/a3-parallel-core'
import type { M9Extracted } from '../lib/finanzas/m9-extraction'
import type { M9Bank, M9Contract, M9Document, M9Existing } from '../lib/finanzas/m9-types'

type Input = Parameters<typeof createM9View>[0]
const cuentas = { proveedores: '4000001', compras: '6290001', iva: '4720001' }
const extracted = (patch: Partial<M9Extracted> = {}): M9Extracted => ({
  proveedor: 'Google Ireland Limited', nif: 'IE6388047V', numero: 'G/2026/001', fecha: '2026-12-10',
  vencimiento: '2026-12-31', base: 100, iva: 21, total: 121, moneda: 'EUR',
  lineas: [{ descripcion: 'Servicio mensual', importe: 100 }], incidencias: [], ...patch,
})
function document(id = 'd1', patch: Partial<M9Document> = {}, fields: Partial<M9Extracted> = {}): M9Document {
  return { id, empresa: 'io', driveId: 'drive-io', itemId: `item-${id}`, nombre: `${id}.pdf`,
    ruta: `/2026/diciembre/${id}.pdf`, etag: null, hash: `sha-${id}`, resultado: extracted(fields),
    duplicadoDe: null, estado: 'LEIDA', actualizado: '2026-12-20T10:00:00Z', ...patch }
}
function view(patch: Partial<Input> = {}) {
  return createM9View({ empresa: 'io', mes: '2026-12', documentos: [document()], existentes: [],
    contratos: [], banco: [], incompleto: false, avisos: [], totalDocumentos: 1, ...patch })
}
function existing(id = 'f1', patch: Partial<M9Existing> = {}): M9Existing {
  return { id, empresa: 'io', nif: 'IE6388047V', numero: 'G/2026/001', fecha: '2026-12-10',
    proveedor: 'Google Ireland Limited', total: 121, itemId: null, valida: true, ...patch }
}
function contract(id = 'c1', patch: Partial<M9Contract> = {}): M9Contract {
  return { id, codigo: `CON-${id}`, proveedor: 'Google', descripcion: null, cliente: `Cliente ${id}`,
    activo: true, periodicidad: 'mensual', ...patch }
}
function bank(id = 'b1', patch: Partial<M9Bank> = {}): M9Bank {
  return { id, empresa: 'io', fecha: '2026-12-12', importe: -121, concepto: 'Pago G/2026/001',
    tercero: null, referencia: null, facturaId: null, conciliado: false, ...patch }
}
function proposal(result: ReturnType<typeof view>, id: string) {
  const found = result.documentos.find(item => item.documento.id === id)
  assert.ok(found, `Propuesta ${id} visible`); return found
}
function notReady(input: ReturnType<typeof view>, phrase: RegExp, config = cuentas) {
  const result = prepareM9Export(input, config)
  assert.equal(result.listo, false)
  assert.match(result.incidencias.join('\n'), phrase)
  return result
}

test('proveedores: aliases completos, NFKC y sin coincidencias parciales', () => {
  for (const [name, expected] of [
    ['Google Ireland Limited', 'Google'], ['Ｇｏｏｇｌｅ Cloud EMEA', 'Google'], ['ACENS TECHNOLOGIES S.L.', 'Acens'],
    ['Datos 101 S.L.', 'Datos 101'], ['Datos101', 'Datos 101'], ['Templus S.L.', 'Templus'],
    ['WEST TELCO S.A.', 'West Telco'], ['WestTelco', 'West Telco'],
  ]) assert.equal(supplierRule(name), expected)
  for (const name of [null, '', 'Googler', 'NotGoogle', 'Acensual', 'AcensPlus', 'Otros Datos 1010',
    'Datos101plus', 'Datos', 'TemplusPlus', 'West TelcoX', 'WestTelcoPlus', 'Google Acens'])
    assert.equal(supplierRule(name), null, `${name} no es un alias exacto`)
})

test('identidad: NIF sin puntuación; preserva número, serie, año y separadores', () => {
  assert.equal(invoiceIdentity(' b-123.456 78 ', ' ａ/２０２６/００１ '), invoiceIdentity('B12345678', 'A/2026/001'))
  assert.equal(invoiceIdentity('B12345678', 'A  2026 001'), invoiceIdentity('B12345678', 'A 2026 001'))
  for (const number of ['A/2025/001', 'B/2026/001', 'A-2026-001', 'A2026001', 'A/2026/01'])
    assert.notEqual(invoiceIdentity('B12345678', 'A/2026/001'), invoiceIdentity('B12345678', number))
  for (const [nif, number] of [[null, '1'], ['B12345678', null], ['--', '1'], ['B1', '  '], ['B1', '---']])
    assert.equal(invoiceIdentity(nif, number), null)
})

test('empresa y mes documentales: no usa ruta ni actualizado, fecha null visible para revisar', () => {
  const result = view({ documentos: [document('io'), document('vola', { empresa: 'vola' }),
    document('noviembre', {}, { fecha: '2026-11-30', numero: 'NOV-1' }),
    document('sin-fecha', {}, { fecha: null, numero: 'NULL-1' }),
    document('fecha-invalida', {}, { fecha: '2026-12-32', numero: 'BAD-1' })],
    existentes: [existing('otra', { empresa: 'vola' })], totalDocumentos: 5 })
  assert.deepEqual(result.documentos.map(item => item.documento.id), ['fecha-invalida', 'io', 'sin-fecha'])
  assert.equal(proposal(result, 'sin-fecha').documento.estado, 'REVISAR')
  assert.equal(proposal(result, 'io').facturaExistenteId, null)
  assert.equal(result.totalDocumentos, 5)
  assert.match(result.avisos.join('\n'), /Fecha documental/)
  assert.deepEqual(result.buzon, { preparado: true, encendido: false,
    permiso: 'Para leer el buzón hace falta el permiso Mail.Read (Mail.Read.Shared para buzones compartidos), solo lectura.' })
})

test('duplicado de hash: canónico determinista por id/ruta sin modificar la entrada', () => {
  const a = document('a', { hash: 'SHARED' }), z = document('z', { hash: 'shared' }, { numero: 'G/2026/999' })
  const before = JSON.stringify([z, a]); const forward = view({ documentos: [z, a] }), reverse = view({ documentos: [a, z] })
  assert.deepEqual(forward, reverse)
  assert.equal(proposal(forward, 'a').documento.estado, 'LEIDA')
  assert.equal(proposal(forward, 'z').documento.estado, 'DUPLICADA')
  assert.equal(proposal(forward, 'z').documento.duplicadoDe, 'a')
  assert.equal(JSON.stringify([z, a]), before)
  const preview = prepareM9Export(forward, cuentas)
  assert.equal(new Set(preview.lineas.map(line => line.asiento)).size, 1)
  assert.equal(preview.listo, true)
  assert.match(preview.incidencias.join('\n'), /Excluido.*duplicado/)
})

test('duplicado de identidad normalizada y repetición del mismo item no se exportan dos veces', () => {
  const result = view({ documentos: [document('z', {}, { nif: 'IE-6388047.V', numero: 'g/2026/001' }), document('a')] })
  assert.equal(proposal(result, 'z').documento.estado, 'DUPLICADA')
  const sameItem = view({ documentos: [document('a'), document('b', { itemId: 'item-a' }, { numero: 'G/2026/777' })] })
  assert.equal(proposal(sameItem, 'b').documento.estado, 'DUPLICADA')
  assert.equal(prepareM9Export(sameItem, cuentas).lineas.length, 3)
})

test('cadenas hash-identidad tienen un único canónico independiente del orden', () => {
  const docs = [document('a'), document('b', { hash: 'sha-a' }, { numero: 'OTHER' }),
    document('c', {}, { numero: 'OTHER' })]
  const result = view({ documentos: docs })
  assert.equal(result.documentos.filter(item => item.documento.estado === 'LEIDA').length, 1)
  assert.deepEqual(result, view({ documentos: [...docs].reverse() }))
})

test('conflictos de importes o fechas bloquean el canónico y mantienen duplicados fuera', () => {
  for (const fields of [{ total: 122 }, { fecha: '2026-12-11' }]) {
    const result = view({ documentos: [document('a'), document('b', {}, fields)] })
    assert.equal(proposal(result, 'a').documento.estado, 'REVISAR')
    assert.equal(proposal(result, 'b').documento.estado, 'DUPLICADA')
    assert.match(proposal(result, 'a').documento.resultado.incidencias.join('\n'), /Conflicto/)
    assert.equal(notReady(result, /Conflicto/).lineas.length, 0)
  }
})

test('misma identidad en otra empresa no contamina la deduplicación', () => {
  const result = view({ documentos: [document('a'), document('b', { empresa: 'vola', hash: 'sha-a' })],
    existentes: [existing('vola', { empresa: 'vola' })] })
  assert.equal(result.documentos.length, 1)
  assert.equal(result.documentos[0].documento.estado, 'LEIDA')
  assert.equal(prepareM9Export(result, cuentas).listo, true)
})

test('conflicto de copia contra un existente bloquea también si hay otro asiento válido', () => {
  const result = view({ documentos: [document('a'), document('b', {}, { numero: 'OTHER', total: 122 })],
    existentes: [existing('f2', { numero: 'OTHER', total: 121, itemId: 'other-item' })] })
  assert.equal(proposal(result, 'b').documento.estado, 'DUPLICADA')
  const preview = notReady(result, /Conflicto/)
  assert.equal(preview.lineas.length, 3)
})

test('existente mismo item no es copia ilegítima pero nunca se vuelve a contabilizar', () => {
  const result = view({ existentes: [existing('f1', { itemId: 'item-d1' })] })
  assert.equal(result.documentos[0].documento.estado, 'LEIDA')
  assert.equal(result.documentos[0].documento.duplicadoDe, null)
  assert.equal(result.documentos[0].facturaExistenteId, 'f1')
  const preview = notReady(result, /ya existente/)
  assert.equal(preview.lineas.length, 0)
})

test('existente distinto item es copia y conflicto contra existente exige revisión', () => {
  const result = view({ existentes: [existing('f1', { itemId: 'other-item' })] })
  assert.equal(result.documentos[0].documento.estado, 'DUPLICADA')
  assert.equal(result.documentos[0].documento.duplicadoDe, 'f1')
  assert.equal(prepareM9Export(result, cuentas).lineas.length, 0)
  const conflicting = view({ existentes: [existing('f1', { itemId: 'item-d1', total: 122 })] })
  assert.equal(conflicting.documentos[0].documento.estado, 'REVISAR')
  notReady(conflicting, /Conflicto/)
})

test('contratos: muchos clientes del proveedor son ambiguos, no se inventa uno', () => {
  const result = view({ contratos: [contract('c2'), contract('c1'), contract('inactive', { activo: false }),
    contract('wrong', { proveedor: 'Googler' })] })
  assert.equal(result.documentos[0].estadoVinculo, 'AMBIGUO')
  assert.deepEqual(result.documentos[0].contratos.map(item => item.id), ['c1', 'c2'])
  assert.equal(view({ contratos: [contract()] }).documentos[0].estadoVinculo, 'PROPUESTA')
})

test('contratos: código explícito token completo prevalece, substring parcial no liga', () => {
  const contracts = [contract('c1', { codigo: 'CT-1' }), contract('c2', { codigo: 'CT-10' })]
  const result = view({ contratos: contracts, documentos: [document('d1', {}, {
    lineas: [{ descripcion: 'Servicio contrato CT-10 para diciembre', importe: 100 }],
  })] })
  assert.equal(result.documentos[0].estadoVinculo, 'PROPUESTA')
  assert.deepEqual(result.documentos[0].contratos.map(item => item.id), ['c2'])
  const noPartial = view({ contratos: contracts, documentos: [document('d1', {}, {
    lineas: [{ descripcion: 'Servicio CT-100', importe: 100 }],
  })] })
  assert.equal(noPartial.documentos[0].estadoVinculo, 'AMBIGUO')
})

test('contratos: cliente normalizado exacto y varias evidencias explícitas ambiguas', () => {
  const contracts = [contract('c1', { cliente: 'Ácme SL' }), contract('c2')]
  const result = view({ contratos: contracts, documentos: [document('d1', {}, {
    lineas: [{ descripcion: '  ACME   sl  ', importe: 100 }],
  })] })
  assert.deepEqual(result.documentos[0].contratos.map(item => item.id), ['c1'])
  const many = view({ contratos: contracts, documentos: [document('d1', {}, {
    lineas: [{ descripcion: 'CON-c1 CON-c2', importe: 100 }],
  })] })
  assert.equal(many.documentos[0].estadoVinculo, 'AMBIGUO')
})

test('banco: no basta importe, exige identidad token o proveedor fuerte y ventana', () => {
  const result = view({ banco: [bank('identity'), bank('nif', { concepto: 'Pago proveedor', tercero: 'IE6388047V' }),
    bank('alias', { concepto: 'Google Ireland Limited', fecha: '2027-02-14' }),
    bank('amount-only', { concepto: 'Pago genérico' }), bank('partial-number', { concepto: 'G/2026/0010' }),
    bank('partial-provider', { concepto: 'Googler' }), bank('far', { fecha: '2027-02-15' })] })
  assert.deepEqual(result.documentos[0].pagos.map(item => item.id), ['identity', 'nif', 'alias'])
  assert.equal(result.documentos[0].estadoVinculo, 'AMBIGUO')
  assert.ok(result.documentos[0].pagos.every(item => /Propuesta, no conciliación/.test(item.motivo)))
})

test('banco: signo, conciliado, vínculo ajeno, empresa y céntimos incorrectos excluidos', () => {
  const movements = [bank('valid'), bank('wrong-sign', { importe: 121 }),
    bank('conciliated', { conciliado: true }), bank('linked-other', { facturaId: 'otro-documento' }),
    bank('wrong-company', { empresa: 'vola' }), bank('wrong-cents', { importe: -121.01 }),
    bank('not-exact', { importe: -121.001 }), bank('bad-date', { fecha: '2026-12-32' })]
  const before = JSON.stringify(movements); const result = view({ banco: movements })
  assert.deepEqual(result.documentos[0].pagos.map(item => item.id), ['valid'])
  assert.equal(result.documentos[0].estadoVinculo, 'PROPUESTA')
  assert.equal(JSON.stringify(movements), before)
})

test('banco: nunca propone un pago anterior a emisión ni usa vencimiento como emisión', () => {
  const result = view({ banco: [bank('previo', { fecha: '2026-12-09' }), bank('emision', { fecha: '2026-12-10' }), bank('posterior')] })
  assert.deepEqual(result.documentos[0].pagos.map(item => item.id), ['emision', 'posterior'])
  assert.ok(result.documentos[0].pagos.every(item => /no anterior a la emisión/.test(item.motivo)))
  const missing = view({ documentos: [document('d1', {}, { fecha: null })], banco: [bank()] })
  assert.deepEqual(missing.documentos[0].pagos, [])
})

test('banco: abono negativo solo propone devolución positiva y serie completa', () => {
  const result = view({ documentos: [document('d1', {}, { numero: 'AB/2026/001', base: -100, iva: -21,
    total: -121, lineas: [{ descripcion: 'Abono', importe: -100 }] })],
    banco: [bank('refund', { importe: 121, concepto: 'AB/2026/001' }),
      bank('debit', { importe: -121, concepto: 'AB/2026/001' }),
      bank('wrong-series', { importe: 121, concepto: 'AB/2025/001' })] })
  assert.deepEqual(result.documentos[0].pagos.map(item => item.id), ['refund'])
  const preview = prepareM9Export(result, cuentas)
  assert.equal(preview.listo, true)
  assert.equal(preview.lineas.find(line => line.cuenta === cuentas.proveedores)?.debe, '121,00')
})

test('banco: misma cantidad y proveedor para dos facturas es propuesta ambigua, no confirmado', () => {
  const result = view({ documentos: [document('a'), document('b', {}, { numero: 'G/2026/002' })],
    banco: [bank('shared', { concepto: 'Google Ireland' })] })
  assert.ok(result.documentos.every(item => item.estadoVinculo === 'AMBIGUO'))
  assert.match(result.avisos.join('\n'), /Pago compartido/)
})

test('recurrentes: dos meses válidos distintos previos tres, no basta un mes ni inválidas', () => {
  const historial = [existing('o', { fecha: '2026-10-05', numero: 'OCT' }), existing('n', { fecha: '2026-11-05', numero: 'NOV' })]
  assert.equal(view({ documentos: [], existentes: historial }).faltantes.length, 1)
  assert.equal(view({ documentos: [], existentes: [historial[0]] }).faltantes.length, 0)
  assert.equal(view({ documentos: [], existentes: [historial[0], existing('o2', { fecha: '2026-10-20', numero: 'OCT2' })] }).faltantes.length, 0)
  assert.equal(view({ documentos: [], existentes: [historial[0], existing('bad', { fecha: '2026-11-05', valida: false })] }).faltantes.length, 0)
  assert.equal(view({ documentos: [], existentes: [historial[0], existing('old', { fecha: '2026-08-05' })] }).faltantes.length, 0)
  assert.equal(view({ documentos: [], existentes: [historial[0], existing('other-company', { fecha: '2026-11-05', empresa: 'vola' })] }).faltantes.length, 0)
})

test('recurrentes: contrato mensual exacto, no anual/bimensual/inactivo y una falta por proveedor', () => {
  const result = view({ documentos: [], contratos: [contract('m1'), contract('m2', { periodicidad: 'MONTHLY' }),
    contract('annual', { proveedor: 'Acens', periodicidad: 'anual' }),
    contract('bi', { proveedor: 'Templus', periodicidad: 'bimensual' }),
    contract('text', { proveedor: 'Datos101', periodicidad: 'mensual o anual' }),
    contract('off', { proveedor: 'West Telco', activo: false })] })
  assert.equal(result.faltantes.length, 1)
  assert.equal(result.faltantes[0].proveedor, 'Google')
  assert.deepEqual(result.faltantes[0].contratos, ['m1', 'm2'])
})

test('recurrentes: legible cierra, ilegible/null fecha no cierra; incompleto no definitivo', () => {
  assert.equal(view({ contratos: [contract()] }).faltantes.length, 0)
  assert.equal(view({ contratos: [contract()], documentos: [document('d1', { estado: 'REVISAR' }, { total: null, incidencias: ['Ilegible'] })] }).faltantes.length, 1)
  assert.equal(view({ contratos: [contract()], documentos: [document('d1', {}, { fecha: null })] }).faltantes.length, 1)
  assert.equal(view({ contratos: [contract()], documentos: [document('d1', {}, { total: null })] }).faltantes.length, 1)
  assert.equal(view({ contratos: [contract()], documentos: [document('d1', {}, { lineas: [] })] }).faltantes.length, 1)
  assert.equal(view({ documentos: [], contratos: [contract()], existentes: [existing()] }).faltantes.length, 0)
  const incomplete = view({ documentos: [], contratos: [contract()], incompleto: true })
  assert.deepEqual(incomplete.faltantes, [])
  assert.match(incomplete.avisos.join('\n'), /no se declaran faltantes definitivos/)
})

test('export: A3 mismo encabezado, BOM, importes formateados y asiento equilibrado', () => {
  const result = prepareM9Export(view(), cuentas)
  assert.equal(result.listo, true)
  assert.match(result.hash, /^[a-f0-9]{64}$/)
  assert.ok(result.csv.startsWith(`\uFEFF${A3_HEADERS.join(';')}\r\n`))
  assert.deepEqual(result.lineas.map(line => [line.cuenta, line.debe, line.haber]), [
    [cuentas.compras, '100,00', ''], [cuentas.iva, '21,00', ''], [cuentas.proveedores, '', '121,00'],
  ])
  assert.ok(result.lineas.every(line => line.fecha === '10/12/2026' && line.diario === 'COMPRAS'))
  assert.equal(result.lineas[0].debe, formatA3Amount(BigInt(10000)))
  assert.deepEqual(result.incidencias, [])
})

test('export: hash estable con orden de entrada/keys distinto; cambia cuenta/documento/empresa/mes', () => {
  const docs = [document('a'), document('b', {}, { numero: 'G/2026/002' })]
  const a = prepareM9Export(view({ documentos: docs }), cuentas)
  const b = prepareM9Export(view({ documentos: [...docs].reverse() }), { iva: cuentas.iva, compras: cuentas.compras, proveedores: cuentas.proveedores })
  assert.equal(a.hash, b.hash); assert.equal(a.csv, b.csv); assert.deepEqual(a.lineas, b.lineas)
  assert.notEqual(a.hash, prepareM9Export(view({ documentos: docs }), { ...cuentas, iva: '4720099' }).hash)
  assert.notEqual(a.hash, prepareM9Export(view(), cuentas).hash)
  assert.notEqual(a.hash, prepareM9Export(view({ empresa: 'vola', documentos: docs.map(doc => ({ ...doc, empresa: 'vola' })) }), cuentas).hash)
  assert.notEqual(a.hash, prepareM9Export({ ...view({ documentos: docs }), mes: '2026-11' }, cuentas).hash)
})

test('export: lectura incompleta bloquea descarga aunque haya asientos válidos', () => {
  const result = notReady(view({ incompleto: true }), /Lectura incompleta/)
  assert.equal(result.csv, '')
  assert.ok(result.lineas.length > 0)
})

test('export: cada nulo, moneda no EUR y campos vacíos se bloquean, nunca se inventa cero', () => {
  for (const field of ['nif', 'numero', 'proveedor', 'fecha', 'base', 'iva', 'total', 'moneda'] as const) {
    const result = notReady(view({ documentos: [document('d1', {}, { [field]: null })] }), /Excluido/)
    assert.equal(result.lineas.length, 0, `${field} null`)
  }
  for (const patch of [{ nif: '---' }, { numero: '' }, { proveedor: '  ' }, { moneda: 'USD' },
    { base: 100.001 }, { total: Number.NaN }, { fecha: '2026-12-32' }])
    assert.equal(notReady(view({ documentos: [document('d1', {}, patch)] }), /Excluido/).lineas.length, 0)
})

test('export: solo LEIDA sin incidencias, copias y existentes quedan visibles y nunca contabilizan', () => {
  assert.equal(notReady(view({ documentos: [document('d1', { estado: 'REVISAR' })] }), /revisión/).lineas.length, 0)
  assert.equal(notReady(view({ documentos: [document('d1', {}, { incidencias: ['OCR inseguro'] })] }), /OCR inseguro/).lineas.length, 0)
  assert.equal(notReady(view({ documentos: [document('d1', { duplicadoDe: 'original' })] }), /duplicado/).lineas.length, 0)
  const mixed = view({ documentos: [document('a'), document('b', {}, { numero: 'G/2026/002' })],
    existentes: [existing('f1', { numero: 'G/2026/002', itemId: 'item-b' })] })
  const preview = prepareM9Export(mixed, cuentas)
  assert.equal(preview.listo, true)
  assert.equal(preview.lineas.length, 3)
  assert.match(preview.incidencias.join('\n'), /ya existente/)
})

test('export: tasa derivada 4/10/21, IVA cero explícito, nunca tipo por defecto', () => {
  for (const rate of [4, 10, 21, 0]) {
    const result = prepareM9Export(view({ documentos: [document('d1', {}, { iva: rate, total: 100 + rate })] }), cuentas)
    assert.equal(result.listo, true, `IVA ${rate}`)
    assert.equal(result.lineas.length, rate === 0 ? 2 : 3)
  }
  assert.equal(notReady(view({ documentos: [document('d1', {}, { iva: 5, total: 105 })] }), /tasa/).lineas.length, 0)
  assert.equal(notReady(view({ documentos: [document('d1', {}, { iva: 20.99, total: 120.99 })] }), /tasa/).lineas.length, 0)
  assert.equal(notReady(view({ documentos: [document('d1', {}, { iva: -21, total: 79 })] }), /tasa/).lineas.length, 0)
  assert.equal(notReady(view({ documentos: [document('d1', {}, { base: 0.05, iva: 0.01, total: 0.06,
    lineas: [{ descripcion: 'Servicio mínimo', importe: 0.05 }] })] }), /tasa/).lineas.length, 0)
})

test('export: céntimos fiscales exactos, nunca compensación de discrepancias o retenciones', () => {
  const rounded = prepareM9Export(view({ documentos: [document('d1', {}, { base: 10.01, iva: 2.1, total: 12.11,
    lineas: [{ descripcion: 'Servicio', importe: 10.01 }] })] }), cuentas)
  assert.equal(rounded.listo, true)
  for (const total of [106, 120.99, 122]) {
    const result = notReady(view({ documentos: [document('d1', {}, { total })] }), /posibles retenciones/)
    assert.equal(result.lineas.length, 0)
  }
})

test('export: líneas literales verificables, ninguna línea o importe nulo/ficticio', () => {
  for (const lineas of [[], [{ descripcion: 'Servicio', importe: null }], [{ descripcion: '', importe: 100 }],
    [{ descripcion: 'Servicio', importe: 99.99 }], [{ descripcion: 'Servicio', importe: 100.001 }]])
    assert.equal(notReady(view({ documentos: [document('d1', {}, { lineas })] }), /líneas/i).lineas.length, 0)
  const multiple = prepareM9Export(view({ documentos: [document('d1', {}, {
    lineas: [{ descripcion: 'Servicio A', importe: 60 }, { descripcion: 'Servicio B', importe: 40 }],
  })] }), cuentas)
  assert.equal(multiple.listo, true)
})

test('export: cuentas explícitas dígitos estrictos sin defaults ni coerción', () => {
  for (const field of ['proveedores', 'compras', 'iva'] as const) for (const value of ['', ' 4000000', '400.0000', '=4000000', '-4000000', '400abc']) {
    const result = notReady(view(), /Cuenta.*inválida/, { ...cuentas, [field]: value })
    assert.equal(result.lineas.length, 0)
  }
})

test('export: CSV protege fórmulas y escapa comillas, punto y coma y saltos de línea vía A3', () => {
  for (const numero of ['=HYPERLINK("https://invalid.test")', '+SUM(1;2)', '-1+2', '@SUM(1;2)', ' \t=CMD()']) {
    const result = prepareM9Export(view({ documentos: [document('d1', {}, { numero,
      proveedor: 'Proveedor "literal";sin red\nsegunda línea' })] }), cuentas)
    assert.ok(result.lineas.length > 0)
    assert.ok(result.lineas.every(line => line.documento.startsWith("'")))
    assert.match(result.incidencias.join('\n'), /fórmula/)
    const concept = result.lineas[0].concepto.slice(0, 60).replace(/"/g, '""')
    assert.ok(result.csv.includes(concept))
    assert.ok(result.csv.startsWith('\uFEFF'))
  }
  const escaped = prepareM9Export(view({ documentos: [document('d1', {}, { numero: 'G-1',
    proveedor: 'Proveedor "literal";sin red\nsegunda línea' })] }), cuentas)
  assert.ok(escaped.csv.includes('""literal"";sin red\nsegunda línea'))
})

test('export: defensa adicional ante vista manipulada con otra empresa y duplicados', () => {
  const result = view()
  const forged = { ...result, documentos: [result.documentos[0], { ...result.documentos[0],
    documento: document('other', { empresa: 'vola' }) }] }
  notReady(forged, /otra empresa/)
  const duplicate = { ...result, documentos: [result.documentos[0], { ...result.documentos[0],
    documento: document('z') }] }
  const preview = prepareM9Export(duplicate, cuentas)
  assert.equal(preview.lineas.length, 3)
  assert.match(preview.incidencias.join('\n'), /duplicado/)
})

test('invalid month y cero asientos jamás están listos', () => {
  const invalid = view({ mes: '2026-13' })
  assert.equal(invalid.incompleto, true)
  assert.deepEqual(invalid.documentos, [])
  assert.deepEqual(invalid.faltantes, [])
  assert.equal(notReady(invalid, /Periodo inválido/).csv, '')
  assert.equal(notReady(view({ documentos: [] }), /ningún asiento/).lineas.length, 0)
})

test('núcleo local puro: sin imports de DB/red ni llamadas de escritura/confirmación', () => {
  const source = readFileSync(`${process.cwd()}/lib/finanzas/m9-core.ts`, 'utf8')
  assert.doesNotMatch(source, /from\s+['"][^'"]*(?:prisma|graph|db|store|axios|undici|https?)/i)
  assert.doesNotMatch(source, /\b(?:fetch|writeFile|appendFile|execute_sql|apply_migration)\s*\(/)
  assert.doesNotMatch(source, /\b(?:conciliado|encendido)\s*=\s*true/)
})
