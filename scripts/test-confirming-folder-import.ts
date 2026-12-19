/* Synthetic only: no DB, Graph, credentials, upload or real financial data.
 * Uses the REAL C11 loader, assessment and persist writer over a rollback-capable
 * Serializable test double. Put beside the service in its normal repo paths.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { Prisma } from '@prisma/client'
import {
  importConfirmingFolders, normalizeConfirmingIban, resolveConfirmingInvoiceBindings, resolveConfirmingFolderAccount, confirmingFolderImportPorts, ConfirmingFolderImportError,
  type ConfirmingFolderImportPorts, type ConfirmingFolderImportTx,
  type ConfirmingInvoiceIdentity, type FolderConfirmingParse,
} from '../lib/finanzas/confirming-folder-import'
import { calculateBankInvoicing, type BankInvoicingResult } from '../lib/finanzas/bank-invoicing-core'
import { buildPaidInvoicesReport } from '../lib/finanzas/paid-invoices-report'
import type { PaidInvoiceCollectionEvidence } from '../lib/finanzas/paid-invoices-collection-db'
import type { GraphItemWithPath } from '../lib/finanzas/microsoft-graph'

const IBAN = 'ES9121000418450200051332' // public synthetic/checksum example; no real access
const ACTOR = 3
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
const pdf = (id: string) => Buffer.from(`%PDF-1.4\nSynthetic original ${id}\n%%EOF`)
const xls = (id: string) => Buffer.concat([Buffer.from('d0cf11e0a1b11ae1','hex'), Buffer.from(id)])
const item = (id: string, name = `original-${id}.pdf`, folder = 'authorized/root/subfolder'): GraphItemWithPath => ({ id, name, folderPath: folder, relativeFolderPath: folder, fullPath: `${folder}/${name}`, parentReference: { driveId: 'drive-test' } })
const identity = (overrides: Partial<ConfirmingInvoiceIdentity> = {}): ConfirmingInvoiceIdentity => ({ id: 'issued-test-1', numero: 'SYN/001', fecha: '2026-09-01', totalText: '100', draxton: true, ...overrides })
function parsed(bytes: Buffer, overrides: Partial<FolderConfirmingParse> = {}): FolderConfirmingParse {
  return { banco: 'BBVA', tipoDocumento: 'LIQUIDACION', sourceHash: hash(bytes), fechaLiquidacion: '10/09/2026', cuentaAbono: IBAN,
    totalRemesa: 100, totalIntereses: 1, totalComisiones: 0.2, totalIvaComision: 0.04, totalDeducir: 1.24, netoBancario: 98.76,
    cuadre: { estado: 'CUADRA' }, lineas: [{ numFactura: 'SYN/001', importe: 100, intereses: 1, comision: 0.2, fechaPago: '15/10/2026' }], ...overrides }
}
type Root = { id: string; version: number; sourceHash: string; snapshot: any; confirmingId: string; key: string }
type Document = { liquidationId: string; source: string; hash: string; drive: string; item: string; rol: string }
type Source = { id: string; oneDriveDriveId: string; oneDriveItemId: string; archivoOneDrive: string; oneDriveRutaActual: string; naturalezaDocumento: string; datosOcrRaw: string; [key: string]: any }
type State = { roots: Root[]; docs: Document[]; sources: Source[]; lines: any[]; audits: any[] }
function fixture(files = [item('a')], parses?: Record<string, FolderConfirmingParse>) {
  let state: State = { roots: [], docs: [], sources: [], lines: [], audits: [] }
  let population = [identity()]
  let accounts = [{ id: 'account-test', iban: IBAN }]
  let calculated: BankInvoicingResult | undefined
  let collection: PaidInvoiceCollectionEvidence[] | undefined
  let summaryRows: Array<ConfirmingInvoiceIdentity & { hasC11: boolean }> = []
  let c11Matches: any[] = []
  let confirming = { coverage: 'AVAILABLE' as const, warningCodes: [] as string[], invoices: [] as any[] }
  const bytes: Record<string, Buffer> = Object.fromEntries(files.map(f => [f.id, /\.xls$/.test(f.name) ? xls(f.id) : pdf(f.id)]))
  const parseMap = parses ?? Object.fromEntries(files.map(f => [f.id, parsed(bytes[f.id])]))
  const calls = { parse: [] as string[], downloads: [] as string[], statements: [] as { sql: string; values: unknown[] }[], auth: 0, creates: 0, transactions: 0, persist: 0, paidReads: 0 }
  let revoked = false
  let revokeOnAuth = Infinity
  let failAtAudit = false
  let inside = false
  let activeTx: ConfirmingFolderImportTx | undefined
  async function query<T>(statement: Prisma.Sql): Promise<T> {
    assert(inside, 'every read/write must belong to the caller transaction')
    const sql = statement.sql
    const values = statement.values
    calls.statements.push({ sql, values })
    let result: unknown = []
    if (sql.includes('pg_advisory_xact_lock')) result = [{ locked: '' }]
    else if (sql.includes('FROM documentos_liquidacion_confirming d')) {
      result = state.docs.filter(d => values.includes(d.drive) && values.includes(d.item)).map(d => {
        const root = state.roots.find(r => r.id === d.liquidationId)!
        return { hash: d.hash, liquidacionId: d.liquidationId, rol: d.rol, sourceHash: root.sourceHash, snapshot: root.snapshot, state: 'CUADRA', type: 'LIQUIDACION' }
      })
    } else if (sql.includes('SELECT l.id::text AS id,l.fuente_hash')) result = c11Matches
    else if (sql.includes('AS "hasC11"')) result = summaryRows
    else if (sql.includes('FROM cuentas_bancarias')) result = sql.includes('WHERE id=') ? accounts.filter(a => values.includes(a.id)) : accounts
    else if (sql.includes('AS "totalText"')) result = population
    else if (sql.includes('SELECT id,datos_ocr_raw AS metadata FROM facturas_recibidas')) result = state.sources.filter(s => values.includes(s.oneDriveItemId) || values.includes(s.archivoOneDrive)).map(s => ({ id: s.id, metadata: s.datosOcrRaw }))
    else if (sql.includes('FROM facturas_recibidas WHERE onedrive_item_id=')) result = state.sources.filter(s => values.includes(s.oneDriveItemId)).map(s => ({ id: s.id, drive: s.oneDriveDriveId, path: s.archivoOneDrive, currentPath: s.oneDriveRutaActual, nature: s.naturalezaDocumento, metadata: s.datosOcrRaw }))
    else if (sql.includes('hasRegisteredFile')) result = state.sources.filter(s => values.includes(s.id)).map(s => ({ id: s.id, hasRegisteredFile: true }))
    else if (sql.includes('FROM facturas_emitidas fe') && sql.includes('AS "totalCentimos"')) result = population.filter(i => values.includes(i.id)).map(i => ({ id: i.id, numFactura: i.numero, fecha: i.fecha, totalCentimos: Number(i.totalText) * 100 }))
    else if (sql.includes('FROM auditorias_liquidacion_confirming')) result = []
    else if (sql.includes('FROM liquidaciones_confirming_documentales') && sql.includes('ORDER BY version DESC')) result = state.roots.filter(r => values.includes(r.confirmingId) && values.includes(r.key)).map(r => ({ id: r.id, version: r.version, sourceHash: r.sourceHash }))
    else if (sql.includes('INSERT INTO liquidaciones_confirming_documentales')) {
      calls.persist++
      const raw = values.find(v => typeof v === 'string' && v.startsWith('{"schema":"CONFIRMING_LIQUIDATION_DOCUMENTAL_V1"'))
      assert.equal(typeof raw, 'string')
      const snapshot = JSON.parse(raw as string)
      state.roots.push({ id: values[0] as string, confirmingId: snapshot.confirmingId, key: snapshot.liquidacionKey, version: 1, sourceHash: snapshot.sourceHash, snapshot })
    } else if (sql.includes('INSERT INTO documentos_liquidacion_confirming')) {
      state.docs.push({ liquidationId: values[1] as string, source: values[2] as string, rol: values[3] as string, hash: values[4] as string, drive: values[6] as string, item: values[7] as string })
    } else if (sql.includes('INSERT INTO lineas_liquidacion_confirming')) state.lines.push(values)
    else if (sql.includes('INSERT INTO auditorias_liquidacion_confirming')) {
      if (failAtAudit) throw new Error('synthetic audit failure')
      state.audits.push(values)
    } else throw new Error(`Unhandled synthetic SQL: ${sql}`)
    return result as T
  }
  const tx = { $queryRaw: query, facturaRecibida: { async create({ data }: { data: Source }) { assert(inside); calls.creates++; state.sources.push(structuredClone(data)); return data } } } as unknown as ConfirmingFolderImportTx
  const ports: ConfirmingFolderImportPorts = {
    async list() { assert(calls.auth > 0); return { library: { siteId: 'site-test', driveId: 'drive-test' }, files, folders: [{ path: 'authorized/root', status: 'DISPONIBLE', archivos: files.length }, { path: 'optional/missing', status: 'NO_EXISTE', archivos: 0 }] } },
    async download(drive, id) { assert.equal(drive, 'drive-test'); assert.equal(inside, false); calls.downloads.push(id); return bytes[id] },
    async parse(buffer, name) { assert.equal(inside, false); const f = files.find(i => i.name === name)!; assert.equal(hash(Buffer.from(buffer)), hash(bytes[f.id])); calls.parse.push(name); return parseMap[f.id] },
    async readPaidReport(_tx, from, through) {
      assert(inside); assert.equal(_tx, activeTx); calls.paidReads++
      const native = calculated ?? calculateBankInvoicing({ invoices: population.map(i => ({ id: i.id, numFactura: i.numero,
        cliente: 'Synthetic', fechaISO: i.fecha, fechaVencimientoISO: null, facturaISPId: null, sourceTotalText: i.totalText, b2Economic: true })) })
      const evidence = collection ?? population.map(i => ({ invoiceId: i.id, draxton: i.draxton, ispPaid: false, returned: false,
        remittancePaid: false, paymentDateISO: null, remittanceId: null, contractReferences: [], series: null, concept: null }))
      return { confirming, report: buildPaidInvoicesReport(native, { grupo: 'DRAXTON', fechaEmisionDesdeISO: from, fechaEmisionHastaISO: through }, evidence) }
    },
    async transaction(work) {
      assert.equal(inside, false); inside = true; calls.transactions++
      activeTx = { ...tx }
      const before = structuredClone(state)
      try { return await work(activeTx) } catch (error) { state = before; throw error } finally { inside = false; activeTx = undefined }
    },
    async authorize(_tx, actor) { assert(inside); assert.equal(_tx, activeTx); assert.equal(actor, ACTOR); calls.auth++; if (revoked || calls.auth === revokeOnAuth) throw new ConfirmingFolderImportError(403, 'PERMISO_REVOCADO', 'actor revoked') },
  }
  return { ports, calls, bytes, parseMap, get state() { return state }, setPopulation(p: ConfirmingInvoiceIdentity[]) { population = p },
    setAccounts(a: typeof accounts) { accounts = a }, setCollection(e: PaidInvoiceCollectionEvidence[]) { collection = e },
    setCalculated(c: BankInvoicingResult) { calculated = c }, setSummaryRows(rows: typeof summaryRows) { summaryRows = rows },
    setC11(rows: typeof c11Matches, proof: typeof confirming) { c11Matches = rows; confirming = proof },
    revoke() { revoked = true }, revokeAtAuth(n: number) { revokeOnAuth = n }, failAudit() { failAtAudit = true } }
}

const run = (f: ReturnType<typeof fixture>) => importConfirmingFolders({ actorId: ACTOR }, f.ports)

test('BBVA complete: actual loader + native persist, original identity, structural support only', async () => {
  const f = fixture()
  const result = await run(f)
  assert.deepEqual([result.leidos,result.importados,result.yaRegistrados,result.pendientes.length], [1,1,0,0])
  assert.equal(result.carpetas[1].status, 'NO_EXISTE')
  assert.equal(f.state.roots.length, 1); assert.equal(f.state.docs.length, 1); assert.equal(f.state.lines.length, 1); assert.equal(f.state.audits.length, 1)
  assert.equal(f.state.sources.length, 1)
  const source = f.state.sources[0]
  assert.equal(source.oneDriveItemId, 'a'); assert.equal(source.oneDriveDriveId, 'drive-test')
  assert.equal(source.archivoOneDrive, item('a').fullPath)
  assert.equal(source.total, 0); assert.equal(source.base, 0); assert.equal(source.importeIva, 0)
  assert.equal(source.naturalezaDocumento, 'SOPORTE_CONFIRMING_CLIENTE'); assert.equal(source.deducibleIva, false)
  const evidence = f.state.roots[0].snapshot
  assert.equal(evidence.documentos[0].oneDriveItemId, 'a'); assert.equal(evidence.documentos[0].hashBinario, hash(f.bytes.a))
  assert.equal(evidence.lineas[0].fechaEmision, '2026-09-01'); assert.equal(evidence.lineas[0].fechaVencimiento, '2026-10-15')
  assert.equal(evidence.resumen.ivaComisionCentimos, 4); assert.equal(evidence.resumen.netoBancarioCentimos, 9876)
  assert(f.calls.statements.some(s => s.sql.includes('pg_advisory_xact_lock') && s.values.some(v => typeof v === 'string' && v.startsWith('confirming-original:'))))
  assert(f.calls.auth >= 3)
})

test('same Graph ID + current hashes skips parsing and native writes on second action', async () => {
  const f = fixture(); await run(f)
  const creates = f.calls.creates, persist = f.calls.persist
  const second = await run(f)
  assert.deepEqual([second.importados,second.yaRegistrados,second.pendientes.length], [0,1,0])
  assert.equal(f.calls.parse.length, 1); assert.equal(f.calls.creates, creates); assert.equal(f.calls.persist, persist)
})

test('mutated Graph original does not silently replace support or version', async () => {
  const f = fixture(); await run(f)
  f.bytes.a = pdf('changed')
  const result = await run(f)
  assert.equal(result.importados, 0); assert.equal(result.yaRegistrados, 0)
  assert.match(result.pendientes[0].motivo, /ha cambiado/)
  assert.equal(f.state.roots.length, 1); assert.equal(f.state.sources.length, 1)
})

test('explicit cesión is a non-liquidation, not pending, cost, purchase or collection', async () => {
  const f = fixture(); f.parseMap.a = parsed(f.bytes.a, { tipoDocumento: 'AVISO_CESION' })
  const result = await run(f)
  assert.deepEqual(result.pendientes, []); assert.equal(result.noLiquidaciones.length, 1)
  assert.match(result.noLiquidaciones[0].motivo, /cesión/); assert.equal(result.importados, 0)
  assert.equal(f.state.roots.length, 0); assert.equal(f.state.sources.length, 0)
})

test('missing explicit IVA is rejected by actual loader, rolls back structural support', async () => {
  const f = fixture(); f.parseMap.a = parsed(f.bytes.a, { totalIvaComision: undefined })
  const result = await run(f)
  assert.equal(result.importados, 0); assert.match(result.pendientes[0].motivo, /IVA/)
  assert.equal(f.state.sources.length, 0); assert.equal(f.state.roots.length, 0)
})

test('unknown FE is pending; native census is required, never created from the PDF', async () => {
  const f = fixture(); f.setPopulation([])
  const result = await run(f)
  assert.match(result.pendientes[0].motivo, /identidad Draxton exacta/); assert.equal(result.importados, 0); assert.equal(f.state.sources.length, 0)
})

test('ambiguous invoice identities never pick the first', async () => {
  const f = fixture(); f.setPopulation([identity(),identity({ id: 'another-issued' })])
  assert.match((await run(f)).pendientes[0].motivo, /Más de una factura/)
  assert.equal(f.calls.persist, 0)
})

test('nominal, emission after settlement and native group evidence are mandatory', async () => {
  for (const bad of [identity({ totalText: '99.99' }), identity({ fecha: '2026-09-11' }), identity({ draxton: false })]) {
    const f = fixture(); f.setPopulation([bad])
    assert.match((await run(f)).pendientes[0].motivo, /identidad Draxton exacta/)
    assert.equal(f.state.roots.length, 0)
  }
})

test('number normalization resolves only exact identities, literal persist difference stays pending', () => {
  const p = parsed(pdf('n'))
  assert.equal(resolveConfirmingInvoiceBindings(p,[identity()], '2026-09-10')[0].facturaEmitidaId, 'issued-test-1')
  assert.throws(() => resolveConfirmingInvoiceBindings(p,[identity({ numero: ' syn /001 ' })], '2026-09-10'), /número literal difiere/)
  assert.throws(() => resolveConfirmingInvoiceBindings(p,[identity({ numero: 'SYN/0001' })], '2026-09-10'), /identidad Draxton exacta/)
})

test('missing account never falls back to bank name, alias, suffix or hardcoded ID', async () => {
  const f = fixture(); f.setAccounts([])
  assert.match((await run(f)).pendientes[0].motivo, /IBAN documental/)
  assert.equal(f.calls.creates, 0)
  assert.equal(normalizeConfirmingIban('1332'), null)
  assert.equal(normalizeConfirmingIban('ES91 **** 1332'), null)
  assert.equal(normalizeConfirmingIban('ES90 2100 0418 4502 0005 1332'), null)
  assert.equal(normalizeConfirmingIban(' es91 2100 0418 4502 0005 1332 '), IBAN)
})

test('Caixa may credit any active exact full-IBAN account, not an issuer-bank match', async () => {
  const files = [item('p','bank-original.pdf'),item('x','detail-original.xls')]
  const f = fixture(files)
  f.parseMap.p = parsed(f.bytes.p,{ banco: 'CaixaBank', documentReference: 'OP-UNIQUE-001', lineas: [] })
  f.parseMap.x = parsed(f.bytes.x,{ banco: 'CaixaBank', documentReference: 'OP-UNIQUE-001', tipoDocumento: 'DETALLE_FACTURAS', lineas: [{ numFactura: 'SYN/001', importe: 100, fechaFactura: '05/09/2026' }] })
  f.setAccounts([{ id: 'santander-synthetic-no-hardcoded-id', iban: IBAN }])
  const result = await run(f)
  assert.equal(result.importados, 1); assert.deepEqual(result.pendientes, [])
  assert.equal(result.noLiquidaciones.length, 1); assert.match(result.noLiquidaciones[0].motivo, /utilizado como soporte/)
  assert.equal(f.state.sources.length, 2); assert.equal(f.state.roots[0].snapshot.cuentaDepositariaId, 'santander-synthetic-no-hardcoded-id')
  assert.equal(f.state.roots[0].snapshot.lineas[0].fechaLineaDocumental, '2026-09-05')
  const replay = await run(f)
  assert.equal(replay.yaRegistrados, 1); assert.equal(f.calls.parse.length, 2)
  assert.deepEqual(replay.pendientes, []); assert.equal(replay.noLiquidaciones.length, 1)
  assert.match(replay.noLiquidaciones[0].motivo, /ya registrada/)
})

test('Caixa same date/name/nominal without explicit shared operation ref does not pair', async () => {
  const files = [item('p','same-name.pdf'),item('x','same-name.xls')]
  const f = fixture(files)
  f.parseMap.p = parsed(f.bytes.p,{ banco: 'CaixaBank', lineas: [] })
  f.parseMap.x = parsed(f.bytes.x,{ banco: 'CaixaBank', tipoDocumento: 'DETALLE_FACTURAS' })
  const result = await run(f)
  assert.equal(result.importados, 0); assert.match(result.pendientes.find(p => p.nombre.endsWith('.pdf'))!.motivo,/referencia explícita compartida/)
  assert.equal(f.calls.creates, 0)
})

test('Caixa repeated reference cannot bind two PDFs to one XLS', async () => {
  const files = [item('p'),item('q'),item('x','detail.xls')]
  const f = fixture(files)
  for (const key of ['p','q']) f.parseMap[key] = parsed(f.bytes[key],{ banco: 'CaixaBank', documentReference: 'SHARED', lineas: [] })
  f.parseMap.x = parsed(f.bytes.x,{ banco: 'CaixaBank', documentReference: 'SHARED', tipoDocumento: 'DETALLE_FACTURAS' })
  assert.equal((await run(f)).importados, 0); assert.equal(f.calls.creates, 0)
})

test('Caixa PDF-alone is imported only with explicit complete-PDF flag accepted by the native loader/core', async () => {
  const f = fixture(); f.parseMap.a = parsed(f.bytes.a,{ banco: 'CaixaBank', detalleFacturasPdfCompleto: true })
  const result = await run(f)
  assert.equal(result.importados, 1); assert.deepEqual(result.pendientes, [])
  assert.equal(f.state.roots[0].snapshot.detalleFacturasEnPdf, true)
  assert.equal(f.state.docs.length, 1)
  assert.equal((await run(f)).yaRegistrados, 1)
})

test('C11 replay requires all sources still visible with unchanged hash, not just the principal', async () => {
  const files = [item('p'),item('x','detail.xls')]
  const f = fixture(files)
  f.parseMap.p = parsed(f.bytes.p,{ banco: 'CaixaBank', documentReference: 'OP-1', lineas: [] })
  f.parseMap.x = parsed(f.bytes.x,{ banco: 'CaixaBank', documentReference: 'OP-1', tipoDocumento: 'DETALLE_FACTURAS', lineas: [{ numFactura: 'SYN/001', importe: 100 }] })
  await run(f); f.bytes.x = xls('changed')
  const result = await run(f)
  assert.equal(result.yaRegistrados, 0); assert.equal(result.importados, 0)
  assert(result.pendientes.some(p => /todos los originales/.test(p.motivo)))
})

test('binary signature and hash validation precede parser and business writes', async () => {
  const bad = fixture(); bad.bytes.a = Buffer.from('not a PDF')
  assert.equal((await run(bad)).importados, 0); assert.equal(bad.calls.parse.length, 0); assert.equal(bad.calls.creates, 0)
  const mismatch = fixture(); mismatch.parseMap.a.sourceHash = '0'.repeat(64)
  assert.match((await run(mismatch)).pendientes[0].motivo,/huella del parser/)
  assert.equal(mismatch.calls.creates, 0)
})

test('reuses non-economic existing support by original Graph ID, never duplicates it', async () => {
  const f = fixture()
  f.state.sources.push({ id: 'existing-original', oneDriveDriveId: 'drive-test', oneDriveItemId: 'a', archivoOneDrive: item('a').fullPath,
    oneDriveRutaActual: item('a').fullPath, naturalezaDocumento: 'SOPORTE_CONFIRMING_CLIENTE', datosOcrRaw: '{}' })
  const result = await run(f)
  assert.equal(result.importados, 1); assert.equal(f.calls.creates, 0)
  assert.equal(f.state.roots[0].snapshot.confirmingId, 'existing-original')
})

test('existing supplier invoice source is not silently reclassified or rewritten', async () => {
  const f = fixture()
  f.state.sources.push({ id: 'supplier-existing', oneDriveDriveId: 'drive-test', oneDriveItemId: 'a', archivoOneDrive: item('a').fullPath,
    oneDriveRutaActual: item('a').fullPath, naturalezaDocumento: 'FACTURA_RECIBIDA', datosOcrRaw: '{}' })
  const result = await run(f)
  assert.equal(result.importados, 0); assert.match(result.pendientes[0].motivo,/otra naturaleza/)
  assert.equal(f.calls.creates, 0); assert.equal(f.calls.persist, 0)
})

test('audit failure rolls back support and every native C11 insertion atomically', async () => {
  const f = fixture(); f.failAudit()
  assert.equal((await run(f)).importados, 0)
  assert.deepEqual(f.state, { roots: [], docs: [], sources: [], lines: [], audits: [] })
})

test('native writer account-proof rejection has a normal reason, rolls back and does not expose raw errors', async () => {
  const f = fixture(), transaction = f.ports.transaction
  const secretCanary = 'synthetic-private-error-query-and-secret'
  const ports: ConfirmingFolderImportPorts = { ...f.ports, transaction(work) {
    return transaction(tx => { const nativeQuery = tx.$queryRaw.bind(tx); return work(Object.assign(tx, { async $queryRaw(query: Prisma.Sql) {
      if (query.sql.includes('INSERT INTO auditorias_liquidacion_confirming')) {
        throw Object.assign(new Error(secretCanary), { code: 'LIQUIDACION_PRUEBA_CUENTA_INVALIDA' })
      }
      return nativeQuery(query)
    } })) })
  } }
  const result = await importConfirmingFolders({ actorId: ACTOR }, ports)
  assert.equal(result.importados, 0); assert.equal(result.pendientes.length, 1)
  assert.match(result.pendientes[0].motivo, /auditoría de cuenta BBVA.*comprobación final/)
  assert.doesNotMatch(JSON.stringify(result), /synthetic-private-error-query-and-secret|No se pudo completar la lectura/)
  assert.deepEqual(f.state, { roots: [], docs: [], sources: [], lines: [], audits: [] })
})

test('unauthorised actor is rejected before listing or downloading', async () => {
  const f = fixture(); f.revoke()
  await assert.rejects(run(f),/revoked/)
  assert.equal(f.calls.downloads.length, 0)
  await assert.rejects(importConfirmingFolders({ actorId: 0 },f.ports),/Actor autenticado/)
})

test('service has real defaults and no Graph PUT/upload/move, legacy writes or fee writes', () => {
  const service = readFileSync(new URL('../lib/finanzas/confirming-folder-import.ts', import.meta.url),'utf8')
  assert.match(service,/Prisma\.TransactionIsolationLevel\.Serializable/)
  assert.match(service,/assertFinanceRuntimeReady\(tx\)/)
  assert.match(service,/requireB4ActorAccess\(actorId, 'escritura', tx\)/)
  assert.match(service,/isArea4Owner\(actor\)/)
  assert.match(service,/downloadFile\(drive, item\)/)
  assert.match(service,/persistConfirmingLiquidationEvidenceTx\(tx,/)
  assert.doesNotMatch(service,/putConfirmingOriginal|archiveConfirmingWithPorts|attachConfirming\(|method:\s*['"]PUT|uploadFile\(|moveFile\(/)
  assert.doesNotMatch(service,/facturaEmitida\.(?:create|update|upsert)|confirmingLinea\.(?:create|update|upsert)|gasto\.(?:create|update|upsert)|movimientoBancario\.(?:create|update|upsert)/)
  assert.doesNotMatch(service,/INSERT INTO (?:gastos|confirming_lineas|movimientos_bancarios|documentos_conciliables)|UPDATE facturas_emitidas/)
})

const collectionEvidence = (i = identity(), overrides: Partial<PaidInvoiceCollectionEvidence> = {}): PaidInvoiceCollectionEvidence => ({
  invoiceId: i.id, draxton: i.draxton, ispPaid: true, returned: false, remittancePaid: false,
  paymentDateISO: null, remittanceId: null, contractReferences: [], series: null, concept: null, ...overrides,
})
function paidCaixaFixture(extension = 'pdf') {
  const f = fixture([item('a', `unrelated-name.${extension}`)])
  f.parseMap.a = parsed(f.bytes.a, { banco: 'CaixaBank', detalleFacturasPdfCompleto: undefined,
    documentReference: undefined, tipoDocumento: extension === 'pdf' ? 'LIQUIDACION' : 'DETALLE_FACTURAS' })
  f.setCollection([collectionEvidence()]); f.setAccounts([])
  return f
}
function assertNoWrites(f: ReturnType<typeof fixture>) {
  assert.deepEqual(f.state, { roots: [], docs: [], sources: [], lines: [], audits: [] })
  assert.equal(f.calls.creates, 0); assert.equal(f.calls.persist, 0)
  assert(f.calls.statements.every(s => !/\b(?:INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM)\b/.test(s.sql)))
}

test('Caixa all paid: explicit PDF invoice identity + exact nominal precedes missing XLS/reference/account, no writes', async () => {
  const f = paidCaixaFixture()
  const result = await run(f)
  assert.deepEqual([result.importados, result.yaRegistrados, result.pendientes.length], [0, 1, 0])
  assert.equal(f.calls.paidReads, 1); assertNoWrites(f)
  assert.equal(f.calls.statements.some(s => /FROM cuentas_bancarias/.test(s.sql)), false)
  const replay = await run(f)
  assert.equal(replay.yaRegistrados, 1); assertNoWrites(f)
})

test('Caixa all paid orphan XLS: no liquidation date invented, no new principal counted', async () => {
  const f = paidCaixaFixture('xls'); f.parseMap.a.fechaLiquidacion = undefined
  const result = await run(f)
  assert.deepEqual([result.importados, result.yaRegistrados, result.pendientes.length], [0, 0, 0])
  assert.equal(result.noLiquidaciones.length, 1)
  assert.match(result.noLiquidaciones[0].motivo, /ya registrado.*completamente cobradas/)
  assertNoWrites(f)
})

test('Caixa partial collection remains pending despite paid neighbouring month invoices', async () => {
  const f = paidCaixaFixture()
  f.setCollection([collectionEvidence(identity(), { ispPaid: false })])
  f.setCalculated(calculateBankInvoicing({ invoices: [{ id: 'issued-test-1', numFactura: 'SYN/001', cliente: 'Synthetic',
    fechaISO: '2026-09-01', fechaVencimientoISO: null, facturaISPId: null, sourceTotalText: '100', b2Economic: true }], directDocumentLines: [{
    lineId: 'partial', movementId: 'partial-bank', invoiceId: 'issued-test-1', signedCents: 2500,
    active: true, documentActive: true, documentKind: 'FACTURA_EMITIDA', wrapperTargetCents: 10000,
    operationApplied: true, operationReverted: false, movementJustified: true,
    physicalBankCents: 2500, sumAllActiveCents: 2500, activeDocumentLineCount: 1, allActiveLinesApplied: true,
  }] }))
  const result = await run(f)
  assert.equal(result.yaRegistrados, 0); assert.equal(result.pendientes.length, 1)
  assert.match(result.pendientes[0].motivo, /referencia explícita compartida/); assertNoWrites(f)
})

test('Caixa one pending invoice vetoes whole document and all-paid global totals never substitute identity', async () => {
  const f = paidCaixaFixture(), second = identity({ id: 'issued-test-2', numero: 'SYN/002' })
  f.setPopulation([identity(), second]); f.setCollection([collectionEvidence(), collectionEvidence(second, { ispPaid: false })])
  f.parseMap.a.totalRemesa = 200
  f.parseMap.a.lineas.push({ numFactura: 'SYN/002', importe: 100 })
  const result = await run(f)
  assert.equal(result.yaRegistrados, 0); assert.equal(result.pendientes.length, 1); assertNoWrites(f)
})

test('Caixa duplicate, cancelled/returned, unresolved and invalid nominal cannot be hidden as already paid', async () => {
  for (const change of [
    (f: ReturnType<typeof fixture>) => f.parseMap.a.lineas.push({ ...f.parseMap.a.lineas[0] }),
    (f: ReturnType<typeof fixture>) => f.setPopulation([identity(), identity({ id: 'duplicate' })]),
    (f: ReturnType<typeof fixture>) => f.setPopulation([identity({ totalText: '99.99' })]),
    (f: ReturnType<typeof fixture>) => f.setPopulation([identity({ draxton: false })]),
    (f: ReturnType<typeof fixture>) => f.setCollection([collectionEvidence(), collectionEvidence()]),
    (f: ReturnType<typeof fixture>) => f.setCollection([collectionEvidence(identity(), { returned: true })]),
    (f: ReturnType<typeof fixture>) => f.setCollection([collectionEvidence(identity(), { invalidReason: 'CANCELLED_INVOICE' })]),
    (f: ReturnType<typeof fixture>) => { f.parseMap.a.totalRemesa = 100.01 },
  ]) {
    const f = paidCaixaFixture(); change(f)
    const result = await run(f)
    assert.equal(result.yaRegistrados, 0); assert.equal(result.pendientes.length, 1); assertNoWrites(f)
  }
})

test('Caixa paid classification preserves changed-original and different source-nature checks', async () => {
  for (const changed of [false, true]) {
    const f = paidCaixaFixture()
    f.state.sources.push({ id: 'registered', oneDriveDriveId: 'drive-test', oneDriveItemId: 'a', archivoOneDrive: item('a').fullPath,
      oneDriveRutaActual: item('a').fullPath, naturalezaDocumento: changed ? 'SOPORTE_CONFIRMING_CLIENTE' : 'FACTURA_RECIBIDA',
      datosOcrRaw: JSON.stringify({ schema: 'CONFIRMING_FOLDER_SOURCE_V1', sha256: '0'.repeat(64) }) })
    const result = await run(f)
    assert.equal(result.yaRegistrados, 0); assert.match(result.pendientes[0].motivo, changed ? /ha cambiado/ : /otra naturaleza/)
    assert.equal(f.calls.creates, 0); assert.equal(f.calls.persist, 0)
  }
})

test('Caixa revocation at classification TX aborts before native report and all writes', async () => {
  const f = paidCaixaFixture(); f.revokeAtAuth(3)
  await assert.rejects(run(f), /actor revoked/)
  assert.equal(f.calls.paidReads, 0); assert.equal(f.calls.auth, 3); assertNoWrites(f)
})

test('Caixa no-detail summary requires exact live validated C11 financial identity, never all-paid month', async () => {
  for (const invalid of [null, 'no-proof', 'nominal', 'iban', 'multiple', 'returned']) {
    const f = paidCaixaFixture(); f.setAccounts([{ id: 'account-test', iban: IBAN }])
    f.parseMap.a.lineas = []
    const sourceHash = 'a'.repeat(64), liquidationId = 'exact-existing-c11'
    const snapshot = { sourceHash, lineas: [{ facturaEmitidaId: identity().id, numeroFactura: identity().numero, nominalCentimos: 10000 }] }
    const root = { id: liquidationId, sourceHash, snapshot, iban: invalid === 'iban' ? 'ES90 2100 0418 4502 0005 1332' : IBAN }
    const proof = { coverage: 'AVAILABLE' as const, warningCodes: [], invoices: invalid === 'no-proof' ? [] : [{
      invoiceId: identity().id, coverage: 'PAID', nominalCents: invalid === 'nominal' ? 9999 : 10000,
      paymentDateISO: '2026-09-10', liquidations: [{ liquidationId, confirmingId: 'existing-source', version: 1, sourceHash }], reasonCodes: [],
    }] }
    f.setC11(invalid === 'multiple' ? [root, { ...root, id: 'another-existing-c11' }] : [root], proof)
    if (invalid === 'multiple') proof.invoices[0].liquidations.push({ liquidationId: 'another-existing-c11', confirmingId: 'existing-source-2', version: 1, sourceHash })
    if (invalid === 'returned') f.setCollection([collectionEvidence(identity(), { returned: true })])
    const result = await run(f)
    assert.equal(result.yaRegistrados, invalid === null ? 1 : 0)
    assert.equal(result.pendientes.length, invalid === null ? 0 : 1); assertNoWrites(f)
    if (invalid !== 'no-proof') {
      const query = f.calls.statements.find(s => s.sql.includes('SELECT l.id::text AS id,l.fuente_hash'))!
      assert(query.sql.includes('l.intereses_centimos=') && query.sql.includes('l.comision_centimos=') && query.sql.includes('l.iva_comision_centimos=') && query.sql.includes('l.neto_bancario_centimos='))
      assert(query.sql.includes('n.version>l.version')); assert(query.values.includes(10000) && query.values.includes(9876))
    }
  }
})

test('Caixa summaries keep all four/ten exact combinations in pending list with literal Lorena instruction', async () => {
  const missingDetail = 'Falta saber qué facturas son: Lorena debe bajar el detalle de CaixaBank'
  for (const [count, totalRows, expected] of [[3, 4, 4], [3, 5, 10]] as const) {
    const f = fixture(), rows = Array.from({ length: totalRows }, (_, i) => identity({ id: `issued-${i}`, numero: `SYN/${i}` }))
    f.parseMap.a = parsed(f.bytes.a, { banco: 'CaixaBank', resumenCaixa: { clienteCif: 'B66605593', numeroFacturas: count }, totalRemesa: count * 100, lineas: [] })
    f.setPopulation(rows); f.setSummaryRows(rows.map(row => ({ ...row, hasC11: false })))
    const result = await run(f)
    assert.equal(result.yaRegistrados, 0); assert.equal(result.pendientes.length, 1)
    const reason = result.pendientes[0].motivo
    assert(reason.includes(missingDetail)); assert(reason.includes(`Hay ${expected} combinaciones exactas`))
    assert.equal([...reason.matchAll(/\d+: SYN\//g)].length, expected)
    assert(reason.includes('No se ha marcado ningún cobro')); assertNoWrites(f)
  }
})

test('Caixa unique/zero combinations still need detail, and unreadable content is never inferred from name', async () => {
  for (const number of [0, 3]) {
    const f = fixture(), rows = Array.from({ length: number }, (_, i) => identity({ id: `issued-${i}`, numero: `SYN/${i}` }))
    f.parseMap.a = parsed(f.bytes.a, { banco: 'CaixaBank', resumenCaixa: { clienteCif: 'B66605593', numeroFacturas: 3 }, totalRemesa: 300, lineas: [] })
    f.setPopulation(rows); f.setSummaryRows(rows.map(row => ({ ...row, hasC11: false })))
    const result = await run(f)
    assert.equal(result.yaRegistrados, 0); assert.match(result.pendientes[0].motivo, /Falta saber qué facturas son: Lorena debe bajar el detalle de CaixaBank/); assertNoWrites(f)
  }
  const f = paidCaixaFixture(); f.parseMap.a = null as unknown as FolderConfirmingParse
  const result = await run(f)
  assert.equal(result.yaRegistrados, 0); assert.match(result.pendientes[0].motivo, /no se reconoce/); assert.equal(f.calls.paidReads, 0); assertNoWrites(f)
})

test('paid report port defaults remain real native readers, not a mocked production authority', () => {
  assert.equal(typeof confirmingFolderImportPorts.readPaidReport, 'function')
  const service = readFileSync(new URL('../lib/finanzas/confirming-folder-import.ts', import.meta.url), 'utf8')
  assert.match(service, /readBankInvoicingPopulation\(tx,/)
  assert.match(service, /readPaidInvoiceCollectionEvidence\(tx, confirming\)/)
  assert.match(service, /readConfirmingPaidInvoiceEvidence\(tx\)/)
  assert.match(service, /buildPaidInvoicesReport\(population,/)
})

test('multiple Caixa already-paid documents share one native report snapshot, each original is authorised', async () => {
  const f = fixture([item('p'), item('q'), item('x', 'unrelated.xls')])
  for (const id of ['p', 'q', 'x']) f.parseMap[id] = parsed(f.bytes[id], { banco: 'CaixaBank',
    tipoDocumento: id === 'x' ? 'DETALLE_FACTURAS' : 'LIQUIDACION', documentReference: undefined })
  f.setCollection([collectionEvidence()]); f.setAccounts([])
  const result = await run(f)
  assert.equal(result.yaRegistrados, 2); assert.deepEqual(result.pendientes, [])
  assert.equal(result.noLiquidaciones.length, 1); assert.equal(f.calls.paidReads, 1)
  assert.equal(f.calls.auth, 7); assertNoWrites(f)
})

test('historical classification-only content without exact C11 never enters native import', async () => {
  const f = paidCaixaFixture()
  f.parseMap.a.lineas = []; f.parseMap.a.clasificacionCobroSolo = true; f.parseMap.a.clienteCifDocumental = 'B66605593'
  const result = await run(f)
  assert.equal(result.yaRegistrados, 0); assert.equal(result.importados, 0)
  assert.match(result.pendientes[0].motivo, /no se importa con este formato/)
  assertNoWrites(f)
})

function registeredSupportFixture(files = [item('a')]) {
  const f = fixture(files)
  const liquidationId = 'registered-paid-root', sourceHash = 'b'.repeat(64)
  f.setCollection([collectionEvidence()])
  f.setC11([{ id: liquidationId, sourceHash, snapshot: { sourceHash, lineas: [{ facturaEmitidaId: identity().id, numeroFactura: identity().numero, nominalCentimos: 10000 }] } }], {
    coverage: 'AVAILABLE', warningCodes: [], invoices: [{ invoiceId: identity().id, coverage: 'PAID', nominalCents: 10000,
      paymentDateISO: '2026-09-10', liquidations: [{ liquidationId, sourceHash }], reasonCodes: [] }],
  })
  return f
}

for (const status of ['RETURNED', 'REVIEW'] as const) {
  const excludedEvidence = () => collectionEvidence(identity(), status === 'RETURNED'
    ? { returned: true } : { invalidReason: 'CONFIRMING_DOCUMENTAL_REVIEW' })

  test(`registered support reads each file transaction: PAID then ${status}, never reuses the first proof`, async () => {
    const files = [item('p'), item('q')], f = registeredSupportFixture(files)
    for (const original of files) {
      f.parseMap[original.id] = null as unknown as FolderConfirmingParse
      f.state.sources.push({ id: `source-${original.id}`, oneDriveDriveId: 'drive-test', oneDriveItemId: original.id,
        archivoOneDrive: original.fullPath, oneDriveRutaActual: original.fullPath, naturalezaDocumento: 'SOPORTE_CONFIRMING_CLIENTE', datosOcrRaw: '{}' })
    }
    const read = f.ports.readPaidReport, snapshots: ConfirmingFolderImportTx[] = []
    const ports: ConfirmingFolderImportPorts = { ...f.ports,
      async readPaidReport(tx, from, through) {
        const proof = await read(tx, from, through)
        snapshots.push(tx)
        if (snapshots.length === 1) {
          assert.equal(proof.report.items.length, 1)
          assert.equal(proof.confirming.invoices[0].coverage, 'PAID')
          f.setCollection([excludedEvidence()])
        } else {
          assert.equal(proof.report.items.length, 0)
          assert.equal((status === 'RETURNED' ? proof.report.returnedItems : proof.report.reviewItems).length, 1)
        }
        return proof
      },
    }
    const before = structuredClone(f.state), result = await importConfirmingFolders({ actorId: ACTOR }, ports)
    assert.deepEqual([result.leidos, result.importados, result.yaRegistrados, result.pendientes.length], [2, 0, 1, 1])
    assert.equal(result.pendientes[0].nombre, files[1].name)
    assert.deepEqual(f.calls.parse, [files[1].name])
    assert.equal(f.calls.paidReads, 2); assert.equal(snapshots.length, 2); assert.notEqual(snapshots[0], snapshots[1])
    assert.equal(f.calls.auth, 3); assert.equal(f.calls.transactions, 3)
    assert.deepEqual(f.state, before); assert.equal(f.calls.creates, 0); assert.equal(f.calls.persist, 0)
    assert(f.calls.statements.every(s => !/\b(?:INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM)\b/.test(s.sql)))
  })

  test(`registered support rereads after Serializable P2034 retry: PAID then ${status}`, async () => {
    const f = registeredSupportFixture()
    f.parseMap.a = null as unknown as FolderConfirmingParse
    f.state.sources.push({ id: 'source-a', oneDriveDriveId: 'drive-test', oneDriveItemId: 'a', archivoOneDrive: item('a').fullPath,
      oneDriveRutaActual: item('a').fullPath, naturalezaDocumento: 'SOPORTE_CONFIRMING_CLIENTE', datosOcrRaw: '{}' })
    const read = f.ports.readPaidReport, transaction = f.ports.transaction, snapshots: ConfirmingFolderImportTx[] = []
    let conflicts = 0
    const ports: ConfirmingFolderImportPorts = { ...f.ports,
      async readPaidReport(tx, from, through) {
        const proof = await read(tx, from, through)
        snapshots.push(tx)
        assert.equal(proof.report.items.length, snapshots.length === 1 ? 1 : 0)
        if (snapshots.length > 1) assert.equal((status === 'RETURNED' ? proof.report.returnedItems : proof.report.reviewItems).length, 1)
        return proof
      },
      async transaction(work) {
        // Same retry contract as the native port; inject a commit conflict AFTER
        // the first PAID read and replay the actual service callback in a new TX.
        for (let attempt = 0; ; attempt++) {
          try {
            return await transaction(async tx => {
              const result = await work(tx)
              if (snapshots.length === 1 && snapshots[0] === tx) throw Object.assign(new Error('synthetic Serializable commit conflict'), { code: 'P2034' })
              return result
            })
          } catch (error) {
            if (attempt >= 2 || !error || typeof error !== 'object' || !('code' in error) || error.code !== 'P2034') throw error
            conflicts++; f.setCollection([excludedEvidence()])
          }
        }
      },
    }
    const before = structuredClone(f.state), result = await importConfirmingFolders({ actorId: ACTOR }, ports)
    assert.deepEqual([result.leidos, result.importados, result.yaRegistrados, result.pendientes.length], [1, 0, 0, 1])
    assert.deepEqual(f.calls.parse, [item('a').name])
    assert.equal(conflicts, 1); assert.equal(f.calls.paidReads, 2); assert.equal(snapshots.length, 2); assert.notEqual(snapshots[0], snapshots[1])
    assert.equal(f.calls.auth, 3); assert.equal(f.calls.transactions, 3)
    assert.deepEqual(f.state, before); assert.equal(f.calls.creates, 0); assert.equal(f.calls.persist, 0)
    assert(f.calls.statements.every(s => !/\b(?:INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM)\b/.test(s.sql)))
  })
}

test('registered C11 support precedes unknown parser, BBVA account, other nature and other library without rewriting sources', async () => {
  for (const [name, nature, drive] of [
    ['Confirming Caixa 03.03.2026.pdf', 'SOPORTE_CONFIRMING_CLIENTE', 'drive-test'],
    ['DPC_Confirming BBVA_16012026.pdf', 'SOPORTE_CONFIRMING_CLIENTE', 'drive-test'],
    ['DEA_Confirming BBVA_20012026.pdf', 'FACTURA_RECIBIDA', 'drive-test'],
    ['DPC_Confirming BBVA_04092026.pdf', 'FACTURA_RECIBIDA', 'legacy-other-drive'],
    ['Confirming Caixa 16.04.2026.xls', 'SOPORTE_CONFIRMING_CLIENTE', 'drive-test'],
  ]) {
    const original = item('a', name), f = registeredSupportFixture([original])
    f.parseMap.a = null as unknown as FolderConfirmingParse
    f.state.sources.push({ id: 'native-bound-source', oneDriveDriveId: drive, oneDriveItemId: 'a', archivoOneDrive: original.fullPath,
      oneDriveRutaActual: original.fullPath, naturalezaDocumento: nature, datosOcrRaw: '{}' })
    const before = structuredClone(f.state)
    const result = await run(f)
    assert.deepEqual([result.importados, result.yaRegistrados, result.pendientes.length], [0, 1, 0])
    assert.equal(f.calls.parse.length, 0); assert.equal(f.calls.paidReads, 1)
    assert.deepEqual(f.state, before); assert.equal(f.calls.creates, 0); assert.equal(f.calls.persist, 0)
  }
})

test('registered support with a returned or incomplete native payment stays pending, without economic writes', async () => {
  for (const returned of [false, true]) {
    const f = registeredSupportFixture()
    f.state.sources.push({ id: 'bound-source', oneDriveDriveId: 'drive-test', oneDriveItemId: 'a', archivoOneDrive: item('a').fullPath,
      oneDriveRutaActual: item('a').fullPath, naturalezaDocumento: 'FACTURA_RECIBIDA', datosOcrRaw: '{}' })
    f.setCollection([collectionEvidence(identity(), { returned, ispPaid: returned })])
    const result = await run(f)
    assert.equal(result.yaRegistrados, 0); assert.equal(result.pendientes.length, 1)
    assert.equal(f.calls.creates, 0); assert.equal(f.calls.persist, 0)
  }
})

test('registered source binary change does not reuse a previous paid support', async () => {
  const f = registeredSupportFixture()
  f.state.sources.push({ id: 'bound-source', oneDriveDriveId: 'drive-test', oneDriveItemId: 'a', archivoOneDrive: item('a').fullPath,
    oneDriveRutaActual: item('a').fullPath, naturalezaDocumento: 'SOPORTE_CONFIRMING_CLIENTE',
    datosOcrRaw: JSON.stringify({ schema: 'CONFIRMING_FOLDER_SOURCE_V1', sha256: '0'.repeat(64) }) })
  const result = await run(f)
  assert.equal(result.yaRegistrados, 0); assert.match(result.pendientes[0].motivo, /ha cambiado/)
  assert.equal(f.calls.creates, 0); assert.equal(f.calls.persist, 0)
})

test('31 synthetic originals leave only the September and October Caixa summaries for Lorena, paid collection unchanged', async () => {
  const historical = Array.from({ length: 29 }, (_, i) => item(`old-${i}`, `historical-${i}.pdf`))
  const files = [...historical, item('september', 'Confirming Caixa 02.09.2026.pdf'), item('october', 'Confirming Caixa 05.10.2026.pdf')]
  const f = registeredSupportFixture(files)
  for (const original of historical) {
    f.state.sources.push({ id: `source-${original.id}`, oneDriveDriveId: 'legacy-drive', oneDriveItemId: original.id,
      archivoOneDrive: original.fullPath, oneDriveRutaActual: original.fullPath, naturalezaDocumento: 'FACTURA_RECIBIDA', datosOcrRaw: '{}' })
    f.parseMap[original.id] = null as unknown as FolderConfirmingParse
  }
  for (const [id, date, count, nominal] of [['september', '2026-09-02', 3, 16395.79], ['october', '2026-10-05', 5, 11763.53]] as const) {
    f.parseMap[id] = parsed(f.bytes[id], { banco: 'CaixaBank', fechaLiquidacion: date, totalRemesa: nominal,
      resumenCaixa: { clienteCif: 'B66605593', numeroFacturas: count }, lineas: [] })
  }
  const before = structuredClone(f.state), result = await run(f)
  assert.deepEqual([result.leidos, result.importados, result.yaRegistrados, result.pendientes.length], [31, 0, 29, 2])
  assert.deepEqual(result.pendientes.map(row => row.nombre).sort(), ['Confirming Caixa 02.09.2026.pdf', 'Confirming Caixa 05.10.2026.pdf'])
  assert(result.pendientes.every(row => row.motivo.includes('Lorena debe bajar el detalle de CaixaBank')))
  // 29 registered-support snapshots + two summaries (formerly 1 + 2 via global cache).
  assert.equal(f.calls.paidReads, 31)
  assert.deepEqual(f.state, before); assert.equal(f.calls.creates, 0); assert.equal(f.calls.persist, 0)
})

for (const [name, month] of [
  ['Confirming CaixaBank-Santander MAYO 2026.pdf', '2026-05'],
  ['Confirming CaixaBank-Santander DEA JUNIO 2026.pdf', '2026-06'],
  ['Confirming CaixaBank-Santander DEA JULIO 2026.pdf', '2026-07'],
] as const) test(`authorised historical summary without source: ${name}`, async () => {
  const f = registeredSupportFixture([item('a', name)]); f.parseMap.a = null as unknown as FolderConfirmingParse
  const result = await run(f)
  assert.deepEqual([result.importados, result.yaRegistrados, result.pendientes.length], [0, 1, 0])
  assert(f.calls.statements.some(s => s.sql.includes("to_char(l.fecha_liquidacion,'YYYY-MM')") && s.values.includes(month)))
  assert.equal(f.calls.parse.length, 0); assertNoWrites(f)
})

test('unreadable September/October or an unknown historical name never uses the authorised summary exception', async () => {
  for (const name of ['Confirming CaixaBank-Santander SEPTIEMBRE 2026.pdf', 'Confirming CaixaBank-Santander OCTUBRE 2026.pdf', 'another MAYO 2026.pdf']) {
    const f = registeredSupportFixture([item('a', name)]); f.parseMap.a = null as unknown as FolderConfirmingParse
    const result = await run(f)
    assert.equal(result.yaRegistrados, 0); assert.equal(result.pendientes.length, 1); assertNoWrites(f)
  }
})

// Entirely synthetic account/audit/movement records. Literal authorization keys
// exercise SQL policy only: these tests are NOT live Stage or Production evidence.
const SYNTHETIC_BBVA_IBAN = 'ES3101829999000000000001'
const SYNTHETIC_OTHER_BBVA_IBAN = 'ES0401829999000000000002'
const SYNTHETIC_PREVIOUS_BBVA_IBAN = 'ES7401829999000000000003'
const STAGE_ACCOUNT_KEY = 'victor-authorized-bbva-20261027-102359'
const PRODUCTION_ACCOUNT_KEY = 'victor-authorized-bbva-production-20261028'
const SYNTHETIC_DEPOSIT_CONCEPT = 'ANTICIPS CONFIRMING - DRAXTON POWERTRAIN CHASSIS S.'
type SyntheticAccountAudit = {
  cuentaId: string; auditoriaId: string; movimientoId: string; ibanNuevo: string; ibanAnterior: string
  activa: boolean; banco: string; actorId: number; usuarioEfectivoId: number; key: string
  fechaOperacion: string; fechaValor: string; importe: string; duplicadoDeId: string | null; concepto: string
}
function syntheticAccountAudit(overrides: Partial<SyntheticAccountAudit> = {}): SyntheticAccountAudit {
  return { cuentaId: 'synthetic-bbva-account', auditoriaId: 'synthetic-bbva-audit', movimientoId: 'synthetic-bbva-movement',
    ibanNuevo: SYNTHETIC_BBVA_IBAN, ibanAnterior: SYNTHETIC_PREVIOUS_BBVA_IBAN, activa: true, banco: 'BBVA',
    actorId: 3, usuarioEfectivoId: 3, key: STAGE_ACCOUNT_KEY, fechaOperacion: '2026-10-07', fechaValor: '2026-10-07',
    importe: '18379.60', duplicadoDeId: null, concepto: SYNTHETIC_DEPOSIT_CONCEPT, ...overrides }
}
function assertSyntheticAccountAuditSql(statement: Prisma.Sql, expectedIban: string): string[] {
  const sql = statement.sql.replace(/\s+/g, ' ').trim()
  const keyList = /a\.idempotency_key IN \(([^)]+)\)/.exec(sql)
  assert(keyList, 'the real resolver must authorize keys through an explicit SQL IN list')
  assert.match(keyList[1], /^'[^']+'(?:, '[^']+')*$/, 'authorization keys must be SQL literals')
  const authorizedKeys = [...keyList[1].matchAll(/'([^']+)'/g)].map(match => match[1])
  // Check the entire real statement, not merely a mock branch name. This enforces
  // the parameterized full IBAN, joins, every exact guard, limit and row locks.
  assert.equal(sql.replace(keyList[0], 'a.idempotency_key IN (<authorized-keys>)'),
    'SELECT c.id AS "cuentaId",a.id::text AS "auditoriaId",m.id AS "movimientoId" ' +
    'FROM auditorias_correccion_cuenta_bancaria a JOIN cuentas_bancarias c ON c.id=a.cuenta_id AND c.activa=true ' +
    'JOIN movimientos_bancarios m ON m.cuenta_id=c.id ' +
    "WHERE a.iban_nuevo=? AND a.iban_anterior<>a.iban_nuevo AND c.banco='BBVA' " +
    'AND a.actor_id=3 AND a.usuario_efectivo_id=3 AND a.idempotency_key IN (<authorized-keys>) ' +
    "AND m.fecha_operacion::date='2026-10-07'::date AND m.fecha_valor::date='2026-10-07'::date " +
    'AND m.importe::text::numeric=18379.60 AND m.duplicado_de_id IS NULL ' +
    `AND m.concepto='${SYNTHETIC_DEPOSIT_CONCEPT}' ORDER BY a.id,m.id LIMIT 3 FOR KEY SHARE OF a,c,m`)
  assert.deepEqual(statement.values, [expectedIban], 'only the complete documentary IBAN is parameterized')
  assert.equal(normalizeConfirmingIban(expectedIban), expectedIban)
  return authorizedKeys
}
function syntheticAccountFixture(rows = [syntheticAccountAudit()], cuentaAbono = SYNTHETIC_BBVA_IBAN) {
  const statements: Prisma.Sql[] = []
  const document = parsed(pdf('synthetic-account-proof'), { cuentaAbono, fechaLiquidacion: '07/10/2026',
    totalRemesa: 20000, netoBancario: 18379.60 })
  const tx = { async $queryRaw<T>(statement: Prisma.Sql): Promise<T> {
    statements.push(statement)
    if (statements.length === 1) {
      assert.equal(statement.sql.replace(/\s+/g, ' ').trim(),
        'SELECT id,iban FROM cuentas_bancarias WHERE activa=true ORDER BY id LIMIT 1001 FOR KEY SHARE')
      assert.deepEqual(statement.values, [])
      return [] as T // No direct active full-IBAN match: exercise the real audited fallback.
    }
    assert.equal(statements.length, 2, 'the resolver must not perform additional reads or writes')
    const authorizedKeys = assertSyntheticAccountAuditSql(statement, normalizeConfirmingIban(cuentaAbono)!)
    const matches = rows.filter(row => row.activa && row.banco === 'BBVA'
      && row.ibanNuevo === statement.values[0] && row.ibanAnterior !== row.ibanNuevo
      && row.actorId === 3 && row.usuarioEfectivoId === 3 && authorizedKeys.includes(row.key)
      && row.fechaOperacion === '2026-10-07' && row.fechaValor === '2026-10-07'
      && new Prisma.Decimal(row.importe).equals('18379.60') && row.duplicadoDeId === null
      && row.concepto === SYNTHETIC_DEPOSIT_CONCEPT)
      .sort((a, b) => a.auditoriaId.localeCompare(b.auditoriaId) || a.movimientoId.localeCompare(b.movimientoId))
      .slice(0, 3).map(({ cuentaId, auditoriaId, movimientoId }) => ({ cuentaId, auditoriaId, movimientoId }))
    return matches as T
  } } as unknown as ConfirmingFolderImportTx
  return { statements, resolve: () => resolveConfirmingFolderAccount(tx, document) }
}
function assertSyntheticAccountRejected(f: ReturnType<typeof syntheticAccountFixture>, code = 'CUENTA_ABONO_NO_RESUELTA') {
  return assert.rejects(f.resolve(), error => {
    assert(error instanceof ConfirmingFolderImportError)
    assert.equal(error.code, code)
    return true
  })
}

test('synthetic audited BBVA SQL preserves both literal keys, parameterized full IBAN and every exact guard', async () => {
  const f = syntheticAccountFixture()
  await f.resolve()
  assert.equal(f.statements.length, 2)
  assert.deepEqual(assertSyntheticAccountAuditSql(f.statements[1], SYNTHETIC_BBVA_IBAN), [STAGE_ACCOUNT_KEY, PRODUCTION_ACCOUNT_KEY])
  for (const iban of [SYNTHETIC_BBVA_IBAN, SYNTHETIC_OTHER_BBVA_IBAN, SYNTHETIC_PREVIOUS_BBVA_IBAN]) {
    assert.equal(normalizeConfirmingIban(iban), iban, 'generated BBVA IBAN must have a valid checksum')
  }
})

for (const [label, key] of [['Stage', STAGE_ACCOUNT_KEY], ['Production', PRODUCTION_ACCOUNT_KEY]] as const) {
  test(`synthetic audited BBVA accepts ${label} key via REAL resolver; not live ${label} evidence`, async () => {
    const row = syntheticAccountAudit({ key }), f = syntheticAccountFixture([row])
    assert.deepEqual(await f.resolve(), { id: row.cuentaId, pruebaCuenta: {
      schema: 'CONFIRMING_BBVA_ACCOUNT_PROOF_V1', metodo: 'AUDITORIA_IBAN_Y_ABONO_EXACTO',
      cuentaId: row.cuentaId, auditoriaId: row.auditoriaId, movimientoId: row.movimientoId,
      ibanDocumental: SYNTHETIC_BBVA_IBAN, fechaAbono: '2026-10-07', netoAbonoCentimos: 1837960,
    } })
    assert.equal(f.statements.length, 2)
  })
}

test('synthetic audited BBVA rejects an unknown authorization key', async () => {
  await assertSyntheticAccountRejected(syntheticAccountFixture([syntheticAccountAudit({ key: 'synthetic-unknown-key' })]))
})

test('synthetic audited BBVA rejects a different valid full documentary IBAN', async () => {
  const f = syntheticAccountFixture([syntheticAccountAudit()], SYNTHETIC_OTHER_BBVA_IBAN)
  await assertSyntheticAccountRejected(f)
  assert.deepEqual(f.statements[1].values, [SYNTHETIC_OTHER_BBVA_IBAN])
})

test('synthetic audited BBVA rejects suffix, masked IBAN and invalid checksum before querying', async () => {
  for (const iban of ['0001', 'ES31 **** 0001', SYNTHETIC_BBVA_IBAN.replace('ES31', 'ES30')]) {
    const f = syntheticAccountFixture([syntheticAccountAudit()], iban)
    await assertSyntheticAccountRejected(f, 'CUENTA_ABONO_NO_EXPLICITA')
    assert.equal(f.statements.length, 0)
  }
})

test('synthetic audited BBVA rejects non-exact or negative deposits without rounding', async () => {
  for (const importe of ['18379.59', '18379.61', '18379.601', '-18379.60']) {
    await assertSyntheticAccountRejected(syntheticAccountFixture([syntheticAccountAudit({ importe })]))
  }
})

test('synthetic audited BBVA requires exact operation AND value dates', async () => {
  for (const dates of [
    { fechaOperacion: '2026-10-06' }, { fechaOperacion: '2026-10-08' },
    { fechaValor: '2026-10-06' }, { fechaValor: '2026-10-08' },
  ]) await assertSyntheticAccountRejected(syntheticAccountFixture([syntheticAccountAudit(dates)]))
})

test('synthetic audited BBVA rejects a different actor or effective user independently', async () => {
  for (const actors of [{ actorId: 4 }, { usuarioEfectivoId: 4 }, { actorId: 4, usuarioEfectivoId: 4 }]) {
    await assertSyntheticAccountRejected(syntheticAccountFixture([syntheticAccountAudit(actors)]))
  }
})

test('synthetic audited BBVA requires active BBVA, changed IBAN, nonduplicate and exact concept', async () => {
  for (const change of [
    { activa: false }, { banco: 'SyntheticOtherBank' }, { ibanAnterior: SYNTHETIC_BBVA_IBAN },
    { duplicadoDeId: 'synthetic-original-movement' }, { concepto: `${SYNTHETIC_DEPOSIT_CONCEPT} EXTRA` },
  ]) await assertSyntheticAccountRejected(syntheticAccountFixture([syntheticAccountAudit(change)]))
})

test('synthetic audited BBVA rejects two matching audits even for one account and movement', async () => {
  await assertSyntheticAccountRejected(syntheticAccountFixture([
    syntheticAccountAudit(), syntheticAccountAudit({ auditoriaId: 'synthetic-second-audit', key: PRODUCTION_ACCOUNT_KEY }),
  ]))
})

test('synthetic audited BBVA rejects two exact movements for one audit instead of selecting first', async () => {
  await assertSyntheticAccountRejected(syntheticAccountFixture([
    syntheticAccountAudit(), syntheticAccountAudit({ movimientoId: 'synthetic-second-movement' }),
  ]))
})
