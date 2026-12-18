import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { readPaidInvoiceCollectionEvidence, PAID_INVOICES_DRAXTON_TAX_IDS } from '../lib/finanzas/paid-invoices-collection-db'
import type { B7ReadDatabase } from '../lib/finanzas/bank-invoicing-db'

type Row = Record<string, string | number | boolean | null>
type Fixtures = Record<string, Row[]>
const TODAY = '2026-12-18'
const source = readFileSync(resolve(__dirname, '../lib/finanzas/paid-invoices-collection-db.ts'), 'utf8')

/**
 * Execute the reader's actual SELECTs against isolated SQLite :memory: fixtures.
 * Only PostgreSQL scalar casts and CURRENT_DATE are translated. All joins,
 * predicates, LIMITs, unions and refund provenance execute as SQL, not a mock of
 * their expected result. No env, real database, Prisma, credentials or files.
 * This is not a PostgreSQL integration/guard test.
 */
const sqliteRunner = String.raw`
import sqlite3, json, re, sys
p = json.load(sys.stdin)
db = sqlite3.connect(':memory:')
db.row_factory = sqlite3.Row
db.create_function('b4_importe_bancario_centimos', 1, lambda n: round(n*100) if n is not None else None)
# This fixture has no C11 tables; model only PostgreSQL's catalog lookup.
db.create_function('to_regclass', 1, lambda name: None)
schemas = {
 'facturas_emitidas': 'id TEXT, fecha TEXT, estado TEXT, factura_isp_id INTEGER, serie TEXT, concepto TEXT, cif TEXT, proyecto_singular_id TEXT, origen_sistema TEXT, id_externo TEXT, importe_cobrado REAL, fecha_cobro TEXT',
 'facturas': 'id INTEGER, situacion TEXT, total TEXT, total_pendiente TEXT, remesa_id INTEGER, nif_cif TEXT, isp_gestion_id INTEGER, id_cliente INTEGER',
 'empresas_grupo_draxton': 'id TEXT, cliente_web_id INTEGER',
 'clientes_web': 'id INTEGER, isp_gestion_id TEXT',
 'remesas': 'id INTEGER, fecha TEXT, total_importe TEXT, numero_registros INTEGER, remesado BOOLEAN, contabilizado BOOLEAN, nombre TEXT',
 'conciliaciones_remesas': 'id TEXT, remesa_id INTEGER, estado TEXT, rechazos INTEGER, pendiente_abonar TEXT, movimiento_bancario_id TEXT, importe_cobrado TEXT, importe_movimiento TEXT',
 'movimientos_bancarios': 'id TEXT, fecha_operacion TEXT, importe REAL, duplicado_de_id TEXT, concepto TEXT',
 'sub_remesas_banco': 'id TEXT, conciliacion_id TEXT, cobrado BOOLEAN, num_recibos INTEGER, importe TEXT, movimiento_bancario_id TEXT',
 'devoluciones_remesas': 'id TEXT, factura_id INTEGER, remesa_id INTEGER, fecha_devolucion TEXT, importe TEXT, estado TEXT, numero_factura TEXT, fecha_cobro TEXT, importe_cobrado TEXT, movimiento_cobro_id TEXT',
 'asignaciones_devolucion_remesa_b6': 'id TEXT, factura_isp_id INTEGER, remesa_id INTEGER, vinculo_id TEXT, movimiento_id TEXT, importe_centimos INTEGER, estado TEXT, confirmada_por_id INTEGER, confirmada_at TEXT',
 'vinculos_movimiento_documento': 'id TEXT, movimiento_id TEXT, documento_conciliable_id TEXT, operacion_creacion_id TEXT, importe_centimos INTEGER, activo BOOLEAN, tipo_linea TEXT',
 'documentos_conciliables': 'id TEXT, remesa_id INTEGER, activo BOOLEAN, tipo TEXT',
 'operaciones_justificacion_b4': 'id TEXT, estado TEXT, revertida_at TEXT',
 'estado_justificacion_movimientos': 'movimiento_id TEXT, estado TEXT',
 'facturas_contratos_draxton': 'factura_id INTEGER, contrato_draxton_id TEXT',
 'contratos_draxton': 'id TEXT, codigo_contrato TEXT',
 'proyectos_contratos_draxton': 'id TEXT, contrato_draxton_id TEXT',
 'rentabilidad_lineas': 'factura_isp_id INTEGER, codigo_contrato_isp TEXT'
}
for name, columns in schemas.items():
 db.execute('CREATE TABLE '+name+' ('+columns+')')
for table, rows in p['fixtures'].items():
 for row in rows:
  names = list(row.keys())
  db.execute('INSERT INTO '+table+' ('+','.join(names)+') VALUES ('+','.join('?' for _ in names)+')', [row[k] for k in names])
sql = re.sub(r'::(?:text|date|numeric|int)\b', '', p['sql'], flags=re.I)
sql = sql.replace('CURRENT_DATE', "'2026-12-18'")
rows = [dict(r) for r in db.execute(sql)]
# PostgreSQL bool columns are returned as booleans by Prisma, unlike SQLite.
for r in rows:
 for name in ('paid', 'draxton', 'draxtonCensus', 'invoiceCancelled', 'localPaid'):
  if name in r and r[name] is not None: r[name] = bool(r[name])
print(json.dumps(rows))
`
function database(fixtures: Fixtures) {
  const calls: string[] = []
  const db: B7ReadDatabase = {
    async $queryRawUnsafe<T>(sql: string): Promise<T> {
      calls.push(sql)
      assert.match(sql.trim(), /^SELECT\b/)
      assert.doesNotMatch(sql, /\b(?:INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|BEGIN|COMMIT|SET)\b/i)
      if (sql.startsWith("SELECT to_regclass('public.liquidaciones_confirming_documentales')")) {
        assert.match(sql.trim(), /LIMIT 1$/)
      } else {
        assert.match(sql.trim(), /LIMIT 25001$/)
      }
      assert.doesNotMatch(sql, /SELECT\s+\*|\b(?:ILIKE|LIKE)\b|fe\.id_externo|fe\.origen_sistema|fe\.importe_cobrado|fe\.fecha_cobro/)
      const child = spawnSync('python3', ['-c', sqliteRunner], { input: JSON.stringify({ fixtures, sql }), encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 })
      assert.equal(child.status, 0, child.stderr)
      return JSON.parse(child.stdout) as T
    },
  }
  return { db, calls }
}
function base(): Fixtures {
  return {
    facturas_emitidas: [{ id: 'fi-1', fecha: '2026-10-01', estado: 'EMITIDA', factura_isp_id: 1, serie: 'DRAX', concepto: 'Servicio sintético', cif: null, proyecto_singular_id: null }],
    facturas: [{ id: 1, situacion: 'PENDIENTE', total: '121.00', total_pendiente: '121.00', remesa_id: 10, nif_cif: null, isp_gestion_id: 101 }],
    remesas: [{ id: 10, fecha: '2026-10-02', total_importe: '121.00', numero_registros: 1, remesado: true, contabilizado: true, nombre: 'NO IDENTIDAD' }],
    conciliaciones_remesas: [], movimientos_bancarios: [], sub_remesas_banco: [], devoluciones_remesas: [],
  }
}
function direct(fixtures = base()): Fixtures {
  fixtures.conciliaciones_remesas = [{ id: 'c-1', remesa_id: 10, estado: 'CONCILIADA', rechazos: 0, pendiente_abonar: '0.00', movimiento_bancario_id: 'bank-1' }]
  fixtures.movimientos_bancarios = [{ id: 'bank-1', fecha_operacion: '2026-10-03', importe: 121, duplicado_de_id: null, concepto: 'Texto irrelevante' }]
  return fixtures
}
function subremittances(): Fixtures {
  const f = direct()
  f.remesas[0].total_importe = '242.00'; f.remesas[0].numero_registros = 2
  f.conciliaciones_remesas[0].movimiento_bancario_id = null
  f.movimientos_bancarios.push({ id: 'bank-2', fecha_operacion: '2026-10-04', importe: 121, duplicado_de_id: null })
  f.sub_remesas_banco = [
    { id: 's-1', conciliacion_id: 'c-1', cobrado: true, num_recibos: 1, importe: '121.00', movimiento_bancario_id: 'bank-1' },
    { id: 's-2', conciliacion_id: 'c-1', cobrado: true, num_recibos: 1, importe: '121.00', movimiento_bancario_id: 'bank-2' },
  ]
  return f
}
async function one(f: Fixtures) {
  const { db } = database(f)
  const rows = await readPaidInvoiceCollectionEvidence(db)
  assert.equal(rows.length, 1)
  return rows[0]
}
function returned(f: Fixtures, sourceId: number | null = 1) {
  f.devoluciones_remesas.push({ id: 'ret-1', factura_id: sourceId, remesa_id: 10, fecha_devolucion: '2026-10-05', importe: '121.00', estado: 'PENDIENTE', numero_factura: 'No se usa como identidad' })
  return f
}

test('contrato exportado, SELECTs acotados y snapshot ajeno sin Prisma/env/red/tx', async () => {
  const { db, calls } = database(base())
  const [e] = await readPaidInvoiceCollectionEvidence(db)
  assert.equal(calls.length, 5)
  assert.deepEqual(Object.keys(e).sort(), ['invoiceId', 'ispPaid', 'returned', 'remittancePaid', 'paymentDateISO', 'remittanceId', 'contractReferences', 'series', 'concept', 'draxton'].sort())
  assert.equal(e.remittanceId, '10'); assert.equal(e.series, 'DRAX'); assert.equal(e.concept, 'Servicio sintético')
  assert.equal(e.ispPaid, false); assert.equal(e.remittancePaid, false); assert.equal(e.paymentDateISO, null)
  assert.match(calls[0], /fe\.factura_isp_id = f\.id/); assert.match(calls[0], /f\.remesa_id = r\.id/)
  assert.match(calls[0], /f\.situacion AS "ispStatus"/)
  assert.doesNotMatch(source, /new PrismaClient|process\.env|\$transaction|from ['"].*prisma|fetch\(/)
  assert.equal(TODAY, '2026-12-18')
})

test('remesa cargada por FK bancaria exacta cobra sin estado FI ni ISP pagado', async () => {
  const e = await one(direct())
  assert.equal(e.remittancePaid, true); assert.equal(e.ispPaid, false); assert.equal(e.paymentDateISO, '2026-10-03')
  assert.equal(e.invalidReason, undefined)
})

test('ISP COBRADA real se normaliza, saldo cero no se interpreta por sí solo y FI editable no manda', async () => {
  const f = base(); f.facturas[0].situacion = ' cobrada '; f.facturas[0].total_pendiente = '0.00'
  const e = await one(f)
  assert.equal(e.ispPaid, true); assert.equal(e.remittancePaid, false); assert.equal(e.paymentDateISO, null)
  f.facturas[0].situacion = 'PENDIENTE'; f.facturas_emitidas[0].estado = 'COBRADA'; f.facturas_emitidas[0].importe_cobrado = 121
  assert.equal((await one(f)).ispPaid, false); assert.equal((await one(f)).localPaid, true)
  f.facturas[0].situacion = 'COBRADA'; f.facturas[0].total_pendiente = '0.01'
  assert.equal((await one(f)).invalidReason, 'INCONSISTENT_ISP_PAID_BALANCE')
})

test('ISP COBRADA coherente es prueba independiente aunque la remesa sólo tenga carga parcial', async () => {
  const f = direct(); f.facturas[0].situacion = 'COBRADA'; f.facturas[0].total_pendiente = '0.00'
  f.movimientos_bancarios[0].importe = 20
  const e = await one(f)
  assert.equal(e.ispPaid, true); assert.equal(e.remittancePaid, false); assert.equal(e.invalidReason, undefined)
  assert.equal(e.paymentDateISO, null)
})

test('no inventa FK por origenSistema/idExterno ni remesa por nombre, serie o importe', async () => {
  const f = direct(); f.facturas_emitidas[0].factura_isp_id = null
  f.facturas_emitidas[0].origen_sistema = 'ISPGestion'; f.facturas_emitidas[0].id_externo = '101'
  f.facturas[0].situacion = 'COBRADA'; f.facturas[0].total_pendiente = '0.00'; f.facturas_emitidas[0].concepto = 'DRAXTON'
  const e = await one(f)
  assert.equal(e.remittancePaid, false); assert.equal(e.ispPaid, false); assert.equal(e.remittanceId, null); assert.equal(e.draxton, false)
})

test('todas las subremesas cargadas y cierre exacto acreditan fecha del último apunte, no emisión/conciliación', async () => {
  const e = await one(subremittances())
  assert.equal(e.remittancePaid, true); assert.equal(e.paymentDateISO, '2026-10-04')
})

test('carga parcial, sólo bandera cobrado o principal agregado no acreditan todos los miembros', async () => {
  for (const change of [
    (f: Fixtures) => { f.sub_remesas_banco[1].cobrado = false; f.sub_remesas_banco[1].movimiento_bancario_id = null },
    (f: Fixtures) => { f.sub_remesas_banco[1].movimiento_bancario_id = null },
    (f: Fixtures) => { f.movimientos_bancarios[1].importe = 120.99 },
    (f: Fixtures) => { f.remesas[0].numero_registros = 3 },
    (f: Fixtures) => { f.remesas[0].total_importe = '243.00' },
  ]) {
    const f = subremittances(); change(f); const e = await one(f)
    assert.equal(e.remittancePaid, false); assert.equal(e.invalidReason, 'PARTIAL_OR_AMBIGUOUS_REMITTANCE')
  }
  const f = direct(); f.movimientos_bancarios[0].importe = 60; f.conciliaciones_remesas[0].importe_movimiento = '121.00'
  assert.equal((await one(f)).remittancePaid, false)
})

test('devuelta por FK prevalece sobre ISP COBRADA y remesa cargada; fecha ausente no se fabrica', async () => {
  const f = returned(direct()); f.facturas[0].situacion = 'COBRADA'; f.facturas[0].total_pendiente = '0.00'
  for (const date of ['2026-10-05', null]) {
    f.devoluciones_remesas[0].fecha_devolucion = date
    const e = await one(f)
    assert.equal(e.returned, true); assert.equal(e.ispPaid, false); assert.equal(e.remittancePaid, false); assert.equal(e.paymentDateISO, null)
  }
  f.devoluciones_remesas[0].estado = 'COBRADO_TRANSFERENCIA'; f.devoluciones_remesas[0].importe_cobrado = '121.00'
  assert.equal((await one(f)).returned, true, 'Un estado editable no acredita por sí solo un recobro bancario')
  f.devoluciones_remesas[0].fecha_devolucion = '2099-01-01'
  assert.equal((await one(f)).returned, false, 'No hacer efectiva una devolución futura')
})

test('devolución sólo de remesa es ambigua, no se asigna a todos por importes/nombres', async () => {
  const e = await one(returned(direct(), null))
  assert.equal(e.returned, false); assert.equal(e.remittancePaid, false); assert.equal(e.invalidReason, 'UNASSIGNED_REMITTANCE_RETURN')
})

test('una devolución de factura de otro lote no cubre los rechazos de esta remesa', async () => {
  const f = subremittances(); f.facturas.push({ id: 2, situacion: 'PENDIENTE', total_pendiente: '121.00', remesa_id: 99 })
  f.remesas[0].total_importe = '363.00'; f.remesas[0].numero_registros = 3; f.conciliaciones_remesas[0].rechazos = 1
  returned(f, 2)
  const e = await one(f)
  assert.equal(e.returned, false); assert.equal(e.remittancePaid, false); assert.equal(e.invalidReason, 'UNASSIGNED_REMITTANCE_RETURN')
})

test('rechazos identificados permiten los miembros no devueltos; rechazos sin factura no', async () => {
  const f = subremittances()
  f.facturas.push({ id: 2, situacion: 'PENDIENTE', total_pendiente: '121.00', remesa_id: 10 })
  f.remesas[0].total_importe = '363.00'; f.remesas[0].numero_registros = 3; f.conciliaciones_remesas[0].rechazos = 1
  returned(f, 2)
  assert.equal((await one(f)).remittancePaid, true)
  f.devoluciones_remesas[0].importe = '1.00'
  assert.equal((await one(f)).remittancePaid, false, 'Un rechazo no explica diferencias monetarias arbitrarias')
  f.devoluciones_remesas[0].importe = '121.00'
  f.devoluciones_remesas.push({ ...f.devoluciones_remesas[0], id: 'ret-2', importe: '20.00' })
  assert.equal((await one(f)).remittancePaid, false, 'Dos devoluciones incompatibles de una factura requieren revisión')
  f.devoluciones_remesas = []
  assert.equal((await one(f)).remittancePaid, false)
})

test('anuladas y fechas futuras no se convierten en cobradas', async () => {
  for (const change of [
    (f: Fixtures) => { f.facturas_emitidas[0].estado = 'ANULADA' },
    (f: Fixtures) => { f.facturas[0].situacion = 'ANULADA' },
    (f: Fixtures) => { f.facturas_emitidas[0].fecha = '2099-01-01' },
    (f: Fixtures) => { f.remesas[0].fecha = '2099-01-01' },
    (f: Fixtures) => { f.movimientos_bancarios[0].fecha_operacion = '2099-01-01' },
    (f: Fixtures) => { f.movimientos_bancarios[0].duplicado_de_id = 'original' },
    (f: Fixtures) => { f.movimientos_bancarios[0].importe = -121 },
  ]) {
    const f = direct(); change(f); const e = await one(f)
    assert.equal(e.remittancePaid, false); assert.equal(e.ispPaid, false); assert.equal(e.paymentDateISO, null)
  }
})

test('mismo apunte repetido entre tramos o entre remesas es ambiguo', async () => {
  const f = subremittances(); f.sub_remesas_banco[1].movimiento_bancario_id = 'bank-1'
  assert.equal((await one(f)).remittancePaid, false)
  const shared = direct()
  shared.facturas_emitidas.push({ ...shared.facturas_emitidas[0], id: 'fi-2', factura_isp_id: 2 })
  shared.facturas.push({ ...shared.facturas[0], id: 2, remesa_id: 11 })
  shared.remesas.push({ ...shared.remesas[0], id: 11 })
  shared.conciliaciones_remesas.push({ ...shared.conciliaciones_remesas[0], id: 'c-2', remesa_id: 11 })
  const rows = await readPaidInvoiceCollectionEvidence(database(shared).db)
  assert.equal(rows.length, 2); assert(rows.every(e => !e.remittancePaid && e.invalidReason))
})

test('CIF exacto o FK contractual acredita Draxton; nombre/serie y coincidencia parcial no', async () => {
  for (const cif of PAID_INVOICES_DRAXTON_TAX_IDS) {
    const f = base(); f.facturas_emitidas[0].cif = ` ${cif.toLowerCase()} `
    assert.equal((await one(f)).draxton, true)
    f.facturas_emitidas[0].cif = null; f.facturas[0].nif_cif = cif
    assert.equal((await one(f)).draxton, true)
  }
  const f = base(); f.facturas_emitidas[0].cif = 'ESB62926118'; f.facturas_emitidas[0].concepto = 'DRAXTON IT y guardias'
  assert.equal((await one(f)).draxton, false)
  f.contratos_draxton = [{ id: 'c-it', codigo_contrato: 'IT-EXPLICITO' }, { id: 'c-g', codigo_contrato: 'GUARDIAS-EXPLICITAS' }]
  f.facturas_contratos_draxton = [{ factura_id: 1, contrato_draxton_id: 'c-it' }]
  f.proyectos_contratos_draxton = [{ id: 'project-g', contrato_draxton_id: 'c-g' }]
  f.facturas_emitidas[0].proyecto_singular_id = 'project-g'
  f.rentabilidad_lineas = [{ factura_isp_id: 1, codigo_contrato_isp: 'ISP-REF' }, { factura_isp_id: 1, codigo_contrato_isp: 'ISP-REF' }]
  const e = await one(f)
  assert.equal(e.draxton, true); assert.deepEqual(e.contractReferences, ['GUARDIAS-EXPLICITAS', 'ISP-REF', 'IT-EXPLICITO'])
})

function b6Fixture() {
  const f = direct()
  f.movimientos_bancarios.push({ id: 'refund-bank', fecha_operacion: '2026-10-05', importe: -121, duplicado_de_id: null })
  f.asignaciones_devolucion_remesa_b6 = [{ id: 'assignment', factura_isp_id: 1, remesa_id: 10, vinculo_id: 'line', movimiento_id: 'refund-bank', importe_centimos: -12100, estado: 'CONFIRMADA', confirmada_por_id: 7, confirmada_at: '2026-10-05' }]
  f.vinculos_movimiento_documento = [{ id: 'line', movimiento_id: 'refund-bank', documento_conciliable_id: 'doc', operacion_creacion_id: 'operation', importe_centimos: -12100, activo: true, tipo_linea: 'DOCUMENTO' }]
  f.documentos_conciliables = [{ id: 'doc', remesa_id: 10, activo: true, tipo: 'REMESA' }]
  f.operaciones_justificacion_b4 = [{ id: 'operation', estado: 'APLICADA', revertida_at: null }]
  f.estado_justificacion_movimientos = [{ movimiento_id: 'refund-bank', estado: 'JUSTIFICADO' }]
  return f
}
test('devolución B6 sólo con prueba bancaria viva: PROPUESTA, deshecha, inactiva o descuadrada no vetan', async () => {
  assert.equal((await one(b6Fixture())).returned, true)
  for (const change of [
    (f: Fixtures) => { f.asignaciones_devolucion_remesa_b6[0].estado = 'PROPUESTA' },
    (f: Fixtures) => { f.operaciones_justificacion_b4[0].revertida_at = '2026-10-06' },
    (f: Fixtures) => { f.vinculos_movimiento_documento[0].activo = false },
    (f: Fixtures) => { f.movimientos_bancarios[1].importe = -120 },
    (f: Fixtures) => { f.asignaciones_devolucion_remesa_b6[0].confirmada_por_id = null },
  ]) {
    const f = b6Fixture(); change(f); assert.equal((await one(f)).returned, false)
  }
})

test('lectura truncada, datos duplicados o error SQL nunca publican evidencia completa', async () => {
  const { db } = database(base())
  const fake: B7ReadDatabase = { async $queryRawUnsafe<T>(sql: string): Promise<T> {
    if (sql.includes('CURRENT_DATE')) return Array(25001).fill({}) as T
    return [] as T
  } }
  await assert.rejects(() => readPaidInvoiceCollectionEvidence(fake), /PAID_INVOICES_COLLECTION_READ_LIMIT/)
  const f = direct(); f.facturas_emitidas.push({ ...f.facturas_emitidas[0] })
  const duplicates = await readPaidInvoiceCollectionEvidence(database(f).db)
  assert(duplicates.every(e => !e.remittancePaid && e.invalidReason === 'DUPLICATE_INVOICE_ID'))
  await assert.rejects(() => readPaidInvoiceCollectionEvidence({ $queryRawUnsafe: async () => { throw new Error('synthetic-failure') } }), /synthetic-failure/)
  assert.equal(typeof db.$queryRawUnsafe, 'function')
})

test('grupo Draxton incluye empresas sin Draxton en el nombre mediante censo y cliente ISP, nunca por serie', async () => {
  for (const remoteId of [6001, 6005]) {
    const f = base(); f.facturas[0].id_cliente = remoteId
    f.facturas_emitidas[0].cif = null; f.facturas[0].nif_cif = null
    f.clientes_web = [{ id: 900 + remoteId, isp_gestion_id: String(remoteId) }]
    f.empresas_grupo_draxton = [{ id: `grupo-${remoteId}`, cliente_web_id: 900 + remoteId }]
    assert.equal((await one(f)).draxton, true)
    f.clientes_web[0].isp_gestion_id = String(remoteId + 1)
    assert.equal((await one(f)).draxton, false)
  }
})

function recoveryFixture(): Fixtures {
  const f = returned(base())
  f.facturas[0].situacion = 'COBRADA'; f.facturas[0].total_pendiente = '0.00'
  Object.assign(f.devoluciones_remesas[0], { estado: 'COBRADO_TRANSFERENCIA', fecha_cobro: '2026-10-10', importe_cobrado: '121.00', movimiento_cobro_id: 'recovered-bank' })
  f.movimientos_bancarios.push({ id: 'recovered-bank', fecha_operacion: '2026-10-10', importe: 121, duplicado_de_id: null })
  return f
}

test('recobro bancario posterior y exacto levanta devolución sin nuevo recibo B4 ni duplicar factura', async () => {
  const f = recoveryFixture(); const e = await one(f)
  assert.equal(e.returned, false); assert.equal(e.recovered, true); assert.equal(e.ispPaid, true)
  assert.equal(e.paymentDateISO, '2026-10-10')
  f.devoluciones_remesas.push({ ...f.devoluciones_remesas[0], id: 'ret-second', fecha_devolucion: '2026-10-04' })
  assert.equal((await one(f)).recovered, true)
})

test('bandera, fecha incoherente, parcial, duplicado o movimiento compartido no levantan devolución', async () => {
  for (const change of [
    (f: Fixtures) => { f.devoluciones_remesas[0].movimiento_cobro_id = null },
    (f: Fixtures) => { f.movimientos_bancarios[0].importe = 120.99 },
    (f: Fixtures) => { f.devoluciones_remesas[0].importe_cobrado = '120.99' },
    (f: Fixtures) => { f.movimientos_bancarios[0].duplicado_de_id = 'original' },
    (f: Fixtures) => { f.devoluciones_remesas[0].fecha_cobro = '2026-10-11' },
    (f: Fixtures) => { f.devoluciones_remesas[0].fecha_devolucion = '2026-10-12' },
    (f: Fixtures) => { f.devoluciones_remesas[0].fecha_devolucion = null },
    (f: Fixtures) => { f.devoluciones_remesas.push({ ...f.devoluciones_remesas[0], id: 'other-invoice', factura_id: 2 }) },
  ]) {
    const f = recoveryFixture(); change(f); const e = await one(f)
    assert.equal(e.returned, true); assert.notEqual(e.recovered, true); assert.equal(e.paymentDateISO, null)
  }
})
