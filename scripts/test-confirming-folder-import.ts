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
  importConfirmingFolders, normalizeConfirmingIban, resolveConfirmingInvoiceBindings,
  type ConfirmingFolderImportPorts, type ConfirmingFolderImportTx,
  type ConfirmingInvoiceIdentity, type FolderConfirmingParse,
} from '../lib/finanzas/confirming-folder-import'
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
  const bytes: Record<string, Buffer> = Object.fromEntries(files.map(f => [f.id, /\.xls$/.test(f.name) ? xls(f.id) : pdf(f.id)]))
  const parseMap = parses ?? Object.fromEntries(files.map(f => [f.id, parsed(bytes[f.id])]))
  const calls = { parse: [] as string[], downloads: [] as string[], statements: [] as { sql: string; values: unknown[] }[], auth: 0, creates: 0, transactions: 0, persist: 0 }
  let revoked = false
  let failAtAudit = false
  let inside = false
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
    } else if (sql.includes('FROM cuentas_bancarias')) result = sql.includes('WHERE id=') ? accounts.filter(a => values.includes(a.id)) : accounts
    else if (sql.includes('AS "totalText"')) result = population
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
    async transaction(work) {
      assert.equal(inside, false); inside = true; calls.transactions++
      const before = structuredClone(state)
      try { return await work(tx) } catch (error) { state = before; throw error } finally { inside = false }
    },
    async authorize(_tx, actor) { assert(inside); assert.equal(actor, ACTOR); calls.auth++; if (revoked) { const e = new Error('actor revoked') as any; e.code = 'REVOKED'; throw e } },
  }
  return { ports, calls, bytes, parseMap, get state() { return state }, setPopulation(p: ConfirmingInvoiceIdentity[]) { population = p }, setAccounts(a: typeof accounts) { accounts = a }, revoke() { revoked = true }, failAudit() { failAtAudit = true } }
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
