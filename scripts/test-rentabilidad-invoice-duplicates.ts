import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { inputFor, nativeProbe } from './test-rentabilidad-invoice-intake';

type Row = Record<string, any>;
const expectCode = (code: string) => (e: any) => e?.code === code;
const distinctPdf = (patch: Row = {}) => inputFor({ bytes: Buffer.from(`%PDF-1.7\nduplicate fixture ${patch.providerKey ?? 'GOOGLE_WORKSPACE'}|${patch.invoiceNumber ?? 'X'}|${patch.serviceMonth ?? '2026-10'}|${randomUUID()}\n%%EOF`), ...patch });

async function main() {
  let checks = 0;
  const test = async (name: string, fn: () => unknown) => { await fn(); checks++; console.log('OK', name); };

  await test('misma identidad provider+number con fecha cambiada bloquea NUMBER_DUPLICATE antes de Graph', async () => {
    const p = nativeProbe(), first = inputFor({ invoiceNumber: 'DATE/1' }); await p.service.createInvoice(3, first);
    await assert.rejects(() => p.service.createInvoice(3, distinctPdf({ invoiceNumber: 'DATE/1', invoiceDate: '2027-01-02', expectedVersion: 1 })), expectCode('INVOICE_NUMBER_DUPLICATE'));
    assert.equal(p.graphCalls.length, 1);
  });
  await test('alias legal Dacast comparte identidad DACAST aunque cambie fecha', async () => {
    const p = nativeProbe(), first = inputFor({ providerKey: 'DACAST', invoiceNumber: 'DAC/1' }); await p.service.createInvoice(3, first);
    await assert.rejects(() => p.service.createInvoice(3, distinctPdf({ providerKey: 'DACAST', invoiceNumber: 'DAC/1', invoiceDate: '2027-02-03', expectedVersion: 1 })), expectCode('INVOICE_NUMBER_DUPLICATE'));
    assert.equal(p.graphCalls.length, 1);
  });
  await test('request nuevo mismo proveedor/número pero PDF nuevo bloquea NUMBER_DUPLICATE', async () => {
    const p = nativeProbe(), first = inputFor({ invoiceNumber: 'REQ/1' }); await p.service.createInvoice(3, first);
    await assert.rejects(() => p.service.createInvoice(3, distinctPdf({ invoiceNumber: 'REQ/1', expectedVersion: 1 })), expectCode('INVOICE_NUMBER_DUPLICATE'));
  });
  await test('mismo PDF con proveedor, número y mes distintos bloquea PDF_DUPLICATE global', async () => {
    const p = nativeProbe(), first = inputFor({ invoiceNumber: 'PDF/1' }); await p.service.createInvoice(3, first);
    await assert.rejects(() => p.service.createInvoice(3, { ...first, requestId: randomUUID(), providerKey: 'CLOUD_101', invoiceNumber: 'PDF/2', serviceMonth: '2026-11', expectedVersion: 0 }), expectCode('INVOICE_PDF_DUPLICATE'));
    assert.equal(p.graphCalls.length, 1);
  });
  await test('proveedor diferente, número diferente y PDF distinto se permite', async () => {
    const p = nativeProbe(); await p.service.createInvoice(3, inputFor({ invoiceNumber: 'OK/1' }));
    const second = await p.service.createInvoice(3, distinctPdf({ providerKey: 'CLOUD_101', invoiceNumber: 'OK/2', serviceMonth: '2026-11', expectedVersion: 0 }));
    assert.equal(second.version, 1); assert.equal(p.graphCalls.length, 2);
  });
  await test('receipt GRAPH_PENDING/GRAPH_STORED reserva y replay de mismo UUID permitido', async () => {
    const p = nativeProbe({ chainMissing: true }), input = inputFor();
    await assert.rejects(() => p.service.createInvoice(3, input), expectCode('INVOICE_PUBLICATION_CHAIN_REQUIRED'));
    assert.equal(p.state().receipts[0].state, 'GRAPH_STORED');
    await assert.rejects(() => p.service.createInvoice(3, input), expectCode('INVOICE_PUBLICATION_CHAIN_REQUIRED'));
    assert.equal(p.graphCalls.length, 1);
  });
  await test('native existente aliasado bloquea sin importar fecha', async () => {
    const p = nativeProbe({ invoices: [{ id: randomUUID(), proveedor: 'Dacast', numFactura: 'NATIVE/1', fecha: new Date('2020-01-01'), estado: 'VALIDADA', updatedAt: 'v1' }] });
    await assert.rejects(() => p.service.createInvoice(3, distinctPdf({ providerKey: 'DACAST', invoiceNumber: 'NATIVE/1', invoiceDate: '2030-12-31' })), expectCode('INVOICE_NATIVE_DUPLICATE_REVIEW'));
    assert.equal(p.graphCalls.length, 0);
  });
  await test('native anulada sigue bloqueando por safe default', async () => {
    const p = nativeProbe({ invoices: [{ id: randomUUID(), proveedor: 'Google Ireland Limited', numFactura: 'VOID/1', fecha: new Date('2020-01-01'), estado: 'RECHAZADA', updatedAt: 'v1' }] });
    await assert.rejects(() => p.service.createInvoice(3, distinctPdf({ invoiceNumber: 'VOID/1' })), expectCode('INVOICE_NATIVE_DUPLICATE_REVIEW'));
  });
  await test('legacy hash en datos_ocr_raw y rutas físicas bloquea INVOICE_PDF_DUPLICATE', async () => {
    const hash = inputFor({ invoiceNumber: 'LEGACY/1' }).fileHash;
    for (const field of ['datosOcrRaw', 'archivoOneDrive', 'oneDriveRutaActual']) {
      const invoice: Row = { id: randomUUID(), proveedor: 'Other', numFactura: 'LEGACY-OTHER', fecha: new Date('2020-01-01'), estado: 'RECHAZADA', updatedAt: 'v1', [field]: field === 'datosOcrRaw' ? JSON.stringify({ hash }) : `legacy/path/_${hash}.pdf` };
      const p = nativeProbe({ invoices: [invoice] });
      await assert.rejects(() => p.service.createInvoice(3, distinctPdf({ invoiceNumber: 'LEGACY/1', fileHash: hash })), expectCode('INVOICE_PDF_DUPLICATE'));
    }
  });
  await test('ordenamiento: reserva y duplicidad ocurren antes de Graph', async () => {
    const p = nativeProbe(), input = inputFor(); await p.service.createInvoice(3, input);
    await assert.rejects(() => p.service.createInvoice(3, distinctPdf({ invoiceNumber: input.invoiceNumber, expectedVersion: 1 })), expectCode('INVOICE_NUMBER_DUPLICATE'));
    assert.equal(p.graphCalls.length, 1);
    const checked = p.queries.findIndex(q => q.sql.includes('rentabilidad_invoice_receipts WHERE ($1::uuid IS NULL'));
    const inserted = p.queries.findIndex(q => q.sql.startsWith('INSERT INTO rentabilidad_invoice_receipts'));
    assert(checked >= 0 && inserted > checked, 'Duplicate guard must run before the first durable Graph reservation');
  });
  await test('dos reservas simultáneas se serializan y una sola obtiene la identidad', async () => {
    const p = nativeProbe(), a = distinctPdf({ invoiceNumber: 'CONCURRENT/1' }), b = distinctPdf({ invoiceNumber: 'CONCURRENT/2' });
    const results = await Promise.allSettled([p.service.createInvoice(3, a), p.service.createInvoice(3, b)]);
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1); assert.equal(results.filter(r => r.status === 'rejected').length, 1);
    const rejected = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')!.reason; assert.equal(rejected.code, 'INVOICE_VERSION_CONFLICT');
    assert.equal(p.state().receipts.length, 2); assert.equal(p.state().invoices.length, 1);
  });
  await test('misma identidad en dos reservas simultáneas permite sólo un Graph y una recepción', async () => {
    const p = nativeProbe(), a = distinctPdf({ invoiceNumber: 'CONCURRENT-DUP/1' }), b = distinctPdf({ invoiceNumber: 'CONCURRENT-DUP/1' });
    const results = await Promise.allSettled([p.service.createInvoice(3, a), p.service.createInvoice(3, b)]);
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    const rejected = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    assert(rejected); assert.equal(rejected.reason.code, 'INVOICE_NUMBER_DUPLICATE');
    assert.equal(p.graphCalls.length, 1); assert.equal(p.state().receipts.length, 1); assert.equal(p.state().invoices.length, 1);
  });
  console.log(`PASS ${checks} duplicate assertion groups; real DB=0; real Graph=0; real network=0`);
}
main().catch(e => { console.error(e); process.exitCode = 1; });
