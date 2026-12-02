import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import {
  calcularPersonalLibroIsp, PersonalInputError,
  type EntradaPersonal, type MesPersonal, type ContratoPersonal, type LineaPersonal,
} from '../lib/rentabilidad/isp-libro-personal'

// Todos los importes son fixtures arbitrarias, no nóminas ni datos de personas reales.
const scope = 'TELECOM_INTERNET_OPERADORES' as const
const contract = (clienteId: string, contratoId = clienteId, fechaBaja: string | null = null): ContratoPersonal =>
  ({ clienteId, contratoId, fechaBaja, ambito: scope })
const line = (clienteId: string, base = '100', margin: string | null = '40', lineaId = clienteId): LineaPersonal =>
  ({ clienteId, lineaId, ambito: scope, baseFacturadaCentimos: base, margenContribucionCentimos: margin })
const month = (patch: Partial<MesPersonal> = {}): MesPersonal => ({
  mes: '2026-11', costeDavidCentimos: '1000', costeEsteveCentimos: '100', porcentajeDavidYaDraxton: '9',
  bolsaPersonalYaIncluidaEnContribucion: false, lineas: [line('a')], ...patch,
})
const input = (patch: Partial<MesPersonal> = {}, contratos = [contract('a')]): EntradaPersonal =>
  ({ contratos, meses: [month(patch)] })
const first = (value: EntradaPersonal) => calcularPersonalLibroIsp(value).meses[0]
const error = (code: string) => (e: unknown) => e instanceof PersonalInputError && e.code === code && e.message === code
const sum = (values: readonly string[]) => values.reduce((s, v) => s + BigInt(v), BigInt(0))

test('mixto: mitad base mensual más mitad contratos, conservación y contribución intacta', () => {
  const entrada = input({ lineas: [line('a', '300', '240'), line('b', '100', '80')] },
    [contract('a', 'a1'), contract('b', 'b1'), contract('b', 'b2'), contract('b', 'b3')])
  const result = first(entrada)
  assert.equal(result.estado, 'CALCULADO')
  assert.equal(result.clientes[0].personalImputadoCentimos, result.clientes[1].personalImputadoCentimos)
  assert.equal(result.totales.bolsaPersonalCentimos, ((BigInt(1000) * BigInt(91) / BigInt(100)) + BigInt(100)).toString())
  assert.equal(sum(result.clientes.map(c => c.personalImputadoCentimos!)).toString(), result.totales.bolsaPersonalCentimos)
  assert.equal(result.totales.margenContribucionCentimos, (BigInt(240) + BigInt(80)).toString())
  assert.equal(result.totales.margenDespuesPersonalCentimos,
    (BigInt(240) + BigInt(80) - BigInt(result.totales.bolsaPersonalCentimos!)).toString())
  assert.equal(result.totales.personalSinImputarCentimos, '0')
})

test('sin factura cobra eje contratos; sin contrato cobra eje base; sin ambos cero', () => {
  const entrada: EntradaPersonal = { clientes: [{ clienteId: 'sin-ambos' }], contratos: [contract('sin-factura')],
    meses: [month({ lineas: [line('sin-contrato')] })] }
  const result = first(entrada)
  const by = new Map(result.clientes.map(c => [c.clienteId, c]))
  assert.equal(by.get('sin-factura')!.personalImputadoCentimos, by.get('sin-contrato')!.personalImputadoCentimos)
  assert.equal(by.get('sin-ambos')!.personalImputadoCentimos, '0')
  assert.equal(by.get('sin-ambos')!.margenDespuesPersonalCentimos, '0')
  assert.equal(result.estado, 'CALCULADO')
})

test('ámbito: Internet Draxton Europa y Asia incluidos; externalización excluida incluso en cliente mixto', () => {
  const entrada = input({ lineas: [line('a'),
    { ...line('europa'), ambito: 'INTERNET_DRAXTON_EUROPA' },
    { ...line('asia'), ambito: 'INTERNET_DRAXTON_ASIA' },
    { ...line('a', '-99999', '-99999', 'external-mixto'), ambito: 'EXTERNALIZACION_DRAXTON' },
    { ...line('external'), ambito: 'EXTERNALIZACION_DRAXTON' },
    { ...line('fuera'), ambito: 'FUERA_AMBITO' }], },
  [contract('a'), { ...contract('europa'), ambito: 'INTERNET_DRAXTON_EUROPA' },
    { ...contract('asia'), ambito: 'INTERNET_DRAXTON_ASIA' },
    { ...contract('a', 'external-mixto'), ambito: 'EXTERNALIZACION_DRAXTON' },
    { ...contract('external'), ambito: 'EXTERNALIZACION_DRAXTON' }])
  const r = first(entrada)
  assert.deepEqual(r.clientes.map(c => c.clienteId), ['a', 'asia', 'europa'])
  assert.equal(r.totales.baseFacturadaCentimos, (BigInt(100) * BigInt(3)).toString())
  assert.equal(r.totales.margenContribucionCentimos, (BigInt(40) * BigInt(3)).toString())
  assert.equal(r.estado, 'CALCULADO')
})

for (const percentage of ['0', '9', '17', '100', '9.125', 9, 25.5]) test('porcentaje Draxton se lee del input: ' + percentage, () => {
  const r = first(input({ porcentajeDavidYaDraxton: percentage, costeDavidCentimos: '80000', costeEsteveCentimos: '123' }))
  const [whole, decimals = ''] = String(percentage).split('.')
  const scale = BigInt(10) ** BigInt(decimals.length)
  const p = BigInt(whole) * scale + BigInt(decimals || '0')
  const den = BigInt(100) * scale
  const expected = (BigInt(80000) * (den - p) + BigInt(123) * den + den / BigInt(2)) / den
  assert.equal(r.totales.bolsaPersonalCentimos, expected.toString())
})
for (const percentage of ['-1', '100.01', 101, -0.1, NaN, Infinity, '', '9%', '1e1', ' 9', {}, '0.12345678901234567890123456789012345678901']) {
  test('porcentaje fuera de contrato se rechaza sin filtrar input', () => {
    assert.throws(() => first(input({ porcentajeDavidYaDraxton: percentage as any })), error('PORCENTAJE_DRAXTON_INVALIDO'))
  })
}

for (const patch of [
  { costeDavidCentimos: null }, { costeEsteveCentimos: null },
  { costeDavidCentimos: undefined }, { costeEsteveCentimos: undefined },
  { costeDavidCentimos: null, costeEsteveCentimos: null },
]) test('costes ausentes quedan pendientes/nulos, no cero ni parciales', () => {
  const r = first(input(patch))
  assert.equal(r.estado, 'PENDIENTE')
  assert.ok(r.motivosPendiente.includes('COSTES_PERSONAL_INCOMPLETOS'))
  assert.equal(r.totales.bolsaPersonalCentimos, null)
  assert.equal(r.totales.personalImputadoCentimos, null)
  assert.equal(r.clientes[0].personalImputadoCentimos, null)
  assert.equal(r.clientes[0].margenContribucionCentimos, '40')
  assert.equal(r.clientes[0].margenDespuesPersonalCentimos, null)
})

test('porcentaje ausente no usa el porcentaje habitual como valor implícito', () => {
  const r = first(input({ porcentajeDavidYaDraxton: undefined }))
  assert.equal(r.estado, 'PENDIENTE')
  assert.ok(r.motivosPendiente.includes('PORCENTAJE_DRAXTON_PENDIENTE'))
  assert.equal(r.totales.bolsaPersonalCentimos, null)
})

// De las 49 pruebas originales sólo cambian dos expectativas: negativo calculable y eje vacío pendiente aun con bolsa cero.
test('base neta negativa conserva ingresos y contribución; pesos firmados calculados', () => {
  const r = first(input({ lineas: [line('a', '100', '80'), line('b', '-30', '-40')] }, [contract('a'), contract('b')]))
  assert.equal(r.estado, 'CALCULADO')
  assert.deepEqual(r.motivosPendiente, [])
  assert.equal(r.totales.baseFacturadaCentimos, (BigInt(100) - BigInt(30)).toString())
  assert.equal(r.totales.margenContribucionCentimos, (BigInt(80) - BigInt(40)).toString())
  assert.equal(r.clientes.find(c => c.clienteId === 'b')!.baseFacturadaCentimos, '-30')
  assert.deepEqual(r.clientes.map(c => c.personalImputadoCentimos), ['974', '36'])
  assert.equal(r.totales.personalImputadoCentimos, r.totales.bolsaPersonalCentimos)
  assert.equal(r.totales.personalSinImputarCentimos, '0')
  assert.equal(r.totales.margenDespuesPersonalCentimos, '-970')
})

test('negativo simple: imputación negativa literal, sin clamp, abs ni renormalizar 50/50', () => {
  const r = first(input({ costeDavidCentimos: '0', costeEsteveCentimos: '100',
    lineas: [line('a', '200', '80'), line('b', '-100', '-40')] }, [contract('a')]))
  assert.equal(r.estado, 'CALCULADO')
  assert.deepEqual(r.clientes.map(c => [c.personalImputadoCentimos, c.margenDespuesPersonalCentimos]),
    [['150', '-70'], ['-50', '10']])
  assert.equal(r.totales.baseFacturadaCentimos, '100')
  assert.equal(r.totales.margenContribucionCentimos, '40')
  assert.equal(r.totales.personalImputadoCentimos, '100')
  assert.equal(r.totales.personalSinImputarCentimos, '0')
})

test('base total y global negativas: proporción firmada válida también con denominador original negativo', () => {
  const r = calcularPersonalLibroIsp({ contratos: [contract('a'), contract('b')], meses: [
    month({ costeDavidCentimos: '0', costeEsteveCentimos: '100', lineas: [line('a', '100'), line('b', '-200')] }),
    month({ mes: '2026-12', costeDavidCentimos: '0', costeEsteveCentimos: '100',
      lineas: [line('a', '-200'), line('b', '100')] }),
  ] })
  assert.equal(r.estado, 'CALCULADO')
  assert.deepEqual(r.meses.map(m => m.clientes.map(c => c.personalImputadoCentimos)), [['-25', '125'], ['125', '-25']])
  assert.equal(r.global.baseFacturadaCentimos, '-200')
  assert.equal(r.global.bolsaPersonalCentimos, '200')
  assert.equal(r.global.personalImputadoCentimos, '200')
  assert.equal(r.global.personalSinImputarCentimos, '0')
  assert.equal(r.global.margenContribucionCentimos, '160')
  assert.equal(r.global.margenDespuesPersonalCentimos, '-40')
})

test('abono que deja neto negativo entre varios clientes: cuotas exactas y restos mayores firmados', () => {
  const r = first(input({ costeDavidCentimos: '0', costeEsteveCentimos: '101', lineas: [
    line('a', '100', '80', 'cargo'), line('a', '-200', '-160', 'abono'),
    line('b', '300', '240'), line('c', '100', '80'),
  ] }, [contract('a'), contract('b'), contract('c', 'c1'), contract('c', 'c2')]))
  assert.equal(r.estado, 'CALCULADO')
  // Cuotas -101/24, 505/8, 505/12; floors -5, 63, 42, céntimo restante para a.
  assert.deepEqual(r.clientes.map(c => [c.baseFacturadaCentimos, c.personalImputadoCentimos]),
    [['-100', '-4'], ['300', '63'], ['100', '42']])
  assert.deepEqual(r.clientes.map(c => c.margenContribucionCentimos), ['-80', '240', '80'])
  assert.equal(r.totales.baseFacturadaCentimos, '300')
  assert.equal(r.totales.margenContribucionCentimos, '240')
  assert.equal(r.totales.personalImputadoCentimos, '101')
  assert.equal(r.totales.margenDespuesPersonalCentimos, '139')
})

test('bolsa de un céntimo con varias cuotas negativas usa floor Euclídeo, no truncamiento BigInt', () => {
  const r = first(input({ costeDavidCentimos: '0', costeEsteveCentimos: '1',
    lineas: [line('c', '210'), line('b', '-100'), line('a', '-100')] },
    [contract('c'), contract('b'), contract('a')]))
  // Cuotas -29/6, -29/6, 32/3: floors -5, -5, 10; c recibe el céntimo restante.
  assert.equal(r.estado, 'CALCULADO')
  assert.deepEqual(r.clientes.map(c => c.personalImputadoCentimos), ['-5', '-5', '11'])
  assert.equal(sum(r.clientes.map(c => c.personalImputadoCentimos!)), BigInt(1))
  assert.equal(r.totales.personalSinImputarCentimos, '0')
})

test('empate de restos firmados se resuelve por clienteId incluso con base total negativa', () => {
  const entrada = input({ costeDavidCentimos: '0', costeEsteveCentimos: '1',
    lineas: [line('b', '-5'), line('a', '3')] }, [contract('b'), contract('a')])
  const r = first(entrada)
  // Cuotas -1/2 y 3/2: mismo resto 1/2, el céntimo va a a, no al primer input.
  assert.deepEqual(r.clientes.map(c => [c.clienteId, c.personalImputadoCentimos]), [['a', '0'], ['b', '1']])
  assert.deepEqual(r, first({ ...entrada, contratos: [...entrada.contratos].reverse(),
    meses: entrada.meses.map(m => ({ ...m, lineas: [...m.lineas].reverse() })) }))
})

test('abonos se netean sin abs ni clamp si el cliente no queda neto negativo', () => {
  const r = first(input({ lineas: [line('a', '100', '80', 'cargo'), line('a', '-30', '-40', 'abono')] }))
  assert.equal(r.estado, 'CALCULADO')
  assert.equal(r.totales.baseFacturadaCentimos, (BigInt(100) - BigInt(30)).toString())
  assert.equal(r.totales.margenContribucionCentimos, (BigInt(80) - BigInt(40)).toString())
})

test('vigencia usa null explícito: no estado, fechaAlta, facturas ni reconstrucción histórica', () => {
  const entrada = input({ lineas: [line('a'), line('b')] }, [
    { ...contract('a'), fechaAlta: '2099-01-01', activo: false } as any,
    contract('b', 'b', '2027-01-01'),
  ])
  const r = first(entrada)
  // b tiene fechaBaja: cuenta cero en el eje contratos aunque el mes sea anterior.
  const bolsa = BigInt(r.totales.bolsaPersonalCentimos!)
  const bExpected = bolsa / BigInt(4)
  assert.equal(BigInt(r.clientes.find(c => c.clienteId === 'b')!.personalImputadoCentimos!), bExpected)
  assert.equal(r.estado, 'CALCULADO')
  entrada.meses = [month({ mes: '2026-01', lineas: [line('a'), line('b')] })]
  assert.equal(first(entrada).clientes[1].personalImputadoCentimos, bExpected.toString())
})

test('fechaBaja ausente no se convierte en null ni prueba vigencia', () => {
  const r = first(input({}, [{ ...contract('a'), fechaBaja: undefined } as any]))
  assert.equal(r.estado, 'PENDIENTE')
  assert.ok(r.motivosPendiente.includes('FECHA_BAJA_NO_ACREDITADA'))
  assert.equal(r.clientes[0].personalImputadoCentimos, null)
})

for (const config of [
  { entry: input({ lineas: [] }), reason: 'EJE_FACTURACION_SIN_BASE' },
  { entry: input({}, []), reason: 'EJE_CONTRATOS_SIN_VIGENTES' },
  { entry: input({ lineas: [] }, []), reason: 'EJE_CONTRATOS_SIN_VIGENTES' },
]) test('eje completo sin denominador deja bolsa pendiente, no inventa renormalización', () => {
  const r = first(config.entry)
  assert.equal(r.estado, 'PENDIENTE')
  assert.ok(r.motivosPendiente.includes(config.reason as any))
  assert.equal(r.totales.personalImputadoCentimos, null)
  assert.equal(r.totales.personalSinImputarCentimos, r.totales.bolsaPersonalCentimos)
})

test('costes cero acreditados no son costes missing; eje vacío sigue pendiente porque la división no existe', () => {
  const valid = first(input({ costeDavidCentimos: '0', costeEsteveCentimos: BigInt(0) }))
  assert.equal(valid.estado, 'CALCULADO')
  assert.equal(valid.totales.personalImputadoCentimos, '0')
  const r = first(input({ costeDavidCentimos: '0', costeEsteveCentimos: BigInt(0), lineas: [] }, []))
  assert.equal(r.estado, 'PENDIENTE')
  assert.deepEqual(r.motivosPendiente, ['EJE_CONTRATOS_SIN_VIGENTES', 'EJE_FACTURACION_SIN_BASE'])
  assert.equal(r.motivosPendiente.includes('COSTES_PERSONAL_INCOMPLETOS'), false)
  assert.equal(r.totales.bolsaPersonalCentimos, '0')
  assert.equal(r.totales.personalImputadoCentimos, null)
  assert.equal(r.totales.personalSinImputarCentimos, '0')
})

test('bases firmadas que se cancelan no permiten división ni reparto aunque existan contratos', () => {
  const r = first(input({ lineas: [line('a', '100'), line('b', '-100')] }, [contract('a'), contract('b')]))
  assert.equal(r.estado, 'PENDIENTE')
  assert.deepEqual(r.motivosPendiente, ['EJE_FACTURACION_SIN_BASE'])
  assert.equal(r.totales.baseFacturadaCentimos, '0')
  assert.equal(r.totales.personalImputadoCentimos, null)
  assert.equal(r.totales.personalSinImputarCentimos, r.totales.bolsaPersonalCentimos)
  assert.equal(r.totales.margenContribucionCentimos, '80')
})

test('bolsa cero con pesos firmados válidos calcula cero sin bloquear bases negativas', () => {
  const r = first(input({ costeDavidCentimos: '0', costeEsteveCentimos: '0',
    lineas: [line('a', '100'), line('b', '-200')] }, [contract('a'), contract('b')]))
  assert.equal(r.estado, 'CALCULADO')
  assert.equal(r.totales.bolsaPersonalCentimos, '0')
  assert.deepEqual(r.clientes.map(c => c.personalImputadoCentimos), ['0', '0'])
  assert.equal(r.totales.personalImputadoCentimos, '0')
})

test('redondeo único de bolsa al céntimo, empate arriba; no redondea componentes antes', () => {
  const r = first(input({ costeDavidCentimos: '1', costeEsteveCentimos: '0', porcentajeDavidYaDraxton: '50' }))
  assert.equal(r.totales.bolsaPersonalCentimos, '1')
  assert.equal(first(input({ costeDavidCentimos: '1', costeEsteveCentimos: '0', porcentajeDavidYaDraxton: '50.0001' })).totales.bolsaPersonalCentimos, '0')
})

test('restos mayores deterministas, conserva hasta bolsa de un céntimo sin asignar a inactivos', () => {
  const r = first({ clientes: [{ clienteId: '0-inactivo' }], contratos: [contract('c'), contract('b'), contract('a')],
    meses: [month({ costeDavidCentimos: '0', costeEsteveCentimos: '1', lineas: [line('c'), line('b'), line('a')] })] })
  assert.deepEqual(r.clientes.map(c => [c.clienteId, c.personalImputadoCentimos]),
    [['0-inactivo', '0'], ['a', '1'], ['b', '0'], ['c', '0']])
  assert.equal(sum(r.clientes.map(c => c.personalImputadoCentimos!)).toString(), r.totales.bolsaPersonalCentimos)
})

test('BigInt exacto fuera del rango seguro de Number y porcentajes decimales largos', () => {
  const huge = BigInt(10) ** BigInt(35) + BigInt(7)
  const percentage = '9.0000000000000000000000000000000000000001'
  const r = first(input({ costeDavidCentimos: huge, costeEsteveCentimos: huge,
    porcentajeDavidYaDraxton: percentage, lineas: [line('a', huge.toString()), line('b', (huge + BigInt(1)).toString())] },
    [contract('a'), contract('b')]))
  assert.equal(r.estado, 'CALCULADO')
  assert.equal(sum(r.clientes.map(c => c.personalImputadoCentimos!)).toString(), r.totales.bolsaPersonalCentimos)
  assert.equal(r.totales.baseFacturadaCentimos, (huge * BigInt(2) + BigInt(1)).toString())
})

test('matriz sintética: céntimos conservados, pesos nulos cero, cuotas enteras no negativas', () => {
  for (let size = 1; size <= 17; size++) for (let bag = 0; bag <= 31; bag++) {
    const ids = Array.from({ length: size }, (_, i) => `cliente-${String(i).padStart(2, '0')}`)
    const r = first(input({ costeDavidCentimos: '0', costeEsteveCentimos: String(bag),
      lineas: ids.map((key, i) => line(key, String(i + 1))) }, ids.map(key => contract(key))))
    assert.equal(r.estado, 'CALCULADO')
    assert.equal(sum(r.clientes.map(c => c.personalImputadoCentimos!)), BigInt(bag))
    assert.ok(r.clientes.every(c => BigInt(c.personalImputadoCentimos!) >= BigInt(0)))
    assert.equal(r.totales.personalSinImputarCentimos, '0')
  }
})

test('propiedad firmada: conservación, floor/cuota, restos mayores, orden y entrada inmutable', () => {
  const templates = [[-11, -7, 19, 0], [-5, 9, -13, 0], [-2, -3, -7, 0], [2, 3, 7, 0], [-1, 1, 4, 0], [3, 3, -2, 0]]
  const profiles = [[1, 1, 1, 0], [0, 2, 1, 0], [3, 0, 0, 0], [0, 0, 2, 0]]
  const ids = ['a', 'b', 'c', 'd']
  for (const bases of templates) for (const counts of profiles) for (const sign of [-1, 1]) for (let bag = 0; bag <= 31; bag++) {
    const signedBases = bases.map(b => BigInt(b) * BigInt(sign))
    const entrada = input({ costeDavidCentimos: '0', costeEsteveCentimos: String(bag),
      lineas: ids.map((key, i) => line(key, signedBases[i].toString())) },
      ids.flatMap((key, i) => Array.from({ length: counts[i] }, (_, j) => contract(key, `${key}-${j}`))))
    entrada.clientes = [{ clienteId: '0-inactivo' }, ...ids.map(clienteId => ({ clienteId }))]
    const snapshot = JSON.stringify(entrada)
    const r = first(entrada)
    assert.equal(r.estado, 'CALCULADO')
    assert.deepEqual(r.clientes.map(c => c.clienteId), ['0-inactivo', ...ids])
    assert.equal(sum(r.clientes.map(c => c.personalImputadoCentimos!)), BigInt(bag))
    assert.equal(r.totales.personalSinImputarCentimos, '0')
    assert.equal(r.clientes[0].personalImputadoCentimos, '0')
    assert.equal(r.clientes.find(c => c.clienteId === 'd')!.personalImputadoCentimos, '0')
    assert.equal(BigInt(r.totales.margenDespuesPersonalCentimos!), BigInt(r.totales.margenContribucionCentimos!) - BigInt(bag))
    const totalBase = signedBases.reduce((s, b) => s + b, BigInt(0))
    const totalContracts = BigInt(counts.reduce((s, c) => s + c, 0))
    const normalizer = totalBase < BigInt(0) ? -BigInt(1) : BigInt(1)
    const denominator = BigInt(2) * totalBase * totalContracts * normalizer
    const quotas = r.clientes.map(row => {
      const i = ids.indexOf(row.clienteId)
      const numerator = i < 0 ? BigInt(0) : BigInt(bag) *
        (signedBases[i] * totalContracts + BigInt(counts[i]) * totalBase) * normalizer
      // Oráculo: residuo Euclídeo no negativo y división exacta de numerator - remainder.
      const remainder = ((numerator % denominator) + denominator) % denominator
      const floor = (numerator - remainder) / denominator
      const amount = BigInt(row.personalImputadoCentimos!)
      assert.ok(amount === floor || amount === floor + BigInt(1))
      return { clienteId: row.clienteId, floor, remainder, increment: amount - floor }
    })
    assert.equal(quotas.reduce((s, q) => s + q.increment, BigInt(0)),
      BigInt(bag) - quotas.reduce((s, q) => s + q.floor, BigInt(0)))
    for (const chosen of quotas.filter(q => q.increment === BigInt(1))) {
      assert.ok(chosen.remainder > BigInt(0))
      for (const other of quotas.filter(q => q.increment === BigInt(0)))
        assert.ok(chosen.remainder > other.remainder ||
          (chosen.remainder === other.remainder && chosen.clienteId < other.clienteId))
    }
    assert.deepEqual(r, first({ clientes: [...entrada.clientes].reverse(), contratos: [...entrada.contratos].reverse(),
      meses: entrada.meses.map(m => ({ ...m, lineas: [...m.lineas].reverse() })) }))
    assert.equal(JSON.stringify(entrada), snapshot)
  }
})

test('BigInt firmado con cancelación de bases enormes conserva la bolsa y la contribución', () => {
  const huge = BigInt(10) ** BigInt(60) + BigInt(7)
  const r = first(input({ costeDavidCentimos: '0', costeEsteveCentimos: '1',
    lineas: [line('a', (huge + BigInt(1)).toString()), line('b', (-huge).toString())] }, [contract('a'), contract('b')]))
  assert.equal(r.estado, 'CALCULADO')
  assert.equal(r.totales.baseFacturadaCentimos, '1')
  assert.ok(BigInt(r.clientes[0].personalImputadoCentimos!) > BigInt(Number.MAX_SAFE_INTEGER))
  assert.ok(BigInt(r.clientes[1].personalImputadoCentimos!) < -BigInt(Number.MAX_SAFE_INTEGER))
  assert.equal(sum(r.clientes.map(c => c.personalImputadoCentimos!)), BigInt(1))
  assert.equal(r.totales.margenContribucionCentimos, '80')
  assert.equal(r.totales.margenDespuesPersonalCentimos, '79')
})

test('determinismo ante reordenación de meses, líneas, contratos y catálogo; input inmutable', () => {
  const entrada: EntradaPersonal = { clientes: [{ clienteId: 'z' }, { clienteId: 'x' }],
    contratos: [contract('b'), contract('a')], meses: [month({ mes: '2026-12', lineas: [line('b'), line('a')] }),
      month({ lineas: [line('a'), line('b')] })] }
  const snapshot = JSON.stringify(entrada)
  const one = calcularPersonalLibroIsp(entrada)
  const two = calcularPersonalLibroIsp({ clientes: [...entrada.clientes!].reverse(), contratos: [...entrada.contratos].reverse(),
    meses: [...entrada.meses].reverse().map(m => ({ ...m, lineas: [...m.lineas].reverse() })) })
  assert.deepEqual(one, two)
  assert.equal(JSON.stringify(entrada), snapshot)
  assert.equal(one.global.personalImputadoCentimos, sum(one.meses.map(m => m.totales.bolsaPersonalCentimos!)).toString())
})

test('multi-mes: nómina ausente sólo bloquea su mes y el global no convierte missing en cero', () => {
  const r = calcularPersonalLibroIsp({ contratos: [contract('a')], meses: [month(), month({ mes: '2026-12', costeDavidCentimos: null })] })
  assert.equal(r.meses[0].estado, 'CALCULADO')
  assert.equal(r.meses[1].estado, 'PENDIENTE')
  assert.equal(r.estado, 'PENDIENTE')
  assert.equal(r.global.bolsaPersonalCentimos, null)
  assert.equal(r.global.personalImputadoCentimos, null)
  assert.equal(r.global.margenContribucionCentimos, (BigInt(40) * BigInt(2)).toString())
})

test('no doble contabilización: entrada ya costeada bloquea segundo descuento y preserva contribución', () => {
  const r = first(input({ bolsaPersonalYaIncluidaEnContribucion: true }))
  assert.equal(r.estado, 'PENDIENTE')
  assert.ok(r.motivosPendiente.includes('PERSONAL_YA_CONTABILIZADO'))
  assert.equal(r.totales.margenContribucionCentimos, '40')
  assert.equal(r.totales.personalImputadoCentimos, null)
  assert.equal(r.totales.margenDespuesPersonalCentimos, null)
  assert.throws(() => first(input({ bolsaPersonalYaIncluidaEnContribucion: undefined as any })), error('CERTIFICACION_NO_DUPLICIDAD_PENDIENTE'))
})

test('contribución pendiente no se inventa; personal se reparte si sus inputs están completos', () => {
  const r = first(input({ lineas: [line('a', '100', null)] }))
  assert.equal(r.estado, 'PENDIENTE')
  assert.equal(r.totales.margenContribucionCentimos, null)
  assert.notEqual(r.totales.personalImputadoCentimos, null)
  assert.equal(r.totales.personalSinImputarCentimos, '0')
  assert.equal(r.totales.margenDespuesPersonalCentimos, null)
  assert.ok(r.motivosPendiente.includes('MARGEN_CONTRIBUCION_PENDIENTE'))
})

test('privacidad: salida por whitelist, no costes individuales, porcentajes, personal ni extras', () => {
  const entrada = input({ costeDavidCentimos: '12345678901', costeEsteveCentimos: '98765432109' }) as any
  entrada.meses[0].costeLorenaCentimos = 'PRIVADO_NO_PROCESAR'
  entrada.meses[0].salarios = 'PRIVADO_NO_PROCESAR'
  entrada.meses[0].lineas[0].password = 'PRIVADO_NO_PROCESAR'
  entrada.contratos[0].empleado = 'PRIVADO_NO_PROCESAR'
  const r = calcularPersonalLibroIsp(entrada)
  const text = JSON.stringify(r)
  for (const privateText of ['12345678901', '98765432109', 'PRIVADO_NO_PROCESAR', 'David', 'Esteve', 'Lorena', 'salario', 'password', 'porcentaje', 'contratoId', 'lineaId'])
    assert.equal(text.includes(privateText), false)
  assert.deepEqual(Object.keys(r).sort(), ['estado', 'global', 'meses'])
  assert.deepEqual(Object.keys(r.meses[0].clientes[0]).sort(), ['baseFacturadaCentimos', 'clienteId', 'estado',
    'margenContribucionCentimos', 'margenDespuesPersonalCentimos', 'mes', 'motivosPendiente', 'personalImputadoCentimos'].sort())
  delete entrada.meses[0].costeLorenaCentimos
  assert.deepEqual(r, calcularPersonalLibroIsp(entrada))
})

test('costes incompletos con bases firmadas no filtran el componente presente, extras ni reparto parcial', () => {
  const privateFixture = '123456789012345678901234567890123456789'
  for (const missing of ['costeDavidCentimos', 'costeEsteveCentimos'] as const) for (const value of [null, undefined]) {
    const entrada = input({ costeDavidCentimos: privateFixture, costeEsteveCentimos: privateFixture, [missing]: value,
      lineas: [line('a', '100', '80'), line('b', '-200', '-160')] }, [contract('a'), contract('b')]) as any
    entrada.meses[0].salarios = 'PRIVADO_NO_PROCESAR'
    entrada.meses[0].costeLorenaCentimos = 'PRIVADO_NO_PROCESAR'
    const r = calcularPersonalLibroIsp(entrada)
    assert.equal(r.estado, 'PENDIENTE')
    assert.deepEqual(r.meses[0].motivosPendiente, ['COSTES_PERSONAL_INCOMPLETOS'])
    assert.deepEqual(r.meses[0].clientes.map(c => c.personalImputadoCentimos), [null, null])
    for (const totals of [r.meses[0].totales, r.global]) {
      assert.equal(totals.baseFacturadaCentimos, '-100')
      assert.equal(totals.margenContribucionCentimos, '-80')
      assert.equal(totals.bolsaPersonalCentimos, null)
      assert.equal(totals.personalImputadoCentimos, null)
      assert.equal(totals.personalSinImputarCentimos, null)
      assert.equal(totals.margenDespuesPersonalCentimos, null)
    }
    const serialized = JSON.stringify(r)
    for (const secret of [privateFixture, 'PRIVADO_NO_PROCESAR', 'David', 'Esteve', 'Lorena', 'salario', 'porcentaje'])
      assert.equal(serialized.includes(secret), false)
  }
})

test('coste individual negativo se rechaza también si falta el otro, con error fijo sin fuga', () => {
  for (const missing of [null, undefined]) {
    assert.throws(() => first(input({ costeDavidCentimos: '-123456789', costeEsteveCentimos: missing })), error('COSTE_PERSONAL_NEGATIVO'))
    assert.throws(() => first(input({ costeDavidCentimos: missing, costeEsteveCentimos: '-987654321' })), error('COSTE_PERSONAL_NEGATIVO'))
  }
})

test('núcleo sin imports, BD, red, env, logs o valores por defecto de porcentaje', () => {
  const source = readFileSync(new URL('../lib/rentabilidad/isp-libro-personal.ts', import.meta.url), 'utf8')
  assert.equal(/\bimport\s|\brequire\s*\(|process\s*\.|console\s*\.|\bfetch\s*\(|\bprisma\b|\.env\b/.test(source), false)
  assert.equal(/\bnew\s+Date\s*\(\s*\)|\bDate\s*\.\s*now\s*\(/.test(source), false)
  assert.equal(/porcentajeDavidYaDraxton\s*(?:\?\?|\|\|)\s*['"]?9/.test(source), false)
})

test('validación: céntimos no aceptan floats/números, negativos de coste, duplicados ni fechas imposibles', () => {
  for (const v of ['10.1', '1e3', 100, '', 'DO_NOT_LEAK'])
    assert.throws(() => first(input({ costeDavidCentimos: v as any })), error('CENTIMOS_PERSONAL_INVALIDOS'))
  assert.throws(() => first(input({ costeDavidCentimos: '-1' })), error('COSTE_PERSONAL_NEGATIVO'))
  assert.throws(() => first(input({}, [contract('a'), contract('a')])), error('CONTRATO_PERSONAL_DUPLICADO'))
  assert.throws(() => first(input({ lineas: [line('a'), line('a')] })), error('LINEA_PERSONAL_DUPLICADA'))
  assert.throws(() => first(input({}, [contract('a', 'a', '2026-02-30')])), error('FECHA_BAJA_INVALIDA'))
  assert.throws(() => calcularPersonalLibroIsp({ contratos: [], meses: [month(), month()] }), error('MES_PERSONAL_DUPLICADO'))
})

test('cliente observado en otro mes aparece con cero si este mes no factura ni tiene vigente', () => {
  const r = calcularPersonalLibroIsp({ contratos: [contract('a')], meses: [
    month({ lineas: [line('a'), line('b')] }), month({ mes: '2026-12', lineas: [line('a')] }),
  ] })
  const absent = r.meses[1].clientes.find(c => c.clienteId === 'b')!
  assert.ok(absent)
  assert.equal(absent.baseFacturadaCentimos, '0')
  assert.equal(absent.personalImputadoCentimos, '0')
  assert.equal(absent.estado, 'CALCULADO')
})

test('sin ambos sigue a cero con costes faltantes, pero vigencia no acreditada no inventa cero', () => {
  const r = first({ clientes: [{ clienteId: 'inactivo' }], contratos: [
    contract('a'), { ...contract('desconocido'), fechaBaja: undefined } as any,
  ], meses: [month({ costeDavidCentimos: null })] })
  assert.equal(r.clientes.find(c => c.clienteId === 'inactivo')!.personalImputadoCentimos, '0')
  const unknown = r.clientes.find(c => c.clienteId === 'desconocido')!
  assert.equal(unknown.personalImputadoCentimos, null)
  assert.ok(unknown.motivosPendiente.includes('FECHA_BAJA_NO_ACREDITADA'))
})
